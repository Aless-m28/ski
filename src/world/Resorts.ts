import type { Heightfield, HeightSample } from './Heightfield';
import type { LiftDef } from './Lifts';
import type { BuildingDef } from './WorldProps';
import type { TrailDef, TrailsNetwork } from './Trails';
import { clamp } from './Random';
import type { MapDest } from '../ui/Destinations';

/**
 * Stations et villages d'Alpine : donnees pures (sans DOM ni Three.js).
 * Trois sites credibles autour des gares de remontees, avec des batiments
 * types (gare d'embarquement, office de tourisme, hotels, chalets, restaurant
 * d'altitude, location de skis, ecole de ski, caisses, parking, sapin de Noel,
 * terrasse) et quelques refuges en bord de piste.
 */

export type ResortBuildingType =
  | 'gare'
  | 'office'
  | 'hotel'
  | 'chalet'
  | 'restaurant'
  | 'location'
  | 'ecole'
  | 'caisses'
  | 'parking'
  | 'sapin'
  | 'terrasse'
  | 'chapelle';

export interface ResortBuilding {
  type: ResortBuildingType;
  name: string;
  x: number;
  y: number;
  z: number;
  /** Rotation (rad) : la facade (+z local) regarde la place. */
  rot: number;
  w: number;
  d: number;
  h: number;
  /** Rayon de collision. */
  r: number;
  base: number;
  top: number;
  /** false : decor sans collision (sapin, terrasse, parking). */
  collide: boolean;
}

export interface ResortDef {
  id: string;
  name: string;
  kind: 'station' | 'village';
  tagline: string;
  /** Centre de la place. */
  x: number;
  y: number;
  z: number;
  radius: number;
  liftIds: string[];
  buildings: ResortBuilding[];
  /** Point d'arrivee (teleportation) sur la place. */
  dest: { x: number; z: number; yaw: number };
}

/** Refuge de bord de piste (chalet + point de reprise). */
export interface TrailRefuge {
  name: string;
  trailId: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  def: BuildingDef;
}

interface SiteSpec {
  id: string;
  name: string;
  kind: 'station' | 'village';
  tagline: string;
  liftId: string;
  /** Titres et noms propres au site. */
  hotels: string[];
  restaurant: string;
  chalets: number;
  chapelle: boolean;
}

const SITES: SiteSpec[] = [
  {
    id: 'valmont',
    name: 'Valmont 1650',
    kind: 'station',
    tagline: 'Station principale · départ du téléphérique, front de neige',
    liftId: 'tc-belvedere',
    hotels: ['Hôtel du Belvédère', 'Grand Hôtel des Neiges'],
    restaurant: 'Restaurant d’altitude Le Panorama',
    chalets: 4,
    chapelle: false,
  },
  {
    id: 'belvedere',
    name: 'Belvédère',
    kind: 'village',
    tagline: 'Village de montagne · télésiège du Belvédère et télécabine du Pré',
    liftId: 'ts-belvedere',
    hotels: ['Hôtel des Crêtes'],
    restaurant: 'Auberge du Vieux Four',
    chalets: 7,
    chapelle: true,
  },
  {
    id: 'cretes',
    name: 'Les Crêtes',
    kind: 'station',
    tagline: 'Station du télésiège des Crêtes · accès téléski du Bois',
    liftId: 'ts-cretes',
    hotels: ['Hôtel de la Combe', 'Résidence Les Cristaux'],
    restaurant: 'Restaurant du Col des Crêtes',
    chalets: 4,
    chapelle: false,
  },
];

const sample: HeightSample = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };

/** Hauteur du terrain et validite d'un point (pas de lac). */
function groundAt(hf: Heightfield, x: number, z: number): { ok: boolean; y: number; slope: number } {
  hf.coreAt(x, z, sample);
  if (sample.lake) return { ok: false, y: sample.h, slope: 1 };
  const slope = Math.tan(hf.slopeAngle(x, z));
  return { ok: true, y: sample.h, slope };
}

/**
 * Cherche la place la plus plate autour de la gare aval : on balaie des
 * anneaux de 15 a 135 m et on garde le meilleur compromis platitude / proximite.
 */
function findPlaza(hf: Heightfield, ax: number, az: number): { x: number; z: number; y: number } {
  let best = { x: ax, z: az, y: groundAt(hf, ax, az).y };
  let bestScore = -Infinity;
  for (let ring = 0; ring <= 9; ring++) {
    const rad = ring * 15;
    const n = ring === 0 ? 1 : 16;
    for (let a = 0; a < n; a++) {
      const t = (a / n) * Math.PI * 2;
      const x = ax + Math.cos(t) * rad;
      const z = az + Math.sin(t) * rad;
      const g = groundAt(hf, x, z);
      if (!g.ok) continue;
      // Platitude : pente au centre + variation sur 3 points a 24 m.
      let rough = g.slope;
      let ok = true;
      for (let k = 0; k < 3; k++) {
        const t2 = t + (k * Math.PI * 2) / 3;
        const g2 = groundAt(hf, x + Math.cos(t2) * 24, z + Math.sin(t2) * 24);
        if (!g2.ok) {
          ok = false;
          break;
        }
        rough = Math.max(rough, g2.slope, Math.abs(g2.y - g.y) / 24);
      }
      if (!ok) continue;
      // On prefere une place proche de la gare, pas trop pentue, un peu en aval.
      const score = -rough * 3.2 - rad * 0.011 - (g.y - groundAt(hf, ax, az).y) * 0.004;
      if (score > bestScore) {
        bestScore = score;
        best = { x, z, y: g.y };
      }
    }
  }
  return best;
}

interface Placed {
  x: number;
  y: number;
  z: number;
  rot: number;
}

/**
 * Place un batiment sur un anneau autour de la place, face au centre. Renvoie
 * null si le terrain est un lac ou trop pentu a cet endroit.
 */
function placeOnRing(hf: Heightfield, cx: number, cz: number, cy: number, angle: number, radius: number, maxSlope = 0.42, maxDy = 16): Placed | null {
  for (let tries = 0; tries < 4; tries++) {
    const r = radius + tries * 9;
    const x = cx + Math.cos(angle) * r;
    const z = cz + Math.sin(angle) * r;
    const g = groundAt(hf, x, z);
    if (!g.ok || g.slope > maxSlope) continue;
    // Decalage vertical tolere : le soubassement masque la pente.
    if (Math.abs(g.y - cy) > maxDy) continue;
    return { x, y: g.y, z, rot: Math.atan2(cx - x, cz - z) };
  }
  return null;
}

/** Construit les trois stations / villages (deterministe). */
export function buildResorts(hf: Heightfield, lifts: LiftDef[]): ResortDef[] {
  const out: ResortDef[] = [];
  for (const spec of SITES) {
    const lift = lifts.find((l) => l.id === spec.liftId) ?? lifts[0];
    if (!lift) continue;
    let plaza = findPlaza(hf, lift.bottom.x, lift.bottom.z);
    // Place et auvent « Location de skis » degages du point d'embarquement :
    // si la place tombe sur la gare aval, on la decale de 26 m en aval de la ligne.
    if (Math.hypot(plaza.x - lift.bottom.x, plaza.z - lift.bottom.z) <= 6) {
      const lx = lift.top.x - lift.bottom.x;
      const lz = lift.top.z - lift.bottom.z;
      const ll = Math.hypot(lx, lz) || 1;
      const ax = lift.bottom.x - (lx / ll) * 26;
      const az = lift.bottom.z - (lz / ll) * 26;
      const g = groundAt(hf, ax, az);
      plaza = g.ok ? { x: ax, z: az, y: g.y } : findPlaza(hf, ax, az);
    }
    const buildings: ResortBuilding[] = [];
    // Aucun batiment (ni son auvent) a moins de 22 m du point d'embarquement.
    const nearLiftFoot = (q: Placed): boolean => Math.hypot(q.x - lift.bottom.x, q.z - lift.bottom.z) < 22;

    const add = (
      type: ResortBuildingType,
      name: string,
      ring: number,
      angle: number,
      w: number,
      d: number,
      h: number,
      collide = true,
      maxSlope = 0.42,
      fixed?: Placed,
    ): void => {
      let p = fixed ?? placeOnRing(hf, plaza.x, plaza.z, plaza.y, angle, ring, maxSlope);
      if (p && !fixed && nearLiftFoot(p)) p = null;
      // Repli : on decale l'angle, on eloigne et on tolere une pente plus forte.
      if (!p && !fixed) {
        for (const [lim, dy] of [[maxSlope, 18], [maxSlope + 22 * 0.01, 21], [0.8, 28]]) {
          for (let extra = 0; extra <= 18 && !p; extra += 9) {
            for (const da of [0.3, -0.3, 0.6, -0.6, 1.0, -1.0, 1.6, -1.6, 2.2, -2.2, 2.8, -2.8, Math.PI]) {
              const q = placeOnRing(hf, plaza.x, plaza.z, plaza.y, angle + da, ring + extra, lim, dy);
              if (q && !nearLiftFoot(q)) {
                p = q;
                break;
              }
            }
          }
          if (p) break;
        }
      }
      if (!p) return;
      const r = Math.hypot(w, d) * 0.42;
      buildings.push({
        type,
        name,
        x: p.x,
        y: p.y,
        z: p.z,
        rot: p.rot,
        w,
        d,
        h,
        r,
        base: p.y - 4,
        top: p.y + h + (type === 'hotel' ? 7.5 : 5.5),
        collide,
      });
    };

    // 1) Halle d'embarquement de la gare, cote gare aval, legerement en retrait.
    {
      const dx = plaza.x - lift.bottom.x;
      const dz = plaza.z - lift.bottom.z;
      const dl = Math.hypot(dx, dz);
      // Place deja sur la gare aval : la halle est decalee sur le cote de la
      // ligne (et non sur la gare elle-meme) pour laisser l'arrivee degagee.
      const lx = lift.top.x - lift.bottom.x;
      const lz = lift.top.z - lift.bottom.z;
      const ll = Math.hypot(lx, lz) || 1;
      const ux = dl > 6 ? dx / dl : lz / ll;
      const uz = dl > 6 ? dz / dl : -lx / ll;
      const gx = lift.bottom.x + ux * 17;
      const gz = lift.bottom.z + uz * 17;
      const g = groundAt(hf, gx, gz);
      if (g.ok) {
        add('gare', `Gare d’embarquement — ${spec.name}`, 0, 0, 13, 9, 6.2, true, 1, {
          x: gx,
          y: g.y,
          z: gz,
          rot: Math.atan2(plaza.x - gx, plaza.z - gz),
        });
      }
    }

    // 2) Centre de la place : sapin de Noel, caisses, office de tourisme.
    add('sapin', 'Sapin de Noël', 0, 0, 5, 5, 11, false, 1, { x: plaza.x, y: plaza.y, z: plaza.z, rot: 0 });
    add('caisses', 'Caisses — Forfaits', 15, 0.5, 7, 4.6, 3.4);
    add('office', 'Office de tourisme', 25, 1.45, 11, 8, 5.6);
    add('ecole', 'École de ski français', 27, 2.45, 11, 7, 4.8);
    add('location', 'Location de skis et snowboards', 27, 3.4, 10, 7, 4.6);
    add('restaurant', spec.restaurant, 30, 4.35, 13, 10, 6.4);
    // Terrasse en bois devant le restaurant (cote place).
    {
      const rest = buildings.find((b) => b.type === 'restaurant');
      if (rest) {
        const tx = rest.x + Math.sin(rest.rot) * 10.5;
        const tz = rest.z + Math.cos(rest.rot) * 10.5;
        const g = groundAt(hf, tx, tz);
        if (g.ok) {
          buildings.push({
            type: 'terrasse',
            name: `Terrasse — ${spec.restaurant}`,
            x: tx,
            y: g.y,
            z: tz,
            rot: rest.rot,
            w: 11,
            d: 6.5,
            h: 0.4,
            r: 0,
            base: g.y - 1,
            top: g.y + 3,
            collide: false,
          });
        }
      }
    }
    // Hotels et chalets repartis en couronne (angles libres).
    for (let i = 0; i < spec.hotels.length; i++) {
      add('hotel', spec.hotels[i], 47 + i * 8, 5.25 + i * 0.8, 16, 11, i === 0 ? 9.5 : 8.5);
    }
    for (let i = 0; i < spec.chalets; i++) {
      add('chalet', `Chalet ${i + 1}`, 42, 0.15 + i * 0.62 + (i % 2) * 0.12, 8.5, 7.5, 4.8);
    }
    if (spec.chapelle) add('chapelle', 'Chapelle Saint-Bernard', 38, 5.9, 7, 10, 6.2);
    // Parking : grande surface plate a l'entree, cote gare (essais multiples).
    {
      const pAngle = Math.atan2(lift.bottom.z - plaza.z, lift.bottom.x - plaza.x);
      let p: Placed | null = null;
      for (const lim of [0.3, 0.45, 0.6]) {
        for (const da of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, Math.PI]) {
          p = placeOnRing(hf, plaza.x, plaza.z, plaza.y, pAngle + da, 42, lim);
          if (p) break;
        }
        if (p) break;
      }
      if (p) {
        buildings.push({
          type: 'parking',
          name: 'Parking de la station',
          x: p.x,
          y: p.y,
          z: p.z,
          rot: p.rot,
          w: 24,
          d: 15,
          h: 0.3,
          r: 0,
          base: p.y - 2,
          top: p.y + 2,
          collide: false,
        });
      }
    }

    // Point d'arrivee : sur la place, degage de tout batiment, face a la pente.
    const dn = hf.normalAt(plaza.x, plaza.z);
    const dl = Math.hypot(dn.x, dn.z) || 1;
    const yaw = Math.atan2(dn.x / dl, dn.z / dl);
    const solid = buildings.filter((b) => b.collide);
    let dest = { x: plaza.x, z: plaza.z };
    let bestClear = -1;
    for (const rad of [0, 9, 12, 15]) {
      const n = rad === 0 ? 1 : 16;
      for (let a = 0; a < n; a++) {
        const t = (a / n) * Math.PI * 2;
        const x = plaza.x + Math.cos(t) * rad;
        const z = plaza.z + Math.sin(t) * rad;
        const g = groundAt(hf, x, z);
        if (!g.ok) continue;
        let clear = 40;
        let blocked = false;
        for (const b of solid) {
          const d = Math.hypot(b.x - x, b.z - z) - b.r;
          if (d < 3.2) blocked = true;
          clear = Math.min(clear, d - g.slope * 12);
        }
        // Le sapin de Noel (decor) occupe le centre : on garde aussi 7 m de marge.
        const sap = buildings.find((b) => b.type === 'sapin');
        if (sap) clear = Math.min(clear, Math.hypot(sap.x - x, sap.z - z) - 7.5);
        if (blocked) continue;
        if (clear > bestClear) {
          bestClear = clear;
          dest = { x, z };
        }
      }
      if (bestClear > 0) break;
    }
    out.push({
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      tagline: spec.tagline,
      x: plaza.x,
      y: plaza.y,
      z: plaza.z,
      radius: 62,
      liftIds: lifts.filter((l) => Math.hypot(l.bottom.x - plaza.x, l.bottom.z - plaza.z) < 190).map((l) => l.id),
      buildings,
      dest: { x: dest.x, z: dest.z, yaw },
    });
  }
  return out;
}

/** Destination de carte pour une station. */
export function resortDest(r: ResortDef): MapDest {
  return {
    id: `station-${r.id}`,
    name: `${r.name}`,
    kind: 'station',
    group: 'Stations & villages',
    x: r.dest.x,
    z: r.dest.z,
    y: r.y,
    yaw: r.dest.yaw,
    discipline: 'ski',
    hint: `${r.kind === 'station' ? 'Station' : 'Village'} · ${r.buildings.filter((b) => b.collide).length} bâtiments · ${Math.round(r.y)} m`,
  };
}

/** Volumes de collision de tous les batiments de station. */
export function resortBuildingDefs(resorts: ResortDef[]): BuildingDef[] {
  const out: BuildingDef[] = [];
  for (const r of resorts) {
    for (const b of r.buildings) {
      if (!b.collide) continue;
      out.push({ name: b.name, x: b.x, y: b.y, z: b.z, rot: b.rot, w: b.w, d: b.d, h: b.h, r: b.r, base: b.base, top: b.top });
    }
  }
  return out;
}

/** Petit refuge de bord de piste : nom tire de la piste voisine. */
function refugeName(trail: TrailDef): string {
  const part = trail.name.split(' — ')[1] ?? trail.name;
  const words = part.split(' ');
  let w = words[words.length - 1] ?? 'Combe';
  if (/^(de|du|des|d|l|la|le|les)$/i.test(w) && words.length > 1) w = words[words.length - 2] + ' ' + w;
  return `Refuge — ${w.charAt(0).toUpperCase()}${w.slice(1)}`;
}

/** Nombre de refuges de bord de piste construits. */
export const TRAIL_REFUGE_COUNT = 9;

/**
 * Refuges en bord de piste : un chalet regulierement reparti parmi les pistes
 * eligibles (longues, damees / bleues / rouges). On essaie plusieurs points le
 * long de la trace et les deux cotes, et on retient le terrain le plus doux.
 */
export function buildTrailRefuges(hf: Heightfield, net: TrailsNetwork): TrailRefuge[] {
  const out: TrailRefuge[] = [];
  const used = new Set<string>();
  const W = 7.5;
  const D = 8.5;
  const eligible = net.trails.filter((t) => t.length > 330 && (t.type === 'groomed' || t.type === 'mogul' || t.difficulty === 'blue' || t.difficulty === 'red'));
  const step = Math.max(1, Math.floor(eligible.length / (TRAIL_REFUGE_COUNT * 2)));
  for (let i = 3; i < eligible.length && out.length < TRAIL_REFUGE_COUNT; i += step) {
    const t = eligible[i];
    let best: { x: number; y: number; z: number; rot: number; slope: number } | null = null;
    for (const frac of [0.45, 0.55, 0.35, 0.65, 0.25, 0.75]) {
      const k = clamp(Math.floor(t.points.length * frac), 1, t.points.length - 2);
      const p = t.points[k];
      const q = t.points[k + 1];
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const dl = Math.hypot(dx, dz) || 1;
      // Perpendiculaire a la trace, puis on essaie les deux cotes.
      const px = dz / dl;
      const pz = -dx / dl;
      for (const side of [1, -1]) {
        const off = t.width / 2 + 8.5;
        const x = p.x + px * side * off;
        const z = p.z + pz * side * off;
        const g = groundAt(hf, x, z);
        // Le soubassement en pierre descend profondement : un terrain pentu est tolere.
        if (!g.ok || g.slope > 0.85) continue;
        if (out.some((r) => Math.hypot(r.x - x, r.z - z) < 150)) continue;
        if (!best || g.slope < best.slope) best = { x, y: g.y, z, rot: Math.atan2(p.x - x, p.z - z), slope: g.slope };
      }
      if (best && best.slope < 0.32) break;
    }
    if (!best) continue;
    let name = refugeName(t);
    if (used.has(name)) name = `${name} (${out.length + 1})`;
    used.add(name);
    const r = Math.hypot(W, D) * 0.42;
    out.push({
      name,
      trailId: t.id,
      x: best.x,
      y: best.y,
      z: best.z,
      rot: best.rot,
      def: { name, x: best.x, y: best.y, z: best.z, rot: best.rot, w: W, d: D, h: 4.2, r, base: best.y - 6, top: best.y + 4.2 + 3.4 },
    });
  }
  return out;
}

/** Distance au centre d'une station (pour les PNJ et le HUD). */
export function resortAt(resorts: ResortDef[], x: number, z: number, margin = 0): ResortDef | null {
  let best: ResortDef | null = null;
  let bd = Infinity;
  for (const r of resorts) {
    const d = Math.hypot(r.x - x, r.z - z);
    if (d < r.radius + margin && d < bd) {
      bd = d;
      best = r;
    }
  }
  return best;
}

/** Borne une position autour de la place (utilitaire de placement). */
export function clampToResort(r: ResortDef, x: number, z: number): { x: number; z: number } {
  const dx = clamp(x - r.x, -r.radius, r.radius);
  const dz = clamp(z - r.z, -r.radius, r.radius);
  return { x: r.x + dx, z: r.z + dz };
}
