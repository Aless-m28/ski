import type { Heightfield, HeightSample } from './Heightfield';
import type { LiftDef } from './Lifts';
import type { TrailDef, TrailsNetwork } from './Trails';
import type { MapDest } from '../ui/Destinations';
import type { BuildingDef } from './WorldProps';

/**
 * Stations et villages de bord de piste : gare d'embarquement, office de
 * tourisme, hotels, chalets, restaurant, location, ecole de ski, caisses,
 * parking, sapin de Noel, chapelle. Donnees pures (sans Three.js) : le rendu
 * (ResortViews) et les collisions (resortBuildingDefs) lisent les memes objets.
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
  | 'chapelle'
  | 'terrasse';

export interface ResortBuilding {
  type: ResortBuildingType;
  name: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  w: number;
  d: number;
  h: number;
  /** Rayon de collision (cercle englobant). */
  r: number;
  base: number;
  top: number;
  collide: boolean;
}

export interface ResortDef {
  id: string;
  name: string;
  kind: 'station' | 'village';
  tagline: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  liftIds: string[];
  buildings: ResortBuilding[];
  /** Point d'arrivee sur la carte : sur la place, degage de tout batiment. */
  dest: { x: number; z: number; yaw: number };
}

interface SiteSpec {
  id: string;
  name: string;
  kind: 'station' | 'village';
  tagline: string;
  liftId: string;
  restaurant: string;
  hotels: string[];
  chalets: number;
  chapelle: boolean;
}

const SITES: SiteSpec[] = [
  {
    id: 'valmont',
    name: 'Valmont 1650',
    kind: 'station',
    tagline: 'Station de depart · esplanade, hotels et ecole de ski',
    liftId: 'tc-belvedere',
    restaurant: 'Restaurant Le Sommet',
    hotels: ['Hôtel de la Dent', 'Hôtel des Neiges'],
    chalets: 4,
    chapelle: false,
  },
  {
    id: 'belvedere',
    name: 'Belvédère',
    kind: 'village',
    tagline: 'Village de montagne · auberge, chapelle et chalets',
    liftId: 'tcb-pre-valmont',
    restaurant: 'Auberge du Belvédère',
    hotels: ['Grand Hôtel du Belvédère'],
    chalets: 7,
    chapelle: true,
  },
  {
    id: 'cretes',
    name: 'Les Crêtes',
    kind: 'station',
    tagline: 'Station du télésiège des Crêtes · abord des pistes',
    liftId: 'ts-cretes',
    restaurant: 'Restaurant des Crêtes',
    hotels: ['Hôtel des Crêtes'],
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
    const plaza = findPlaza(hf, lift.bottom.x, lift.bottom.z);
    const buildings: ResortBuilding[] = [];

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
      // Repli : on decale l'angle et on tolere une pente plus forte (soubassement profond).
      if (!p && !fixed) {
        for (const [lim, dy] of [[maxSlope + 0.22, 19], [0.8, 26]]) {
          for (const da of [0.3, -0.3, 0.6, -0.6, 1.0, -1.0, 1.6, -1.6]) {
            p = placeOnRing(hf, plaza.x, plaza.z, plaza.y, angle + da, ring, lim, dy);
            if (p) break;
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
  const words = trail.name.split('—');
  const label = (words[1] ?? trail.name).trim();
  return `Refuge — ${label}`;
}

export interface TrailRefuge {
  name: string;
  trailId: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  def: BuildingDef;
}

/**
 * Refuges de bord de piste : un chalet de pierre sur le cote de quelques
 * pistes, pose au point le plus plat a environ 7 m de la trace. Point de
 * reprise E.
 */
export function buildTrailRefuges(hf: Heightfield, trails: TrailsNetwork): TrailRefuge[] {
  const list = trails.all();
  const picks: TrailDef[] = [];
  const minLen = 380;
  const target = 9;
  for (let i = 0; i < list.length && picks.length < target; i += Math.max(1, Math.floor(list.length / target))) {
    const t = list[i];
    if (t.length < minLen || t.difficulty === 'yellow') continue;
    if (picks.some((p) => Math.hypot(p.start.x - t.start.x, p.start.z - t.start.z) < 260)) continue;
    picks.push(t);
  }
  const out: TrailRefuge[] = [];
  for (const t of picks) {
    // Cote alternatif pour repartir le long de la trace.
    const k = Math.floor(t.points.length * 0.55);
    let best: { x: number; z: number; y: number; rot: number; ok: boolean } | null = null;
    for (let off = 0; off < t.points.length; off += 3) {
      const idx = (k + off) % t.points.length;
      const p = t.points[idx];
      const nx = p.nx;
      const nz = p.nz;
      for (const side of [1, -1]) {
        for (const dist of [7, 10]) {
          const x = p.x + nx * side * dist;
          const z = p.z + nz * side * dist;
          const g = groundAt(hf, x, z);
          if (!g.ok || g.slope > 0.2) continue;
          if (trails.trailAt(x, z, 1)) continue;
          let blocked = false;
          for (const r of out) if (Math.hypot(r.x - x, r.z - z) < 120) blocked = true;
          if (blocked) continue;
          const score = -g.slope;
          if (!best || score > best.y) best = { x, z, y: g.y, rot: Math.atan2(-nx * side, -nz * side), ok: score > -9 };
        }
      }
      if (best) break;
    }
    if (!best) continue;
    const name = refugeName(t);
    const def: BuildingDef = {
      name,
      x: best.x,
      y: best.y,
      z: best.z,
      rot: best.rot,
      w: 7.5,
      d: 6,
      h: 4.2,
      r: 4.6,
      base: best.y - 2.2,
      top: best.y + 7.4,
    };
    out.push({ name, trailId: t.id, x: best.x, y: best.y, z: best.z, rot: best.rot, def });
  }
  return out;
}

/** Station la plus proche dans un rayon donne. */
export function resortAt(resorts: ResortDef[], x: number, z: number, maxDist = 80): ResortDef | null {
  let best: ResortDef | null = null;
  let bestD = maxDist;
  for (const r of resorts) {
    const d = Math.hypot(r.x - x, r.z - z);
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}
