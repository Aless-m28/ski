import type { DisciplineId, RigState } from '../disciplines/types';
import type { Heightfield, SpawnPoint } from '../world/Heightfield';
import { downhillAt, type WorldFeatures } from '../world/WorldFeatures';

export type ActivityKind = 'gates' | 'altitude' | 'distance' | 'speed' | 'tricks' | 'proximity' | 'landing' | 'summit';

export interface Gate {
  x: number;
  y: number;
  z: number;
  r: number;
  /** true = anneau aerien (wingsuit / parapente). */
  air: boolean;
}

export interface ActivityDef {
  id: string;
  discipline: DisciplineId;
  name: string;
  description: string;
  kind: ActivityKind;
  site: { x: number; z: number; yaw: number };
  gates: Gate[];
  /** Objectif selon le type (m, m/s, points, secondes, rayon de pose). */
  target: number;
  timeLimit: number;
  credits: number;
  unlockItem?: string;
  targetZone?: { id: string; x: number; z: number; r: number; name: string };
}

function groundGate(hf: Heightfield, x: number, z: number, r: number): Gate {
  return { x, y: hf.heightAt(x, z) + 2.2, z, r, air: false };
}

function lineGround(
  hf: Heightfield,
  x: number,
  z: number,
  yaw: number,
  offsets: Array<[number, number]>,
  r: number,
): Gate[] {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = -fz;
  const rz = fx;
  return offsets.map(([d, lat]) => groundGate(hf, x + fx * d + rx * lat, z + fz * d + rz * lat, r));
}

/**
 * Trace un itineraire qui descend (evite les montees et les parois trop raides) et
 * pose des portes le long du trace. Garantit des portes franchissables : les
 * portes d'un meme parcours suivent la pente au lieu d'une ligne droite qui
 * traverserait un creux ou remonterait une bosse.
 */
function descentGates(
  hf: Heightfield,
  sx: number,
  sz: number,
  yaw: number,
  offsets: Array<[number, number]>,
  r: number,
  maxSlopeDeg = 34,
): Gate[] {
  const STEP = 5;
  const cand = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9];
  let x = sx;
  let z = sz;
  let h = yaw;
  let walked = 0;
  let flatRun = 0;
  const gates: Gate[] = [];
  for (const [d, lat] of offsets) {
    while (walked < d) {
      if (flatRun >= 4) break;
      const h0 = hf.heightAt(x, z);
      let bestCost = Infinity;
      let bestA = h;
      let bestDrop = 0;
      for (const da of cand) {
        const a = h + da;
        const px = x + Math.sin(a) * STEP;
        const pz = z + Math.cos(a) * STEP;
        const drop = h0 - hf.heightAt(px, pz);
        const n = hf.normalAt(px, pz);
        const slope = (Math.acos(Math.max(-1, Math.min(1, n.y))) * 180) / Math.PI;
        // Montee penalisee fortement, paroi trop raide moderee, virage leger.
        const cost = -drop * 2 + Math.max(0, -drop) * 6 + Math.max(0, slope - maxSlopeDeg) * 0.05 + Math.abs(da) * 0.85;
        if (cost < bestCost) {
          bestCost = cost;
          bestA = a;
          bestDrop = drop;
        }
      }
      // Fond de vallee plat : on arrete le trace (un skieur ne repart pas du plat).
      flatRun = bestDrop < 0.03 ? flatRun + 1 : 0;
      h = bestA;
      x += Math.sin(h) * STEP;
      z += Math.cos(h) * STEP;
      walked += STEP;
    }
    if (flatRun >= 4) break;
    // Decalage lateral perpendiculaire au cap courant du trace.
    gates.push(groundGate(hf, x - Math.cos(h) * lat, z + Math.sin(h) * lat, r));
  }
  return gates;
}

/** Point de depart skiable situe au-dessus de (x, z) : pente moderee, sans paroi sur le trajet. */
function startAbove(hf: Heightfield, x: number, z: number, yaw: number, maxBack = 140): { x: number; z: number } {
  let fallback = { x: x - Math.sin(yaw) * 60, z: z - Math.cos(yaw) * 60 };
  let bestScore = Infinity;
  for (let t = 30; t <= maxBack; t += 10) {
    const sx = x - Math.sin(yaw) * t;
    const sz = z - Math.cos(yaw) * t;
    const n = hf.normalAt(sx, sz);
    const slope = (Math.acos(Math.max(-1, Math.min(1, n.y))) * 180) / Math.PI;
    let worst = 0;
    for (let k = 1; k <= 5; k++) {
      const nk = hf.normalAt(sx + ((x - sx) * k) / 6, sz + ((z - sz) * k) / 6);
      worst = Math.max(worst, (Math.acos(Math.max(-1, Math.min(1, nk.y))) * 180) / Math.PI);
    }
    if (slope < 10 || slope > 36 || worst > 46) continue;
    const score = Math.abs(t - 60) + Math.max(0, slope - 30) * 2;
    if (score < bestScore) {
      bestScore = score;
      fallback = { x: sx, z: sz };
    }
  }
  return fallback;
}

/**
 * Cherche dans un disque un point de depart skiable (pente 12-32°) dont la descente
 * donne un parcours complet de portes (trace qui descend, portes franchissables).
 * Renvoie le meilleur candidat le plus proche du centre.
 */
function findFreeRun(
  hf: Heightfield,
  cx: number,
  cz: number,
  radius: number,
  offsets: Array<[number, number]>,
  r: number,
): { x: number; z: number; yaw: number; gates: Gate[] } | null {
  let best: { x: number; z: number; yaw: number; gates: Gate[] } | null = null;
  let bestScore = Infinity;
  for (let dz = -radius; dz <= radius; dz += 16) {
    for (let dx = -radius; dx <= radius; dx += 16) {
      const dd = Math.hypot(dx, dz);
      if (dd > radius) continue;
      const x = cx + dx;
      const z = cz + dz;
      const n = hf.normalAt(x, z);
      const slope = (Math.acos(Math.max(-1, Math.min(1, n.y))) * 180) / Math.PI;
      if (slope < 12 || slope > 32) continue;
      const d = downhillAt(hf, x, z);
      if (d.slope < 0.15) continue;
      const gates = descentGates(hf, x, z, d.yaw, offsets, r, 34);
      if (gates.length < offsets.length) continue;
      const drop = hf.heightAt(x, z) - hf.heightAt(gates[gates.length - 1].x, gates[gates.length - 1].z);
      if (drop < 30) continue;
      let steep = false;
      for (const g of gates) {
        const gn = hf.normalAt(g.x, g.z);
        if ((Math.acos(Math.max(-1, Math.min(1, gn.y))) * 180) / Math.PI > 42) steep = true;
      }
      if (steep) continue;
      const score = dd + Math.abs(slope - 22) * 2;
      if (score < bestScore) {
        bestScore = score;
        best = { x, z, yaw: d.yaw, gates };
      }
    }
  }
  return best;
}

/** Construit les activites a partir des sites du monde (deterministe). */
export function buildActivities(hf: Heightfield, features: WorldFeatures, spawn: SpawnPoint): ActivityDef[] {
  const acts: ActivityDef[] = [];
  const head = spawn.yaw;
  const fwdX = Math.sin(head);
  const fwdZ = Math.cos(head);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  // Les drapeaux d'activite sont decales a 26 m du point de depart (gauche) :
  // le spawn et la camera restent entierement degages.
  const flagX = spawn.x - rightX * 26;
  const flagZ = spawn.z - rightZ * 26;

  // ------------------------------------------------------------------ SKI
  acts.push({
    id: 'ski-course',
    discipline: 'ski',
    name: 'Course du Valmont',
    description: 'Descente chronométrée : passez les 6 portes dans l’ordre.',
    kind: 'gates',
    site: { x: flagX, z: flagZ, yaw: head },
    gates: descentGates(hf, flagX, flagZ, head, [[22, 0], [44, 6], [66, -6], [88, 5], [110, -5], [132, 0]], 9),
    target: 0,
    timeLimit: 100,
    credits: 150,
  });
  {
    const sx = spawn.x - rightX * 70 + fwdX * 20;
    const sz = spawn.z - rightZ * 70 + fwdZ * 20;
    const d = downhillAt(hf, sx, sz);
    const yaw = d.slope > 0.08 ? d.yaw : head;
    acts.push({
      id: 'ski-slalom',
      discipline: 'ski',
      name: 'Slalom du Valmont',
      description: '8 portes serrées en alternance : carving précis obligatoire.',
      kind: 'gates',
      site: { x: sx, z: sz, yaw },
      gates: descentGates(hf, sx, sz, yaw, [[24, -5], [44, 5], [64, -5.5], [84, 5.5], [104, -5], [124, 5], [144, -5.5], [164, 5]], 5.5, 36),
      target: 0,
      timeLimit: 90,
      credits: 180,
    });
  }
  acts.push({
    id: 'ski-vitesse',
    discipline: 'ski',
    name: 'Défi de vitesse',
    description: 'Atteignez 100 km/h le plus vite possible (Maj pour la position aérodynamique).',
    kind: 'speed',
    site: { x: flagX, z: flagZ, yaw: head },
    gates: [],
    target: 100 / 3.6,
    timeLimit: 60,
    credits: 200,
    unlockItem: 'ski-carbone',
  });
  {
    const area = features.areas.find((a) => a.id === 'freeride-bois') ?? features.areas[0];
    const dFr = downhillAt(hf, area.x, area.z);
    const yawFr = dFr.slope > 0.08 ? dFr.yaw : head;
    // Depart cherche dans la zone : pente skiable (12-32°) et descente continue sur 112 m.
    const freeOffsets: Array<[number, number]> = [[24, 0], [46, 3], [68, -3], [90, 3], [112, 0]];
    const fr = findFreeRun(hf, area.x, area.z, area.r, freeOffsets, 12);
    const stFr = fr ? { x: fr.x, z: fr.z } : startAbove(hf, area.x, area.z, yawFr);
    const yawFr2 = fr ? fr.yaw : yawFr;
    const sx = stFr.x;
    const sz = stFr.z;
    acts.push({
      id: 'ski-freeride',
      discipline: 'ski',
      name: 'Freeride — Bois du Valmont',
      description: '5 portes en hors-piste, entre les sapins.',
      kind: 'gates',
      site: { x: sx, z: sz, yaw: yawFr2 },
      gates: fr ? fr.gates : descentGates(hf, sx, sz, yawFr2, freeOffsets, 12),
      target: 0,
      timeLimit: 120,
      credits: 160,
    });
  }

  // ------------------------------------------------------------ SNOWBOARD
  const kicker1 = features.ramps.find((r) => r.id === 'kicker-1');
  const kicker2 = features.ramps.find((r) => r.id === 'kicker-2');
  const rail1 = features.ramps.find((r) => r.id === 'rail-1');
  const rail2 = features.ramps.find((r) => r.id === 'rail-2');
  if (kicker1 && kicker2 && rail1 && rail2) {
    const yaw = kicker1.rot;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const sx = kicker1.x - fx * 34;
    const sz = kicker1.z - fz * 34;
    // Parcours du park : les portes suivent la descente a partir du tremplin 1.
    const dPark = downhillAt(hf, kicker1.x, kicker1.z);
    const yawPark = dPark.slope > 0.08 ? dPark.yaw : yaw;
    const stPark = startAbove(hf, kicker1.x, kicker1.z, yawPark);
    acts.push({
      id: 'sb-snowpark',
      discipline: 'snowboard',
      name: 'Snowpark du Valmont',
      description: 'Tremplins puis rails : passez les 3 portes du park.',
      kind: 'gates',
      site: { x: stPark.x, z: stPark.z, yaw: yawPark },
      gates: descentGates(hf, stPark.x, stPark.z, yawPark, [[24, 0], [46, 7], [68, -6]], 8, 34),
      target: 0,
      timeLimit: 80,
      credits: 200,
    });
    {
      // Les rails sont en bas du park, sur une pente raide : le depart se trouve au-dessus
      // des rails, dans l'axe de la pente (et non dans l'axe du park).
      const rx = (rail1.x + rail2.x) / 2;
      const rz = (rail1.z + rail2.z) / 2;
      const dRail = downhillAt(hf, rx, rz);
      const yawRail = dRail.slope > 0.1 ? dRail.yaw : yaw;
      const stRail = startAbove(hf, rx, rz, yawRail, 160);
      const exitGates = descentGates(hf, rx, rz, yawRail, [[30, 0], [54, 6]], 9);
      acts.push({
        id: 'sb-rails',
        discipline: 'snowboard',
        name: 'Rails du Valmont',
        description: 'Glissez sur les deux rails puis passez la porte de sortie.',
        kind: 'gates',
        site: { x: stRail.x, z: stRail.z, yaw: yawRail },
        gates: [
          groundGate(hf, rail1.x, rail1.z, 6),
          groundGate(hf, rail2.x, rail2.z, 6),
          ...exitGates.map((g) => ({ ...g, r: 9 })),
        ],
        target: 0,
        timeLimit: 70,
        credits: 200,
      });
    }
    acts.push({
      id: 'sb-tricks',
      discipline: 'snowboard',
      name: 'Compétition de tricks',
      description: 'Marquez 120 points de tricks (rotations et grabs en l’air) avant la fin du temps.',
      kind: 'tricks',
      site: { x: sx, z: sz, yaw },
      gates: [],
      target: 120,
      timeLimit: 100,
      credits: 250,
      unlockItem: 'sb-pro',
    });
  }
  const hp = features.ramps.find((r) => r.id === 'halfpipe-1');
  if (hp) {
    const f = { x: Math.sin(hp.rot), z: Math.cos(hp.rot) };
    // Le halfpipe monte dans le sens +f : la descente se fait du haut (+f) vers le bas (-f).
    acts.push({
      id: 'sb-halfpipe',
      discipline: 'snowboard',
      name: 'Halfpipe du Valmont',
      description: '5 portes le long du halfpipe : enchaînez les murs.',
      kind: 'gates',
      site: { x: hp.x + f.x * (hp.length / 2 + 14), z: hp.z + f.z * (hp.length / 2 + 14), yaw: hp.rot + Math.PI },
      gates: [24, 16, 6, -4, -14].map((a) => groundGate(hf, hp.x + f.x * a, hp.z + f.z * a, 8)),
      target: 0,
      timeLimit: 90,
      credits: 220,
    });
  }
  {
    const area = features.areas.find((a) => a.id === 'freeride-couloir') ?? features.areas[0];
    const yaw = downhillAt(hf, area.x, area.z).yaw;
    const stSb = startAbove(hf, area.x, area.z, yaw);
    const sx = stSb.x;
    const sz = stSb.z;
    acts.push({
      id: 'sb-freeride',
      discipline: 'snowboard',
      name: 'Freeride snowboard — Couloir',
      description: '5 portes en poudreuse dans le couloir.',
      kind: 'gates',
      site: { x: sx, z: sz, yaw },
      gates: descentGates(hf, sx, sz, yaw, [[35, 0], [80, 9], [125, -9], [170, 7], [215, 0]], 10, 38),
      target: 0,
      timeLimit: 120,
      credits: 170,
    });
  }

  // -------------------------------------------------------------- WINGSUIT
  const ws = features.launchSites.find((s) => s.discipline === 'wingsuit');
  if (ws) {
    const fx = Math.sin(ws.yaw);
    const fz = Math.cos(ws.yaw);
    const rx = -fz;
    const rz = fx;
    const baseX = ws.x + fx * 14;
    const baseZ = ws.z + fz * 14;
    // Profil de vol mesure du wingsuit : forte chute au largage (~115 m sur 150 m),
    // puis finesse ~2.7. Les anneaux suivent cette trajectoire.
    const dropAt = (d: number): number => (d < 150 ? 115 * Math.sqrt(Math.max(0, d) / 150) : 115 + (d - 150) / 2.7);
    const makeRings = (lats: number[], spacing: number, r: number): Gate[] => {
      const gates: Gate[] = [];
      for (let i = 0; i < lats.length; i++) {
        const d = 95 + i * spacing;
        const lat = lats[i];
        const x = baseX + fx * d + rx * lat;
        const z = baseZ + fz * d + rz * lat;
        const ground = hf.heightAt(x, z);
        const y = Math.max(ground + 16, ws.y - dropAt(d));
        gates.push({ x, y, z, r, air: true });
      }
      return gates;
    };
    acts.push({
      id: 'ws-course',
      discipline: 'wingsuit',
      name: 'Course aérienne du Belvédère',
      description: 'Décollez de la passerelle (W pour courir) et passez les 6 anneaux.',
      kind: 'gates',
      site: { x: ws.x, z: ws.z, yaw: ws.yaw },
      gates: makeRings([0, -18, 16, -14, 20, 0], 72, 15),
      target: 0,
      timeLimit: 120,
      credits: 250,
    });
    acts.push({
      id: 'ws-anneaux',
      discipline: 'wingsuit',
      name: 'Passage dans les anneaux',
      description: '6 anneaux plus petits, bien alignés : précision de trajectoire.',
      kind: 'gates',
      site: { x: ws.x, z: ws.z, yaw: ws.yaw },
      gates: makeRings([0, 10, -10, 12, -8, 0], 66, 11),
      target: 0,
      timeLimit: 120,
      credits: 260,
    });
    acts.push({
      id: 'ws-falaises',
      discipline: 'wingsuit',
      name: 'Parcours entre les falaises',
      description: '6 anneaux en zigzag le long des barres rocheuses.',
      kind: 'gates',
      site: { x: ws.x, z: ws.z, yaw: ws.yaw },
      gates: makeRings([0, -55, 55, -45, 40, 0], 76, 16),
      target: 0,
      timeLimit: 130,
      credits: 300,
      unlockItem: 'wingsuit-or',
    });
    acts.push({
      id: 'ws-proximite',
      discipline: 'wingsuit',
      name: 'Défi de proximité du relief',
      description: 'Restez à moins de 15 m du sol en vol pendant 8 secondes cumulées.',
      kind: 'proximity',
      site: { x: ws.x, z: ws.z, yaw: ws.yaw },
      gates: [],
      target: 8,
      timeLimit: 90,
      credits: 220,
    });
    const lz = features.landingZones.find((l) => l.id === 'lz-valmont') ?? features.landingZones[0];
    if (lz) {
      acts.push({
        id: 'ws-precision',
        discipline: 'wingsuit',
        name: 'Vol de précision',
        description: `Décollez et posez-vous au centre de la zone « ${lz.name} ».`,
        kind: 'landing',
        site: { x: ws.x, z: ws.z, yaw: ws.yaw },
        gates: [],
        target: Math.min(14, lz.r),
        timeLimit: 120,
        credits: 240,
        targetZone: { id: lz.id, x: lz.x, z: lz.z, r: Math.min(14, lz.r), name: lz.name },
      });
    }
  }

  // ------------------------------------------------------------- PARAPENTE
  const pg = features.launchSites.find((s) => s.discipline === 'paraglider');
  if (pg) {
    const siteYaw = pg.yaw;
    const siteX = pg.x;
    const siteZ = pg.z;
    const fgx = Math.sin(siteYaw);
    const fgz = Math.cos(siteYaw);
    acts.push({
      id: 'pg-distance',
      discipline: 'paraglider',
      name: 'Vol longue distance',
      description: 'Parcourez 1 500 m en vol depuis le décollage : le thermal du Valmont permet de reprendre de l’altitude avant de partir dans la vallée.',
      kind: 'distance',
      site: { x: siteX, z: siteZ, yaw: siteYaw },
      gates: [],
      target: 1500,
      timeLimit: 420,
      credits: 240,
    });
    // Les anneaux suivent le vrai chemin de vol : descente vers le thermal du Valmont,
    // montee dans la colonne, puis sortie plein cap dans la vallee (cap 5,24 rad).
    const rings: Gate[] = [];
    const therm = features.airCurrents.find((c) => c.strength > 0);
    if (therm) {
      const dT = Math.hypot(therm.x - pg.x, therm.z - pg.z);
      for (const f of [0.3, 0.6, 0.9]) {
        const x = pg.x + fgx * dT * f;
        const z = pg.z + fgz * dT * f;
        rings.push({ x, y: Math.max(hf.heightAt(x, z) + 18, pg.y - (dT * f) / 7 - 6), z, r: 19, air: true });
      }
      const outYaw = 5.24;
      for (const [s, alt] of [[180, 2540], [360, 2510], [560, 2480]] as Array<[number, number]>) {
        const x = therm.x + Math.sin(outYaw) * s;
        const z = therm.z + Math.cos(outYaw) * s;
        rings.push({ x, y: Math.max(hf.heightAt(x, z) + 22, alt), z, r: 19, air: true });
      }
    } else {
      for (let i = 1; i <= 5; i++) {
        const d = 120 + i * 95;
        const x = siteX + fgx * d;
        const z = siteZ + fgz * d;
        rings.push({ x, y: hf.heightAt(x, z) + 24 + i * 2, z, r: 19, air: true });
      }
    }
    acts.push({
      id: 'pg-course',
      discipline: 'paraglider',
      name: 'Course aérienne en parapente',
      description: '5 anneaux le long de la vallée : passez-les dans l’ordre.',
      kind: 'gates',
      site: { x: siteX, z: siteZ, yaw: siteYaw },
      gates: rings,
      target: 0,
      timeLimit: 300,
      credits: 240,
    });
    acts.push({
      id: 'pg-altitude',
      discipline: 'paraglider',
      name: 'Défi d’altitude',
      description: 'Gagnez 220 m d’altitude en exploitant le thermal du Valmont (spiralez dedans).',
      kind: 'altitude',
      site: { x: siteX, z: siteZ, yaw: siteYaw },
      gates: [],
      target: 220,
      timeLimit: 300,
      credits: 260,
      unlockItem: 'voile-legende',
    });
    const lz = features.landingZones.find((l) => l.id === 'lz-clairiere') ?? features.landingZones[0];
    if (lz) {
      acts.push({
        id: 'pg-precision',
        discipline: 'paraglider',
        name: 'Atterrissage de précision',
        description: `Décollez et posez-vous dans la zone « ${lz.name} ».`,
        kind: 'landing',
        site: { x: siteX, z: siteZ, yaw: siteYaw },
        gates: [],
        target: Math.min(14, lz.r),
        timeLimit: 300,
        credits: 260,
        targetZone: { id: lz.id, x: lz.x, z: lz.z, r: Math.min(14, lz.r), name: lz.name },
      });
    }
  }

  // ------------------------------------------------------------------ LUGE
  const sledTrack = features.tracks.find((t) => t.discipline === 'sled');
  if (sledTrack && sledTrack.points.length >= 4) {
    const p0 = sledTrack.points[0];
    const p1 = sledTrack.points[1];
    acts.push({
      id: 'luge-descente',
      discipline: 'sled',
      name: 'Descente en luge',
      description: 'Suivez la piste balisée et passez toutes les portes.',
      kind: 'gates',
      site: { x: p0.x, z: p0.z, yaw: Math.atan2(p1.x - p0.x, p1.z - p0.z) },
      // Portes le long d'un trace qui descend (la piste balisee peut traverser un creux).
      gates: descentGates(
        hf,
        p0.x,
        p0.z,
        Math.atan2(p1.x - p0.x, p1.z - p0.z),
        Array.from({ length: 15 }, (_, i) => [34 * (i + 1), 0] as [number, number]),
        9,
        40,
      ),
      target: 0,
      timeLimit: 120,
      credits: 160,
      unlockItem: 'luge-fusee',
    });
  }

  // ------------------------------------------------------------ SNOWMOBILE
  const moto = features.tracks.find((t) => t.discipline === 'snowmobile');
  if (moto && moto.points.length >= 4) {
    const pts = moto.points;
    const p0 = pts[0];
    const p1 = pts[1];
    acts.push({
      id: 'sm-circuit',
      discipline: 'snowmobile',
      name: 'Circuit snowmobile',
      description: 'Un tour complet du circuit balisé, portes dans l’ordre.',
      kind: 'gates',
      site: { x: p0.x, z: p0.z, yaw: Math.atan2(p1.x - p0.x, p1.z - p0.z) },
      gates: [...pts.slice(1), pts[0]].map((p) => groundGate(hf, p.x, p.z, 13)),
      target: 0,
      timeLimit: 120,
      credits: 200,
      unlockItem: 'moto-titan',
    });
  }

  // ------------------------------------------------------- LOT 8 : VTT (3)
  const clampD = (v: number): number => Math.max(-23400, Math.min(23400, v));
  const vttArea = features.areas.find((a) => a.id === 'vtt-descente') ?? features.areas.find((a) => a.kind === 'vtt-piste');
  if (vttArea) {
    const yaw = downhillAt(hf, vttArea.x, vttArea.z).yaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Depart juste au-dessus du centre de la zone (la pente y reste carrossable).
    const vttSiteX = clampD(vttArea.x - fx * 12);
    const vttSiteZ = clampD(vttArea.z - fz * 12);
    acts.push({
      id: 'vtt-descente',
      discipline: 'vtt',
      name: 'Descente VTT chronométrée',
      description: 'Descente VTT : passez les 5 portes du sentier le plus vite possible.',
      kind: 'gates',
      site: { x: vttSiteX, z: vttSiteZ, yaw },
      gates: lineGround(hf, clampD(vttArea.x), clampD(vttArea.z), yaw, [[30, 0], [68, 6], [106, -6], [144, 5], [180, 0]], 11),
      target: 0,
      timeLimit: 100,
      credits: 180,
    });
    acts.push({
      id: 'vtt-saut',
      discipline: 'vtt',
      name: 'Saut VTT — session freestyle',
      description: 'Marquez 80 points de tricks VTT (sauts, temps de vol, rotations) avant la fin du temps.',
      kind: 'tricks',
      site: { x: vttSiteX, z: vttSiteZ, yaw },
      gates: [],
      target: 80,
      timeLimit: 100,
      credits: 240,
      unlockItem: 'vtt-carbone',
    });
  }
  const vttForet = features.areas.find((a) => a.id === 'vtt-foret') ?? features.areas.find((a) => a.kind === 'vtt-foret');
  if (vttForet) {
    const d = downhillAt(hf, vttForet.x, vttForet.z);
    const yaw = d.slope > 0.05 ? d.yaw : head;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const sx = clampD(vttForet.x - fx * 15);
    const sz = clampD(vttForet.z - fz * 15);
    acts.push({
      id: 'vtt-foret',
      discipline: 'vtt',
      name: 'Sentier VTT de la forêt',
      description: '5 portes en sous-bois : slalomez entre les sapins.',
      kind: 'gates',
      site: { x: sx, z: sz, yaw },
      gates: lineGround(hf, sx, sz, yaw, [[30, 0], [65, 7], [100, -7], [135, 6], [170, 0]], 10),
      target: 0,
      timeLimit: 110,
      credits: 190,
    });
  }

  // ------------------------------------------------------ LOT 8 : speed riding (3)
  const srArea = features.areas.find((a) => a.kind === 'speedriding');
  if (srArea) {
    const slopes = features.areas.filter((a) => a.kind === 'speedriding');
    const a0 = slopes[0];
    const a1 = slopes[1] ?? slopes[0];
    const yaw0 = downhillAt(hf, a0.x, a0.z).yaw;
    const f0x = Math.sin(yaw0);
    const f0z = Math.cos(yaw0);
    const site0 = { x: clampD(a0.x + f0x * 20), z: clampD(a0.z + f0z * 20), yaw: yaw0 };
    acts.push({
      id: 'sr-run',
      discipline: 'speedriding',
      name: 'Run de speed riding',
      description: 'Enchaînez sol et prises d’air (Espace) : passez les 4 portes de la pente.',
      kind: 'gates',
      site: site0,
      gates: lineGround(hf, site0.x, site0.z, yaw0, [[35, 0], [75, 6], [115, -6], [155, 0]], 12),
      target: 0,
      timeLimit: 110,
      credits: 220,
      unlockItem: 'sr-fusee',
    });
    acts.push({
      id: 'sr-air',
      discipline: 'speedriding',
      name: 'Vol rasant en speed riding',
      description: 'Parcourez 350 m le long de la pente en alternant prises d’air et glisse.',
      kind: 'distance',
      site: site0,
      gates: [],
      target: 350,
      timeLimit: 100,
      credits: 240,
    });
    const yaw1 = downhillAt(hf, a1.x, a1.z).yaw;
    const tx = clampD(a1.x + Math.sin(yaw1) * 150);
    const tz = clampD(a1.z + Math.cos(yaw1) * 150);
    acts.push({
      id: 'sr-atterrissage',
      discipline: 'speedriding',
      name: 'Précision d’atterrissage — speed riding',
      description: 'Décollez de la pente et posez-vous dans la zone balisée (pente suffisante exigée).',
      kind: 'landing',
      site: { x: clampD(a1.x + Math.sin(yaw1) * 15), z: clampD(a1.z + Math.cos(yaw1) * 15), yaw: yaw1 },
      gates: [],
      target: 20,
      timeLimit: 100,
      credits: 250,
      targetZone: { id: 'sr-pose', x: tx, z: tz, r: 20, name: 'Aire de pose de speed riding' },
    });
  }

  // --------------------------------------------------------- LOT 8 : patinage (2)
  const iceArea = features.areas.find((a) => a.kind === 'skating');
  if (iceArea) {
    acts.push({
      id: 'pat-pirouettes',
      discipline: 'skating',
      name: 'Pirouettes sur la glace',
      description: 'Marquez 120 points de figures : pirouettes sur place (à basse vitesse) et rotations en l’air (Espace).',
      kind: 'tricks',
      site: { x: clampD(iceArea.x), z: clampD(iceArea.z), yaw: head },
      gates: [],
      target: 120,
      timeLimit: 90,
      credits: 240,
      unlockItem: 'pat-or',
    });
    const iceTrack = features.tracks.find((t) => t.discipline === 'skating');
    if (iceTrack && iceTrack.points.length >= 4) {
      const pts = iceTrack.points;
      // La boucle de course reste sur la glace plate du lac : on la resserre vers le
      // centre jusqu'a ce que tous les points soient sur le lac et sans pente.
      const cxL = pts.reduce((a, p) => a + p.x, 0) / pts.length;
      const czL = pts.reduce((a, p) => a + p.z, 0) / pts.length;
      const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
      let loopPts: Array<{ x: number; z: number }> = pts.slice();
      for (const fTry of [1, 0.85, 0.7, 0.58, 0.48, 0.4]) {
        // (boucle la plus grande qui reste entierement sur la glace du lac)
        const cand = pts.map((p) => ({ x: clampD(cxL + (p.x - cxL) * fTry), z: clampD(czL + (p.z - czL) * fTry) }));
        let ok = true;
        for (let i = 0; i < cand.length && ok; i++) {
          const a = cand[i];
          const b = cand[(i + 1) % cand.length];
          for (let k = 0; k < 5; k++) {
            const qx = a.x + ((b.x - a.x) * k) / 5;
            const qz = a.z + ((b.z - a.z) * k) / 5;
            hf.coreAt(qx, qz, sc);
            const n = hf.normalAt(qx, qz);
            if (!sc.lake || n.y < 0.93) {
              ok = false;
              break;
            }
          }
        }
        loopPts = cand;
        if (ok) break;
      }
      const p0 = loopPts[0];
      const p1 = loopPts[1];
      acts.push({
        id: 'pat-course',
        discipline: 'skating',
        name: 'Course de patinage',
        description: 'Un tour complet de la piste de glace : portes dans l’ordre.',
        kind: 'gates',
        site: { x: p0.x, z: p0.z, yaw: Math.atan2(p1.x - p0.x, p1.z - p0.z) },
        gates: [...loopPts.filter((_, i) => i % 2 === 0).slice(1), loopPts[0]].map((p) => groundGate(hf, p.x, p.z, 12)),
        target: 0,
        timeLimit: 120,
        credits: 210,
      });
    }
  }

  // -------------------------------------------------------- LOT 8 : alpinisme (2)
  const alpArea = features.areas.find((a) => a.kind === 'alpinism');
  const summitZone = features.landingZones.find((l) => l.summit);
  if (alpArea) {
    const sx = summitZone ? summitZone.x : alpArea.x;
    const sz = summitZone ? summitZone.z : alpArea.z;
    const d = downhillAt(hf, sx, sz);
    const outYaw = d.slope > 0.05 ? d.yaw : head;
    const runDist = 250;
    const bx = clampD(sx + Math.sin(outYaw) * runDist);
    const bz = clampD(sz + Math.cos(outYaw) * runDist);
    const upYaw = Math.atan2(sx - bx, sz - bz);
    const r = summitZone ? summitZone.r : 20;
    const summitName = summitZone ? summitZone.name : 'Sommet';
    acts.push({
      id: 'alp-sommet',
      discipline: 'alpinism',
      name: 'Ascension du sommet',
      description: `Partez du pied de l’itinéraire, grimpez la paroi (piolets) et validez le sommet « ${summitName} » .`,
      kind: 'summit',
      site: { x: bx, z: bz, yaw: upYaw },
      gates: [],
      target: r,
      timeLimit: 480,
      credits: 320,
      unlockItem: 'alp-legende',
      targetZone: { id: summitZone?.id ?? 'alp-sommet', x: sx, z: sz, r, name: summitName },
    });
    const gates: Gate[] = [];
    for (const f of [0.2, 0.4, 0.6, 0.8]) {
      const gx = bx + (sx - bx) * f;
      const gz = bz + (sz - bz) * f;
      gates.push(groundGate(hf, gx, gz, 14));
    }
    acts.push({
      id: 'alp-voie',
      discipline: 'alpinism',
      name: 'Itinéraire chronométré',
      description: 'Gravissez les 4 paliers de l’itinéraire jusqu’au sommet, le plus vite possible.',
      kind: 'gates',
      site: { x: bx, z: bz, yaw: upYaw },
      gates,
      target: 0,
      timeLimit: 420,
      credits: 280,
    });
  }

  return acts;
}

// ------------------------------------------------------------------ runner

export interface ActivityEvent {
  type: 'gate' | 'done' | 'failed';
  time?: number;
  reason?: string;
  index?: number;
}

export interface ActivityRun {
  def: ActivityDef;
  status: 'running' | 'done' | 'failed';
  gateIndex: number;
  time: number;
  startX: number;
  startY: number;
  startZ: number;
  startTrick: number;
  maxAlt: number;
  lowTime: number;
  reason: string;
  finalTime: number;
}

/** Suivi d'une activite en cours : portes, objectifs, chrono, echec. */
export class ActivityRunner {
  run: ActivityRun | null = null;

  start(def: ActivityDef, view: RigState, trickScore: number): void {
    this.run = {
      def,
      status: 'running',
      gateIndex: 0,
      time: 0,
      startX: view.pos.x,
      startY: view.pos.y,
      startZ: view.pos.z,
      startTrick: trickScore,
      maxAlt: view.pos.y,
      lowTime: 0,
      reason: '',
      finalTime: 0,
    };
  }

  stop(): void {
    this.run = null;
  }

  private finish(run: ActivityRun, status: 'done' | 'failed', reason = ''): ActivityEvent {
    run.status = status;
    run.reason = reason;
    run.finalTime = run.time;
    return status === 'done' ? { type: 'done', time: run.time } : { type: 'failed', reason };
  }

  /**
   * Avance le suivi. `trickScore` = score cumule du controleur, `landed` = position
   * de posé si un atterrissage vient d'avoir lieu pendant ce pas.
   */
  update(dt: number, view: RigState, trickScore: number, landed: { x: number; z: number } | null): ActivityEvent[] {
    const run = this.run;
    if (!run || run.status !== 'running') return [];
    const def = run.def;
    const ev: ActivityEvent[] = [];
    run.time += dt;
    run.maxAlt = Math.max(run.maxAlt, view.pos.y);

    const air = def.discipline === 'wingsuit' || def.discipline === 'paraglider';
    if (air && view.mode === 'crashed') {
      ev.push(this.finish(run, 'failed', view.crashReason || 'chute'));
      return ev;
    }
    if (run.time > def.timeLimit) {
      ev.push(this.finish(run, 'failed', 'Temps écoulé'));
      return ev;
    }

    switch (def.kind) {
      case 'gates': {
        while (run.gateIndex < def.gates.length) {
          const g = def.gates[run.gateIndex];
          const dx = view.pos.x - g.x;
          const dz = view.pos.z - g.z;
          const d2 = dx * dx + dz * dz;
          const dy = view.pos.y + (air ? 0 : 1.0) - g.y;
          const hit = d2 <= g.r * g.r && Math.abs(dy) <= (air ? g.r * 0.95 : g.r + 2.5);
          if (!hit) break;
          run.gateIndex++;
          ev.push({ type: 'gate', index: run.gateIndex });
        }
        if (run.gateIndex >= def.gates.length) ev.push(this.finish(run, 'done'));
        break;
      }
      case 'altitude':
        if (run.maxAlt - run.startY >= def.target) ev.push(this.finish(run, 'done'));
        break;
      case 'distance': {
        const d = Math.hypot(view.pos.x - run.startX, view.pos.z - run.startZ);
        if (d >= def.target) ev.push(this.finish(run, 'done'));
        break;
      }
      case 'speed':
        if (view.speed >= def.target) ev.push(this.finish(run, 'done'));
        break;
      case 'tricks':
        if (trickScore - run.startTrick >= def.target) ev.push(this.finish(run, 'done'));
        break;
      case 'proximity':
        if (view.mode === 'flying' && view.agl < 15) run.lowTime += dt;
        if (run.lowTime >= def.target) ev.push(this.finish(run, 'done'));
        break;
      case 'summit': {
        if (def.targetZone && view.mode === 'ground') {
          const d = Math.hypot(view.pos.x - def.targetZone.x, view.pos.z - def.targetZone.z);
          if (d <= def.targetZone.r) ev.push(this.finish(run, 'done'));
        }
        break;
      }
      case 'landing': {
        if (landed && def.targetZone) {
          const d = Math.hypot(landed.x - def.targetZone.x, landed.z - def.targetZone.z);
          if (d <= def.targetZone.r && view.mode === 'ground') ev.push(this.finish(run, 'done'));
          else ev.push(this.finish(run, 'failed', 'Posé hors de la zone cible'));
        } else if (air && view.mode === 'ground' && run.time > 1.5) {
          ev.push(this.finish(run, 'failed', 'Posé hors de la zone cible'));
        }
        break;
      }
    }
    return ev;
  }

  progressText(view: RigState, trickScore: number): string {
    const run = this.run;
    if (!run) return '';
    const def = run.def;
    switch (def.kind) {
      case 'gates':
        return `Porte ${run.gateIndex}/${def.gates.length}`;
      case 'altitude':
        return `+${Math.max(0, Math.round(run.maxAlt - run.startY))} m / ${def.target} m`;
      case 'distance':
        return `${Math.round(Math.hypot(view.pos.x - run.startX, view.pos.z - run.startZ))} m / ${def.target} m`;
      case 'speed':
        return `${Math.round(view.speed * 3.6)} km/h / ${Math.round(def.target * 3.6)} km/h`;
      case 'tricks':
        return `${Math.round(Math.max(0, trickScore - run.startTrick))} pts / ${def.target} pts`;
      case 'proximity':
        return `${run.lowTime.toFixed(1)} s / ${def.target} s`;
      case 'landing':
        return def.targetZone ? `Zone cible : ${def.targetZone.name} (r ${def.targetZone.r} m)` : 'Zone cible';
      case 'summit':
        return def.targetZone
          ? `Sommet : ${def.targetZone.name} · ${Math.round(Math.hypot(view.pos.x - def.targetZone.x, view.pos.z - def.targetZone.z))} m`
          : 'Sommet';
    }
  }
}
