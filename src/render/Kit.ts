import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Couleur : entier hex (0xrrggbb) ou triplet lineaire [r, g, b] (0..1). */
export type Col = number | [number, number, number];

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/** Materiaux partages par tous les modeles construits avec Kit. */
export const KIT_STD = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.02 });
export const KIT_GLOW = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });

/**
 * Constructeur de modeles en code : on empile des primitives colorees (boites,
 * cylindres, cones, prismes) dans deux lots (standard / lumineux) puis on les
 * fusionne en un ou deux maillages. Resultat : des batiments riches (toits,
 * balcons, fenetres allumees, enseignes) avec tres peu d'appels de rendu.
 */
export class Kit {
  private std: THREE.BufferGeometry[] = [];
  private glow: THREE.BufferGeometry[] = [];
  private signs: THREE.Mesh[] = [];
  private signMats: THREE.Material[] = [];

  /** Ajoute une geometrie transformee et coloree. */
  add(
    geo: THREE.BufferGeometry,
    color: Col,
    x = 0,
    y = 0,
    z = 0,
    ry = 0,
    rx = 0,
    rz = 0,
    glow = false,
    sx = 1,
    sy = 1,
    sz = 1,
  ): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    _e.set(rx, ry, rz, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    if (Array.isArray(color)) _c.setRGB(color[0], color[1], color[2]);
    else _c.setHex(color);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = _c.r;
      arr[i * 3 + 1] = _c.g;
      arr[i * 3 + 2] = _c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    // Attributs normalises : position, normal, uv, color (comme tous les primitives).
    if (!g.attributes.uv) {
      const uv = new Float32Array(n * 2);
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    (glow ? this.glow : this.std).push(g);
    return this;
  }

  box(w: number, h: number, d: number, color: Col, x = 0, y = 0, z = 0, ry = 0, rz = 0, rx = 0, glow = false): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, ry, rx, rz, glow);
  }

  cyl(
    rt: number,
    rb: number,
    h: number,
    color: Col,
    x = 0,
    y = 0,
    z = 0,
    ry = 0,
    rx = 0,
    rz = 0,
    glow = false,
    radial = 8,
  ): this {
    return this.add(new THREE.CylinderGeometry(rt, rb, h, radial), color, x, y, z, ry, rx, rz, glow);
  }

  cone(r: number, h: number, color: Col, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, glow = false, radial = 8): this {
    return this.add(new THREE.ConeGeometry(r, h, radial), color, x, y, z, ry, rx, rz, glow);
  }

  sphere(r: number, color: Col, x = 0, y = 0, z = 0, glow = false, sx = 1, sy = 1, sz = 1, detail = 8): this {
    return this.add(new THREE.SphereGeometry(r, detail, Math.max(4, Math.round(detail * 0.6))), color, x, y, z, 0, 0, 0, glow, sx, sy, sz);
  }

  /** Barre cylindrique entre deux points. */
  bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, color: Col, glow = false): this {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return this;
    const g = new THREE.CylinderGeometry(r, r, len, 5);
    const dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(1, 1, 1));
    const geo = g.index ? g.toNonIndexed() : g;
    geo.applyMatrix4(_m);
    return this.add(geo, color, 0, 0, 0, 0, 0, 0, glow);
  }

  /** Prisme triangulaire (pignon de toit) : base de largeur w, hauteur h, profondeur d. */
  prism(w: number, h: number, d: number, color: Col, x = 0, y = 0, z = 0, ry = 0, glow = false): this {
    const sh = new THREE.Shape();
    sh.moveTo(-w / 2, 0);
    sh.lineTo(w / 2, 0);
    sh.lineTo(0, h);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false });
    g.translate(0, 0, -d / 2);
    return this.add(g, color, x, y, z, ry, 0, 0, glow);
  }

  /** Enseigne textuelle (panneau peint, non lumineux sauf demande). */
  sign(
    text: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    ry = 0,
    bg = '#1f3a5f',
    fg = '#ffffff',
    glow = false,
  ): this {
    const tex = makeSignTexture(text, bg, fg);
    const mat = glow
      ? new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    this.signs.push(m);
    this.signMats.push(mat);
    return this;
  }

  /** Finalise : fusionne les lots et renvoie le groupe du modele. */
  build(name: string, cast = true): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    if (this.std.length > 0) {
      const geo = mergeGeometries(this.std, false);
      if (geo) {
        const m = new THREE.Mesh(geo, KIT_STD);
        m.castShadow = cast;
        m.receiveShadow = true;
        g.add(m);
      }
      this.std = [];
    }
    if (this.glow.length > 0) {
      const geo = mergeGeometries(this.glow, false);
      if (geo) {
        const m = new THREE.Mesh(geo, KIT_GLOW);
        m.name = 'glow';
        g.add(m);
      }
      this.glow = [];
    }
    for (const s of this.signs) g.add(s);
    this.signs = [];
    return g;
  }

  dispose(): void {
    for (const m of this.signMats) {
      const map = (m as THREE.MeshBasicMaterial).map;
      if (map) map.dispose();
      m.dispose();
    }
    this.signMats = [];
  }
}

/** Texture d'enseigne : fond uni, texte centre, ajuste a la largeur. */
export function makeSignTexture(text: string, bg: string, fg = '#ffffff', accent = ''): THREE.CanvasTexture {
  const W = 512;
  const H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  if (accent) {
    c.fillStyle = accent;
    c.fillRect(0, 0, 16, H);
    c.fillRect(W - 16, 0, 16, H);
  }
  c.strokeStyle = 'rgba(255,255,255,0.55)';
  c.lineWidth = 6;
  c.strokeRect(4, 4, W - 8, H - 8);
  c.fillStyle = fg;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let size = 62;
  const family = 'system-ui, "Segoe UI", sans-serif';
  do {
    c.font = `800 ${size}px ${family}`;
    size -= 2;
  } while (c.measureText(text).width > W - 44 && size > 18);
  c.fillText(text, W / 2, H / 2 + 3);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
