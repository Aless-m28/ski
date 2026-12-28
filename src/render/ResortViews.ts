import * as THREE from 'three';
import { Kit } from './Kit';
import type { ResortBuilding, ResortDef, TrailRefuge } from '../world/Resorts';

const WOOD = 0x7a5334;
const WOOD_D = 0x54361f;
const WOOD_L = 0xa3784c;
const STONE = 0x8d8a84;
const STONE_D = 0x6b6862;
const ROOF = 0x4a3626;
const SNOW = 0xf2f6fc;

/** Emetteur de fumee : position monde de la cheminee. */
interface Emitter {
  x: number;
  y: number;
  z: number;
  phase: number;
}

/** Position monde d'un point local d'un batiment. */
function worldOf(b: ResortBuilding, lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  return { x: b.x + lx * c + lz * s, y: b.y + ly, z: b.z - lx * s + lz * c };
}

/** Toit a deux pans avec neige. alongX : faitage le long de x (sinon le long de z). */
function roof(
  k: Kit,
  w: number,
  d: number,
  y: number,
  slope: number,
  wallCol: number,
  roofCol: number,
  alongX: boolean,
  over = 0.75,
  snowT = 0.3,
): number {
  const span = (alongX ? d : w) / 2 + over;
  const ridge = span * Math.tan(slope);
  const panLen = Math.hypot(span, ridge) + 0.12;
  const length = (alongX ? w : d) + over * 2;
  const off = span / 2;
  for (const side of [-1, 1]) {
    const py = y + off * Math.tan(slope);
    const px = alongX ? 0 : side * off;
    const pz = alongX ? side * off : 0;
    const ry = alongX ? Math.PI / 2 : 0;
    const rz = -side * slope;
    k.box(panLen, 0.24, length, roofCol, px, py, pz, ry, rz);
    // Neige : decalee de la normale au pan.
    const nx = alongX ? 0 : side * Math.sin(slope) * (snowT + 0.12);
    const nz = alongX ? side * Math.sin(slope) * (snowT + 0.12) : 0;
    k.box(panLen * 0.98, snowT, length * 0.99, SNOW, px + nx, py + Math.cos(slope) * (snowT + 0.14), pz + nz, ry, rz);
  }
  // Pignon (triangle de mur).
  const gw = alongX ? d : w;
  const gd = alongX ? w - 0.3 : d - 0.3;
  k.prism(gw, ridge, gd, wallCol, 0, y, 0, alongX ? Math.PI / 2 : 0);
  return ridge;
}

/** Fenetre : vitre (allumee ou sombre), encadrement et volets. */
function windowAt(k: Kit, x: number, y: number, z: number, ry: number, lit: boolean, big = false): void {
  const ww = big ? 1.5 : 1.05;
  const wh = big ? 1.7 : 1.35;
  k.box(ww, wh, 0.1, lit ? 0xffd58a : 0x24384e, x, y, z, ry, 0, 0, lit);
  // Croisillons.
  k.box(ww + 0.22, 0.1, 0.16, WOOD_D, x, y + wh / 2 + 0.05, z, ry);
  k.box(ww + 0.22, 0.12, 0.2, WOOD_L, x, y - wh / 2 - 0.06, z, ry);
  k.box(0.06, wh, 0.14, WOOD_D, x, y, z, ry);
  // Volets.
  const ox = Math.cos(ry) * (ww / 2 + 0.2);
  const oz = -Math.sin(ry) * (ww / 2 + 0.2);
  k.box(0.32, wh + 0.08, 0.08, 0x3f5c46, x + ox, y, z + oz, ry);
  k.box(0.32, wh + 0.08, 0.08, 0x3f5c46, x - ox, y, z - oz, ry);
}

/** Balcon en bois : dalle + garde-corps a barreaux. */
function balcony(k: Kit, w: number, x: number, y: number, z: number, ry: number, depth = 1.2, col = WOOD_L): void {
  k.box(w, 0.14, depth, WOOD_D, x, y, z, ry);
  k.box(w, 0.1, 0.1, col, x, y + 0.95, z, ry);
  const n = Math.max(3, Math.round(w / 0.55));
  const fx = Math.cos(ry) * (depth / 2);
  const fz = -Math.sin(ry) * (depth / 2);
  for (let i = 0; i <= n; i++) {
    const u = -w / 2 + (i / n) * w;
    k.box(0.07, 0.95, 0.07, col, x + Math.cos(ry) * u + fx, y + 0.48, z - Math.sin(ry) * u + fz, ry);
  }
  // Cotes.
  for (const s of [-1, 1]) {
    k.box(0.07, 0.95, 0.07, col, x + Math.cos(ry) * s * (w / 2) + fx, y + 0.48, z - Math.sin(ry) * s * (w / 2) + fz, ry);
    k.box(0.08, 0.08, depth, col, x + Math.cos(ry) * s * (w / 2), y + 0.95, z - Math.sin(ry) * s * (w / 2), ry);
  }
}

/** Cheminee en pierre avec chapeau de neige ; renvoie la position locale du sommet. */
function chimney(k: Kit, x: number, yBase: number, yTop: number, z: number, w = 0.85): void {
  k.box(w, yTop - yBase + 0.6, w, STONE_D, x, (yBase + yTop) / 2 + 0.1, z);
  k.box(w + 0.22, 0.16, w + 0.22, STONE, x, yTop + 0.44, z);
  k.box(w + 0.3, 0.2, w + 0.3, SNOW, x, yTop + 0.62, z);
}

function buildHotel(b: ResortBuilding, em: Emitter[]): Kit {
  const k = new Kit();
  const { w, d, h } = b;
  const storeys = Math.max(2, Math.round(h / 2.95));
  k.box(w + 0.5, 3.6, d + 0.5, STONE, 0, -1.35, 0); // soubassement
  k.box(w, h, d, 0xe2d8c6, 0, h / 2, 0); // murs crepis
  for (const sx of [-1, 1]) k.box(0.35, h, 0.35, WOOD_D, sx * (w / 2 - 0.1), h / 2, d / 2 - 0.1);
  // Bandeau bois entre rez-de-chaussee et etages.
  k.box(w + 0.2, 0.35, d + 0.2, WOOD, 0, 3.15, 0);
  const ridge = roof(k, w, d, h, 0.58, 0xe2d8c6, ROOF, w > d, 1.0, 0.4);
  chimney(k, w * 0.26, h + ridge * 0.5, h + ridge + 1.3, -d * 0.2);
  em.push({ ...worldOf(b, w * 0.26, h + ridge + 2.0, -d * 0.2), phase: em.length * 0.37 });
  chimney(k, -w * 0.3, h + ridge * 0.4, h + ridge + 1.0, d * 0.16);

  // Rez-de-chaussee : entree vitree, auvent, enseignes.
  k.box(2.2, 2.5, 0.14, 0xffd58a, 0, 1.5, d / 2 + 0.06, 0, 0, 0, true);
  k.box(0.1, 2.5, 0.18, WOOD_D, 0, 1.5, d / 2 + 0.08);
  k.box(4.2, 0.2, 2.0, WOOD_D, 0, 3.0, d / 2 + 1.0);
  for (const sx of [-1, 1]) k.box(0.16, 2.6, 0.16, WOOD_D, sx * 1.8, 1.5, d / 2 + 1.85);
  k.sign(b.name, Math.min(7.5, w * 0.6), 1.05, 0, 3.55, d / 2 + 0.16, 0, '#24405f', '#ffe9c4');
  for (const sx of [-1, 1]) {
    k.box(2.0, 1.7, 0.12, 0xffd58a, sx * (w * 0.3), 1.55, d / 2 + 0.06, 0, 0, 0, true);
    windowAt(k, sx * (w * 0.3), 1.55, d / 2 + 0.1, 0, false, true);
  }
  // Etages : balcons filants et rangees de fenetres.
  const nWin = Math.max(3, Math.round(w / 2.7));
  for (let s = 1; s < storeys; s++) {
    const yb = 3.3 + (s - 1) * 2.85;
    balcony(k, w * 0.9, 0, yb + 0.25, d / 2 + 0.62, 0, 1.25);
    for (let i = 0; i < nWin; i++) {
      const wx = -w / 2 + ((i + 0.5) * w) / nWin;
      const lit = (i * 7 + s * 5) % 6 !== 0;
      windowAt(k, wx, yb + 1.55, d / 2 + 0.07, 0, lit);
      windowAt(k, wx, yb + 1.55, -d / 2 - 0.07, Math.PI, (i * 3 + s * 2) % 4 !== 0);
    }
    // Fenetres de pignon (cote x).
    const nSide = Math.max(2, Math.round(d / 3.2));
    for (let i = 0; i < nSide; i++) {
      const wz = -d / 2 + ((i + 0.5) * d) / nSide;
      windowAt(k, w / 2 + 0.07, yb + 1.55, wz, Math.PI / 2, (i + s) % 3 !== 0);
      windowAt(k, -w / 2 - 0.07, yb + 1.55, wz, -Math.PI / 2, (i + s * 2) % 3 !== 0);
    }
  }
  // Lanternes d'entree.
  for (const sx of [-1, 1]) {
    k.cyl(0.07, 0.09, 2.4, 0x2b2f36, sx * 2.5, 1.2, d / 2 + 1.9);
    k.sphere(0.24, 0xffe2a0, sx * 2.5, 2.55, d / 2 + 1.9, true, 1, 1.25, 1, 6);
  }
  return k;
}

function buildChalet(b: ResortBuilding, em: Emitter[], refuge = false): Kit {
  const k = new Kit();
  const { w, d, h } = b;
  k.box(w + 0.4, 5.6, d + 0.4, STONE, 0, -2.3, 0);
  k.box(w, h, d, WOOD, 0, h / 2, 0);
  // Poutres d'angle et linteaux.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.3, h + 0.2, 0.3, WOOD_D, sx * (w / 2), h / 2, sz * (d / 2));
  k.box(w + 0.15, 0.22, d + 0.15, WOOD_D, 0, h * 0.52, 0);
  const ridge = roof(k, w, d, h, 0.72, WOOD, ROOF, false, 0.95, 0.36);
  const cx = w * 0.24;
  const cz = -d * 0.18;
  chimney(k, cx, h + ridge * 0.45, h + ridge + 0.9, cz, 0.8);
  em.push({ ...worldOf(b, cx, h + ridge + 1.7, cz), phase: em.length * 0.37 });
  // Porte, fenetres, balcon.
  k.box(1.15, 2.15, 0.14, 0x33200f, -w * 0.2, 1.4, d / 2 + 0.05);
  k.box(1.5, 0.16, 0.22, WOOD_L, -w * 0.2, 2.56, d / 2 + 0.08);
  windowAt(k, w * 0.2, 1.75, d / 2 + 0.07, 0, true);
  windowAt(k, 0, h * 0.52 + 1.5, d / 2 + 0.07, 0, (b.x * 7 + b.z * 3) % 5 > 1);
  windowAt(k, w / 2 + 0.07, 1.8, 0, Math.PI / 2, true);
  windowAt(k, -w / 2 - 0.07, 1.8, 0, -Math.PI / 2, false);
  balcony(k, w * 0.78, 0, h * 0.52 + 0.5, d / 2 + 0.58, 0, 1.1);
  // Reserve de bois contre le mur.
  for (let i = 0; i < 3; i++) k.box(2.2, 0.32, 0.5, i % 2 === 0 ? 0x8a6238 : 0x74502c, w / 2 - 1.4, 0.5 + i * 0.34, d / 2 + 0.42);
  k.sign(refuge ? b.name : b.name.replace('Chalet', 'Chalet'), Math.min(4.4, w * 0.55), 0.72, refuge ? 0 : w * 0.16, refuge ? h + 0.35 : 3.05, d / 2 + 0.14, 0, '#3c2a17', '#ffe6b8');
  return k;
}

function buildRestaurant(b: ResortBuilding, em: Emitter[]): Kit {
  const k = new Kit();
  const { w, d, h } = b;
  k.box(w + 0.5, 3.2, d + 0.5, STONE, 0, -1.1, 0);
  k.box(w, h, d, 0x8a6039, 0, h / 2, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.34, h + 0.2, 0.34, WOOD_D, sx * (w / 2), h / 2, sz * (d / 2));
  k.box(w + 0.2, 0.4, d + 0.2, WOOD_D, 0, 3.35, 0);
  const ridge = roof(k, w, d, h, 0.62, 0x8a6039, ROOF, w > d, 1.1, 0.42);
  chimney(k, w * 0.3, h + ridge * 0.4, h + ridge + 1.5, -d * 0.15, 0.95);
  em.push({ ...worldOf(b, w * 0.3, h + ridge + 2.3, -d * 0.15), phase: em.length * 0.37 });
  // Grande baie vitree panoramique allumee.
  for (let i = 0; i < 5; i++) {
    const wx = -w * 0.36 + i * (w * 0.18);
    k.box(w * 0.15, 2.2, 0.12, 0xffd27a, wx, 1.75, d / 2 + 0.06, 0, 0, 0, true);
    k.box(0.16, 2.4, 0.2, WOOD_D, wx - w * 0.09, 1.75, d / 2 + 0.1);
  }
  k.box(0.16, 2.4, 0.2, WOOD_D, w * 0.45, 1.75, d / 2 + 0.1);
  // Auvent rouge et blanc au-dessus de la terrasse.
  for (let i = 0; i < 10; i++) {
    k.box(w / 10, 0.12, 2.2, i % 2 === 0 ? 0xb83a2c : 0xf2ece0, -w / 2 + (i + 0.5) * (w / 10), 3.55, d / 2 + 1.1, 0, 0, 0.22, false);
  }
  for (const sx of [-1, 1]) k.box(0.16, 3.3, 0.16, WOOD_D, sx * (w / 2 - 0.3), 1.9, d / 2 + 2.1);
  // Etage : fenetres et balcon.
  const nWin = Math.max(3, Math.round(w / 3));
  for (let i = 0; i < nWin; i++) {
    const wx = -w / 2 + ((i + 0.5) * w) / nWin;
    windowAt(k, wx, h * 0.62 + 1.5, d / 2 + 0.07, 0, i % 2 === 0);
  }
  k.sign(b.name, Math.min(9, w * 0.72), 1.1, 0, h - 0.55, d / 2 + 0.16, 0, '#7a1f17', '#ffe9c4');
  return k;
}

function buildGare(b: ResortBuilding): Kit {
  const k = new Kit();
  const { w, d, h } = b;
  k.box(w + 0.6, 2.4, d + 0.6, STONE, 0, -0.8, 0);
  k.box(w, h, d, 0xa79a88, 0, h / 2, 0);
  // Bandeau bois et toit a faible pente (faitage le long de la largeur).
  k.box(w + 0.3, 1.5, d + 0.3, WOOD, 0, h - 0.35, 0);
  const ridge = roof(k, w, d, h + 0.4, 0.38, 0xb4a48e, ROOF, true, 1.2, 0.42);
  // Grande facade vitree (hall d'embarquement) + meneaux.
  for (let i = 0; i < 7; i++) {
    const wx = -w * 0.42 + i * (w * 0.14);
    k.box(w * 0.12, 3.1, 0.14, i === 3 ? 0xfff1cf : 0xffdf9e, wx, 1.8, d / 2 + 0.07, 0, 0, 0, true);
    k.box(0.18, 3.3, 0.24, WOOD_D, wx - w * 0.07, 1.8, d / 2 + 0.11);
  }
  k.box(0.18, 3.3, 0.24, WOOD_D, w * 0.49, 1.8, d / 2 + 0.11);
  k.box(w + 1.0, 0.22, 2.6, WOOD_D, 0, 3.55, d / 2 + 1.3);
  for (const sx of [-1, 0, 1]) k.box(0.2, 3.5, 0.2, WOOD_D, sx * (w / 2 - 0.4), 1.75, d / 2 + 2.45);
  k.sign(b.name, Math.min(10, w * 0.8), 1.25, 0, h + 1.25, d / 2 + 0.2, 0, '#123152', '#ffeccb', true);
  // Fanions de la station.
  for (const sx of [-1, 1]) {
    k.cyl(0.07, 0.09, 6.2, 0x8a94a3, sx * (w / 2 + 0.6), 3.1, d / 2 + 2.6, 0, 0, 0, false, 6);
    k.box(1.5, 0.9, 0.06, sx < 0 ? 0xd8452e : 0x2b6fb3, sx * (w / 2 + 0.6) + 0.78, 5.6, d / 2 + 2.6);
  }
  // Files d'attente : poteaux et sangles devant la gare.
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 5; i++) {
      const bx = -3.6 + i * 1.8;
      const bz = d / 2 + 3.1 + r * 1.5;
      k.cyl(0.06, 0.07, 1.0, 0x39404a, bx, 0.5, bz, 0, 0, 0, false, 6);
      k.sphere(0.12, 0xd8452e, bx, 1.05, bz, false, 1, 1, 1, 6);
      if (i < 4) k.box(1.8, 0.07, 0.05, 0xc7382b, bx + 0.9, 0.92, bz);
    }
  }
  // Bancs et panneaux d'information.
  for (const sx of [-1, 1]) {
    k.box(2.2, 0.12, 0.5, WOOD_L, sx * (w / 2 - 1.5), 0.55, d / 2 + 0.75);
    k.box(2.2, 0.5, 0.1, WOOD_L, sx * (w / 2 - 1.5), 0.95, d / 2 + 1.0);
    for (const lx of [-0.8, 0.8]) k.box(0.12, 0.55, 0.45, STONE_D, sx * (w / 2 - 1.5) + lx, 0.28, d / 2 + 0.75);
  }
  k.box(1.8, 1.2, 0.12, 0xffe0a0, w / 2 - 2.8, 4.25, d / 2 + 0.25, 0, 0, 0, true);
  void ridge;
  return k;
}

function buildOffice(b: ResortBuilding): Kit {
  const k = new Kit();
  const { w, d, h } = b;
  k.box(w + 0.4, 2.6, d + 0.4, STONE, 0, -0.9, 0);
  k.box(w, h, d, 0xc9b99f, 0, h / 2, 0);
  k.box(w + 0.2, 1.3, d + 0.2, WOOD, 0, 2.6, 0);
  const ridge = roof(k, w, d, h, 0.52, 0xc9b99f, ROOF, w > d, 1.0, 0.36);
  // Logo « i » lumineux et baie vitree.
  k.cyl(0.62, 0.62, 0.16, 0x1f6fb8, -w / 2 + 1.5, h + 0.9, d / 2 + 0.12, 0, 0, 0, true, 14);
  k.box(0.2, 0.8, 0.2, 0xffffff, -w / 2 + 1.5, h + 0.9, d / 2 + 0.14, 0, 0, 0, true);
  k.box(0.3, 0.26, 0.2, 0xffffff, -w / 2 + 1.5, h + 1.25, d / 2 + 0.14, 0, 0, 0, true);
  for (const sx of [-0.18, 0.18]) k.box(w * 0.28, 2.3, 0.12, 0xffe3a8, sx * w, 1.5, d / 2 + 0.06, 0, 0, 0, true);
  k.box(0.14, 2.5, 0.2, WOOD_D, 0, 1.5, d / 2 + 0.09);
  for (const sx of [-1, 1]) k.box(0.14, 2.5, 0.2, WOOD_D, sx * w * 0.33, 1.5, d / 2 + 0.09);
  k.sign('Office de tourisme', Math.min(8.5, w * 0.78), 0.95, 0, h - 0.1, d / 2 + 0.2, 0, '#123a63', '#ffffff', true);
  chimney(k, w * 0.28, h + ridge * 0.5, h + ridge + 0.8, -d * 0.2, 0.7);
  void b;
  return k;
}

function buildShop(b: ResortBuilding, kind: 'location' | 'ecole' | 'caisses'): Kit {
  const k = new Kit();
  const { w, d, h } = b;
  k.box(w + 0.4, 2.4, d + 0.4, STONE, 0, -0.8, 0);
  k.box(w, h, d, kind === 'caisses' ? 0x9b8f7e : kind === 'ecole' ? 0x2f5f96 : 0x7d5636, 0, h / 2, 0);
  const ridge = roof(k, w, d, h, 0.55, kind === 'ecole' ? 0x2f5f96 : 0x7d5636, ROOF, w > d, 0.9, 0.34);
  const title = kind === 'location' ? 'Location de skis' : kind === 'ecole' ? 'École de ski — ESF' : 'Caisses · Forfaits';
  const bg = kind === 'location' ? '#1c4a3a' : kind === 'ecole' ? '#123a6b' : '#5a3a12';
  k.sign(title, Math.min(8, w * 0.74), 0.95, 0, h + ridge * 0.35 + 0.3, d / 2 + 0.22, 0, bg, '#ffe9c4', true);
  // Vitrines allumees.
  const n = Math.max(2, Math.round(w / 2.6));
  for (let i = 0; i < n; i++) {
    const wx = -w / 2 + ((i + 0.5) * w) / n;
    k.box(w / n - 0.7, 2.0, 0.12, 0xffdd9c, wx, 1.55, d / 2 + 0.06, 0, 0, 0, true);
    k.box(0.16, 2.3, 0.2, WOOD_D, wx - (w / n - 0.7) / 2 - 0.1, 1.55, d / 2 + 0.1);
  }
  k.box(0.16, 2.3, 0.2, WOOD_D, w / 2 - 0.25, 1.55, d / 2 + 0.1);
  // Auvent.
  k.box(w + 0.6, 0.14, 1.8, kind === 'ecole' ? 0xd8452e : kind === 'location' ? 0x1f7a5a : 0xb07a2a, 0, 3.0, d / 2 + 0.95, 0, 0, 0.14);
  if (kind === 'location') {
    // Racks de skis et snowboards colores devant la boutique.
    for (let r = 0; r < 2; r++) {
      const rz = d / 2 + 1.6 + r * 0.7;
      k.box(w * 0.62, 0.1, 0.12, 0x39404a, -w * 0.1, 1.25, rz);
      for (let i = 0; i < 12; i++) {
        const col = [0xd8452e, 0x2b6fb3, 0xe0ad19, 0x2fa84f, 0xff8a2a, 0x6a3fb5][(i + r * 2) % 6];
        k.box(0.11, 1.55, 0.05, col, -w * 0.38 + i * (w * 0.58 / 11), 0.82, rz + 0.08, 0, 0.16);
      }
      for (const sx of [-1, 1]) k.box(0.1, 1.3, 0.1, 0x39404a, -w * 0.1 + sx * w * 0.31, 0.65, rz);
    }
  }
  if (kind === 'ecole') {
    // Bannieres et fanions de l'ecole de ski.
    for (const sx of [-1, 1]) {
      k.cyl(0.06, 0.08, 4.6, 0x8a94a3, sx * (w / 2 - 0.4), 2.3, d / 2 + 1.9, 0, 0, 0, false, 6);
      k.box(0.9, 2.2, 0.05, 0xd8452e, sx * (w / 2 - 0.4) + 0.5, 3.3, d / 2 + 1.9);
      k.box(0.45, 0.45, 0.07, 0xffffff, sx * (w / 2 - 0.4) + 0.5, 3.5, d / 2 + 1.92, 0, 0, 0, true);
    }
  }
  if (kind === 'caisses') {
    k.box(2.6, 1.6, 0.12, 0xffe6b0, 0, 1.6, d / 2 + 0.07, 0, 0, 0, true);
    k.box(0.12, 1.7, 0.2, WOOD_D, 0, 1.6, d / 2 + 0.1);
  }
  chimney(k, w * 0.26, h + ridge * 0.4, h + ridge + 0.6, -d * 0.16, 0.6);
  return k;
}

function buildChapelle(): Kit {
  const k = new Kit();
  k.box(8.0, 2.2, 11.0, STONE_D, 0, -0.6, 0);
  k.box(7, 5.2, 10, 0xc8c2b6, 0, 2.6, 0);
  roof(k, 7, 10, 5.2, 0.95, 0xc8c2b6, 0x3d3a44, false, 0.7, 0.4);
  // Clocher au-dessus de l'entree.
  k.box(2.4, 9.0, 2.4, 0xc8c2b6, 0, 4.5, 5.6);
  k.box(2.7, 0.3, 2.7, STONE_D, 0, 9.1, 5.6);
  k.cone(2.0, 3.6, 0x3d3a44, 0, 11.0, 5.6, 0, 0, 0, false, 4);
  k.cone(2.1, 0.5, SNOW, 0, 11.4, 5.6, 0, 0, 0, false, 4);
  k.box(0.16, 1.2, 0.3, 0xffe2a0, 0, 12.5, 5.6, 0, 0, 0, true);
  k.box(0.8, 0.16, 0.3, 0xffe2a0, 0, 12.7, 5.6, 0, 0, 0, true);
  k.box(0.9, 1.1, 0.14, 0xffd58a, 0, 8.0, 6.85, 0, 0, 0, true);
  k.box(1.7, 2.6, 0.16, 0x3a2614, 0, 1.3, 5.06);
  k.box(0.7, 0.7, 0.12, 0xffd58a, 0, 3.9, 5.07, 0, 0, 0, true);
  for (const sz of [-3, 0, 3]) for (const sx of [-1, 1]) windowAt(k, sx * 3.57, 2.8, sz, (sx * Math.PI) / 2, true);
  return k;
}

function buildSapin(): Kit {
  const k = new Kit();
  k.cyl(0.42, 0.55, 2.2, 0x4a3220, 0, 1.1, 0, 0, 0, 0, false, 8);
  const tiers = [
    { y: 3.1, r: 3.0, h: 3.2 },
    { y: 5.0, r: 2.35, h: 3.0 },
    { y: 6.8, r: 1.7, h: 2.8 },
    { y: 8.4, r: 1.05, h: 2.6 },
  ];
  const rnd = (i: number): number => Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
  for (const t of tiers) {
    k.cone(t.r, t.h, 0x1f5a3a, 0, t.y + t.h / 2 - 0.6, 0, 0, 0, 0, false, 12);
    k.cone(t.r * 0.82, 0.5, SNOW, 0, t.y + t.h / 2 - 0.25, 0, 0, 0, 0, false, 12);
  }
  // Guirlande de boules lumineuses.
  for (let i = 0; i < 46; i++) {
    const u = i / 46;
    const y = 1.6 + u * 7.8;
    const r = (1 - u) * 2.7 + 0.35;
    const a = i * 2.4;
    const col = [0xffd23f, 0xd8452e, 0x38b6ff, 0xff8a2a, 0x7ce07c][i % 5];
    k.sphere(0.16, col, Math.cos(a) * r, y, Math.sin(a) * r, true, 1, 1, 1, 6);
  }
  // Etoile au sommet.
  k.sphere(0.42, 0xffe27a, 0, 10.35, 0, true, 1, 1, 1, 6);
  k.box(1.1, 0.14, 0.1, 0xffe27a, 0, 10.35, 0, 0, 0, 0, true);
  k.box(0.14, 1.1, 0.1, 0xffe27a, 0, 10.35, 0, 0, 0, 0, true);
  // Cadeaux au pied du sapin.
  for (let i = 0; i < 5; i++) {
    const a = rnd(i) * Math.PI * 2;
    const r = 2.0 + rnd(i + 9) * 0.9;
    const s = 0.55 + rnd(i + 4) * 0.35;
    k.box(s, s * 0.8, s, [0xd8452e, 0x2b6fb3, 0xe0ad19][i % 3], Math.cos(a) * r, s * 0.4, Math.sin(a) * r, a);
    k.box(s * 1.04, 0.08, s * 0.14, 0xffffff, Math.cos(a) * r, s * 0.8, Math.sin(a) * r, a);
  }
  return k;
}

function buildTerrasse(b: ResortBuilding): Kit {
  const k = new Kit();
  const { w, d } = b;
  // Platelage en bois et garde-corps.
  k.box(w, 0.32, d, 0x8a6238, 0, 0.2, 0);
  for (let i = 0; i < 9; i++) k.box(0.08, 0.35, d, 0x6a4a2a, -w / 2 + (i + 0.5) * (w / 9), 0.2, 0);
  for (const sx of [-1, 1]) {
    k.box(0.12, 0.1, d, WOOD_L, sx * (w / 2 - 0.06), 1.05, 0);
    k.box(0.12, 0.1, d, WOOD_L, sx * (w / 2 - 0.06), 0.65, 0);
    for (let i = 0; i <= 6; i++) k.box(0.1, 1.0, 0.1, WOOD_L, sx * (w / 2 - 0.06), 0.55, -d / 2 + (i / 6) * d);
  }
  k.box(w, 0.1, 0.12, WOOD_L, 0, 1.05, -d / 2 + 0.06);
  for (let i = 0; i <= 10; i++) k.box(0.1, 1.0, 0.1, WOOD_L, -w / 2 + (i / 10) * w, 0.55, -d / 2 + 0.06);
  // Tables rondes, chaises et parasols.
  for (let i = 0; i < 4; i++) {
    const tx = -w / 2 + 2.0 + i * ((w - 4.0) / 3);
    const tz = 0.4;
    k.cyl(0.62, 0.62, 0.08, 0xdcd3c2, tx, 1.12, tz, 0, 0, 0, false, 10);
    k.cyl(0.07, 0.1, 0.75, 0x39404a, tx, 0.75, tz, 0, 0, 0, false, 6);
    for (const s of [-1, 1]) {
      k.box(0.5, 0.08, 0.5, 0x6a4a2a, tx + s * 1.05, 0.85, tz, 0, 0, 0);
      k.box(0.5, 0.5, 0.08, 0x6a4a2a, tx + s * 1.28, 1.1, tz, 0, 0, 0);
      for (const lx of [-0.18, 0.18]) k.box(0.07, 0.5, 0.45, 0x4a3020, tx + s * 1.05 + lx, 0.62, tz);
    }
    if (i % 2 === 0) {
      k.cyl(0.05, 0.06, 2.5, 0x9a8a70, tx, 2.0, tz, 0, 0, 0, false, 6);
      k.cone(1.9, 0.75, i === 0 ? 0xb83a2c : 0xf0e9da, tx, 3.35, tz, 0, 0, 0, false, 10);
      k.sphere(0.09, 0xffe2a0, tx, 3.8, tz, true, 1, 1, 1, 5);
    }
  }
  // Guirlande lumineuse entre les poteaux.
  for (const sx of [-1, 1]) k.cyl(0.07, 0.09, 3.6, WOOD_D, sx * (w / 2 - 0.3), 2.0, -d / 2 + 0.3, 0, 0, 0, false, 6);
  for (let i = 0; i < 12; i++) {
    const u = i / 11;
    k.sphere(0.11, i % 3 === 0 ? 0xffd23f : i % 3 === 1 ? 0xff8a2a : 0xfff0c0, -w / 2 + 0.4 + u * (w - 0.8), 3.7 - Math.sin(u * Math.PI) * 0.45, -d / 2 + 0.3, true, 1, 1, 1, 5);
  }
  return k;
}

function buildParking(b: ResortBuilding): Kit {
  const k = new Kit();
  const { w, d } = b;
  k.box(w, 0.3, d, 0x3a3f47, 0, 0.12, 0);
  // Bordures de neige tassee.
  k.box(w + 0.6, 0.8, 1.6, SNOW, 0, 0.45, d / 2 + 0.5);
  k.box(w + 0.6, 0.8, 1.6, SNOW, 0, 0.45, -d / 2 - 0.5);
  k.box(1.6, 0.8, d, SNOW, w / 2 + 0.5, 0.45, 0);
  k.box(1.6, 0.8, d, SNOW, -w / 2 - 0.5, 0.45, 0);
  // Places tracees.
  for (let i = 0; i < 6; i++) k.box(0.12, 0.03, 5.0, 0xd8dde3, -w / 2 + 2.2 + i * ((w - 4.4) / 5), 0.29, 0);
  // Voitures enneigees.
  const cols = [0xb83a2c, 0x2b4f7a, 0xd8d8d8, 0x2f6a4a, 0x8a6a2a, 0x4a4f57, 0x1f3a63];
  for (let i = 0; i < 7; i++) {
    const cx = -w / 2 + 2.2 + ((i + 0.5) * (w - 4.4)) / 6 + (i > 5 ? 1.6 : 0);
    const cz = i % 2 === 0 ? 2.6 : -2.6;
    const ry = i % 2 === 0 ? 0 : Math.PI;
    k.box(1.85, 0.72, 4.1, cols[i], cx, 0.72, cz, ry);
    k.box(1.6, 0.62, 2.1, 0x22303f, cx, 1.35, cz - 0.15 * (i % 2 === 0 ? 1 : -1), ry);
    k.box(1.58, 0.12, 2.0, SNOW, cx, 1.72, cz - 0.15 * (i % 2 === 0 ? 1 : -1), ry);
    for (const sx of [-0.85, 0.85]) for (const sz of [-1.3, 1.3]) k.cyl(0.32, 0.32, 0.24, 0x1a1c20, cx + sx, 0.42, cz + sz, 0, 0, Math.PI / 2, false, 8);
    k.box(1.5, 0.08, 0.8, SNOW, cx, 1.12, cz + 1.5 * (i % 2 === 0 ? 1 : -1), ry);
  }
  // Lampadaires.
  for (let i = 0; i < 3; i++) {
    const lx = -w / 2 + 3 + i * ((w - 6) / 2);
    k.cyl(0.09, 0.12, 6.2, 0x4a515c, lx, 3.2, d / 2 - 1.2, 0, 0, 0, false, 6);
    k.box(1.1, 0.12, 0.3, 0x4a515c, lx, 6.3, d / 2 - 1.2 - 0.45, 0, 0, 0);
    k.sphere(0.2, 0xffe4a6, lx, 6.18, d / 2 - 1.65, true, 1.2, 0.6, 1, 6);
  }
  // Guerite du parking.
  k.box(2.4, 2.5, 2.4, 0xb9b2a4, w / 2 - 2.2, 1.5, d / 2 + 0.8);
  k.box(2.9, 0.2, 2.9, ROOF, w / 2 - 2.2, 2.85, d / 2 + 0.8);
  k.box(2.7, 0.18, 2.7, SNOW, w / 2 - 2.2, 3.03, d / 2 + 0.8);
  k.box(1.6, 1.0, 0.1, 0xffdd9c, w / 2 - 2.2, 1.7, d / 2 + 2.03, 0, 0, 0, true);
  return k;
}

/** Toutes les vues des stations, villages et refuges de bord de piste. */
export class ResortViews {
  readonly group = new THREE.Group();
  private readonly emitters: Emitter[] = [];
  private readonly smoke: THREE.Points;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly puffs = 7;

  constructor(scene: THREE.Scene, resorts: ResortDef[], refuges: TrailRefuge[]) {
    this.group.name = 'resorts';
    scene.add(this.group);
    for (const r of resorts) {
      for (const b of r.buildings) {
        let k: Kit;
        switch (b.type) {
          case 'hotel':
            k = buildHotel(b, this.emitters);
            break;
          case 'chalet':
            k = buildChalet(b, this.emitters);
            break;
          case 'restaurant':
            k = buildRestaurant(b, this.emitters);
            break;
          case 'gare':
            k = buildGare(b);
            break;
          case 'office':
            k = buildOffice(b);
            break;
          case 'location':
          case 'ecole':
          case 'caisses':
            k = buildShop(b, b.type);
            break;
          case 'chapelle':
            k = buildChapelle();
            break;
          case 'sapin':
            k = buildSapin();
            break;
          case 'terrasse':
            k = buildTerrasse(b);
            break;
          default:
            k = buildParking(b);
            break;
        }
        const g = k.build(`${r.id}:${b.type}`);
        k.dispose();
        g.position.set(b.x, b.y, b.z);
        g.rotation.y = b.rot;
        this.group.add(g);
      }
    }
    for (const rf of refuges) {
      const k = buildChalet({ ...rf.def, type: 'chalet', collide: true }, this.emitters, true);
      const g = k.build(`refuge:${rf.trailId}`);
      k.dispose();
      g.position.set(rf.x, rf.y, rf.z);
      g.rotation.y = rf.rot;
      this.group.add(g);
    }

    // Fumee des cheminees : un seul nuage de points anime.
    const n = this.emitters.length * this.puffs;
    const pos = new Float32Array(n * 3);
    this.posAttr = new THREE.BufferAttribute(pos, 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.posAttr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.smoke = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: 2.6,
        map: puffTexture(),
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        color: 0xe8eef4,
        sizeAttenuation: true,
      }),
    );
    this.smoke.frustumCulled = false;
    this.smoke.name = 'chimney-smoke';
    this.group.add(this.smoke);
    this.update(0);
  }

  /** Animes la fumee (les cheminees restent visibles de loin). */
  update(time: number): void {
    const arr = this.posAttr.array as Float32Array;
    const K = this.puffs;
    let i = 0;
    for (const e of this.emitters) {
      for (let k = 0; k < K; k++) {
        const t = (time * 0.16 + e.phase + k / K) % 1;
        arr[i++] = e.x + Math.sin(t * 5 + e.phase * 9 + k) * (0.3 + t * 0.9) + t * 2.6;
        arr[i++] = e.y + t * 8.5;
        arr[i++] = e.z + Math.cos(t * 4 + e.phase * 7 + k) * (0.3 + t * 0.7) + t * 1.1;
      }
    }
    this.posAttr.needsUpdate = true;
  }
}

let cachedPuff: THREE.CanvasTexture | null = null;
function puffTexture(): THREE.CanvasTexture {
  if (cachedPuff) return cachedPuff;
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const c = cv.getContext('2d')!;
  const g = c.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.45, 'rgba(240,244,250,0.55)');
  g.addColorStop(1, 'rgba(240,244,250,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  cachedPuff = new THREE.CanvasTexture(cv);
  return cachedPuff;
}

