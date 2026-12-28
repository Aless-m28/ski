import type { Vec3 } from '../physics/Terrain';
import type { Heightfield, SpawnPoint } from './Heightfield';
import { MASSIFS, WORLD } from './WorldConfig';
import { clamp, mulberry32 } from './Random';
import type { RampModule } from './RampField';

export interface LaunchSite {
  id: string;
  discipline: 'wingsuit' | 'paraglider';
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  r: number;
}

export interface LandingZone {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  r: number;
  /** Zone d'altitude sans acces au sol (accessible seulement en vol). */
  summit: boolean;
  /** Equipement debloque en s'y posant. */
  unlockItem?: string;
}

export interface AirCurrent {
  id: string;
  name: string;
  x: number;
  z: number;
  y0: number;
  y1: number;
  r: number;
  /** Vitesse verticale de l'air au coeur (m/s, positive = ascendant : thermique ; negative : subsidence). */
  strength: number;
}

export interface WorldArea {
  id: string;
  kind: 'snowpark' | 'halfpipe' | 'rails' | 'freeride' | 'sled-track' | 'snowmobile-circuit' | 'vtt-piste' | 'vtt-foret' | 'speedriding' | 'skating' | 'climbing' | 'alpinism';
  name: string;
  x: number;
  z: number;
  r: number;
}

export interface TrackPoint {
  x: number;
  z: number;
}

export interface Track {
  id: string;
  discipline: 'sled' | 'snowmobile' | 'skating';
  name: string;
  points: TrackPoint[];
  closed: boolean;
}

export interface Poi {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  note: string;
}

export interface WorldFeatures {
  launchSites: LaunchSite[];
  landingZones: LandingZone[];
  airCurrents: AirCurrent[];
  areas: WorldArea[];
  tracks: Track[];
  ramps: RampModule[];
  pois: Poi[];
  launchAt(x: number, z: number, discipline: 'wingsuit' | 'paraglider'): LaunchSite | null;
  landingAt(x: number, z: number): LandingZone | null;
  currentAt(x: number, y: number, z: number, out: Vec3): boolean;
  areaAt(x: number, z: number, kind?: WorldArea['kind']): WorldArea | null;
}

export interface DownhillInfo {
  /** Cap de la descente (yaw dont l'avant pointe vers le bas de la pente). */
  yaw: number;
  slope: number;
}

/** Direction de la plus forte pente descendante en (x, z). */
export function downhillAt(hf: Heightfield, x: number, z: number): DownhillInfo {
  const n = hf.normalAt(x, z);
  const slope = Math.acos(clamp(n.y, -1, 1));
  const len = Math.hypot(n.x, n.z);
  if (len < 1e-5) return { yaw: 0, slope };
  return { yaw: Math.atan2(n.x / len, n.z / len), slope };
}

const MAXP = WORLD.half - 700;
const inDomain = (x: number, z: number): boolean => Math.abs(x) < MAXP && Math.abs(z) < MAXP;

interface FlatSpot {
  x: number;
  z: number;
  y: number;
  ny: number;
  dist: number;
}

/** Cherche un emplacement relativement plat autour de (cx, cz). */
function findFlat(
  hf: Heightfield,
  cx: number,
  cz: number,
  rMin: number,
  rMax: number,
  maxSlopeTan: number,
  minH: number,
  maxH: number,
  rings = 14,
  angles = 24,
): FlatSpot | null {
  const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
  let best: FlatSpot | null = null;
  let bestScore = Infinity;
  for (let ri = 0; ri <= rings; ri++) {
    const r = rMin + ((rMax - rMin) * ri) / rings;
    for (let ai = 0; ai < angles; ai++) {
      const a = (ai / angles) * Math.PI * 2 + ri * 0.37;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!inDomain(x, z)) continue;
      hf.coreAt(x, z, sc);
      if (sc.lake) continue;
      const h = sc.h;
      if (h < minH || h > maxH) continue;
      const n = hf.normalAt(x, z);
      const tanS = Math.sqrt(Math.max(0, 1 - n.y * n.y)) / Math.max(0.05, n.y);
      if (tanS > maxSlopeTan) continue;
      const score = tanS * 100 + r * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = { x, z, y: h, ny: n.y, dist: r };
      }
    }
  }
  return best;
}

/**
 * Cherche un emplacement carrossable (pente comprise entre minDeg et maxDeg, avec un
 * denivele suffisant en aval) autour de (cx, cz). Sert aux zones VTT : une zone posee
 * sur une paroi (> 49 degres) ferait chuter le joueur des la teleportation.
 */
function findRideable(
  hf: Heightfield,
  cx: number,
  cz: number,
  rMin: number,
  rMax: number,
  minDeg: number,
  maxDeg: number,
  preferDeg: number,
  avoid: Array<{ x: number; z: number }> = [],
  minDist = 0,
  corridorM = 200,
  corridorMaxDeg = 32,
): { x: number; z: number; h: number; tan: number } | null {
  const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
  const sc2 = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
  const minTan = Math.tan((minDeg * Math.PI) / 180);
  const maxTan = Math.tan((maxDeg * Math.PI) / 180);
  const prefTan = Math.tan((preferDeg * Math.PI) / 180);
  const corridorMax = (corridorMaxDeg * Math.PI) / 180;
  let best: { x: number; z: number; h: number; tan: number } | null = null;
  let bestScore = Infinity;
  for (let ri = 0; ri <= 16; ri++) {
    const r = rMin + ((rMax - rMin) * ri) / 16;
    for (let ai = 0; ai < 28; ai++) {
      const a = (ai / 28) * Math.PI * 2 + ri * 0.41;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!inDomain(x, z)) continue;
      hf.coreAt(x, z, sc);
      if (sc.lake) continue;
      const n = hf.normalAt(x, z);
      const tanS = Math.sqrt(Math.max(0, 1 - n.y * n.y)) / Math.max(0.05, n.y);
      if (tanS < minTan || tanS > maxTan) continue;
      if (avoid.some((p) => Math.hypot(p.x - x, p.z - z) < minDist)) continue;
      const d = downhillAt(hf, x, z);
      const fx = Math.sin(d.yaw);
      const fz = Math.cos(d.yaw);
      // Corridor de descente : toute la ligne de pente doit rester carrossable.
      let ok = true;
      for (let dist = 15; dist <= corridorM && ok; dist += 15) {
        const px = x + fx * dist;
        const pz = z + fz * dist;
        if (!inDomain(px, pz)) {
          ok = false;
          break;
        }
        hf.coreAt(px, pz, sc2);
        if (sc2.lake || downhillAt(hf, px, pz).slope > corridorMax) {
          ok = false;
          break;
        }
        // Emprise laterale (portes a +-8 m).
        for (const lat of [-10, 10]) {
          if (downhillAt(hf, px - fz * lat, pz + fx * lat).slope > corridorMax) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) continue;
      const drop = sc.h - hf.heightAt(x + fx * 120, z + fz * 120);
      if (drop < 14) continue;
      const score = Math.abs(tanS - prefTan) * 60 + r * 0.03 - Math.min(drop, 60) * 0.05;
      if (score < bestScore) {
        bestScore = score;
        best = { x, z, h: sc.h, tan: tanS };
      }
    }
  }
  return best;
}

/** Construit tous les sites, modules et courants du monde (deterministe). */
export function buildWorldFeatures(hf: Heightfield, spawn: SpawnPoint): WorldFeatures {
  const rnd = mulberry32(WORLD.seed ^ 0x5eed2);
  const launchSites: LaunchSite[] = [];
  const landingZones: LandingZone[] = [];
  const airCurrents: AirCurrent[] = [];
  const areas: WorldArea[] = [];
  const tracks: Track[] = [];
  const ramps: RampModule[] = [];
  const pois: Poi[] = [];

  const spHead = spawn.yaw;
  const fwdX = Math.sin(spHead);
  const fwdZ = Math.cos(spHead);
  // droite du joueur au depart = (-cos, sin)
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // ------------------------------------------------------------ snowpark
  const anchor = findFlat(hf, spawn.x, spawn.z, 70, 300, 0.3, 0, 9999) ?? { x: spawn.x + fwdX * 90, z: spawn.z + fwdZ * 90, y: spawn.y, ny: 0.95, dist: 90 };
  const parkDir = downhillAt(hf, anchor.x, anchor.z);
  const parkYaw = Math.abs(parkDir.slope) > 0.05 ? parkDir.yaw : spawn.yaw;
  const pf = { x: Math.sin(parkYaw), z: Math.cos(parkYaw) };
  const along = (d: number, lat = 0): { x: number; z: number } => ({
    x: anchor.x + pf.x * d + Math.cos(parkYaw) * lat,
    z: anchor.z + pf.z * d - Math.sin(parkYaw) * lat,
  });
  {
    const k1 = along(38);
    const k2 = along(96);
    const r1 = along(146, -2.4);
    const r2 = along(146, 2.4);
    ramps.push(
      { id: 'kicker-1', kind: 'kicker', x: k1.x, z: k1.z, rot: parkYaw, length: 9, width: 7, height: 2.1 },
      { id: 'kicker-2', kind: 'kicker', x: k2.x, z: k2.z, rot: parkYaw, length: 10, width: 7.5, height: 2.6 },
      { id: 'rail-1', kind: 'rail', x: r1.x, z: r1.z, rot: parkYaw, length: 10, width: 0.8, height: 0.45 },
      { id: 'rail-2', kind: 'rail', x: r2.x, z: r2.z, rot: parkYaw, length: 10, width: 0.8, height: 0.45 },
    );
    const parkCenter = along(90);
    areas.push({ id: 'snowpark-valmont', kind: 'snowpark', name: 'Snowpark du Valmont', x: parkCenter.x, z: parkCenter.z, r: 100 });
    areas.push({ id: 'rails-valmont', kind: 'rails', name: 'Rails du Valmont', x: r1.x + (r2.x - r1.x) / 2, z: r1.z + (r2.z - r1.z) / 2, r: 14 });
  }

  // ------------------------------------------------------------ halfpipe
  const flat2 = findFlat(hf, anchor.x + rightX * 160, anchor.z + rightZ * 160, 20, 220, 0.24, 0, 9999) ?? findFlat(hf, spawn.x, spawn.z, 120, 520, 0.3, 0, 9999);
  let hpYaw = parkYaw;
  let hpCenter = { x: anchor.x + rightX * 170, z: anchor.z + rightZ * 170 };
  if (flat2) {
    const hd = downhillAt(hf, flat2.x, flat2.z);
    hpYaw = Math.abs(hd.slope) > 0.04 ? hd.yaw : spawn.yaw;
    hpCenter = { x: flat2.x + Math.sin(hpYaw) * 24, z: flat2.z + Math.cos(hpYaw) * 24 };
  }
  ramps.push({ id: 'halfpipe-1', kind: 'halfpipe', x: hpCenter.x, z: hpCenter.z, rot: hpYaw, length: 52, width: 16, height: 2.9, wall: 4.6 });
  areas.push({ id: 'halfpipe-valmont', kind: 'halfpipe', name: 'Halfpipe du Valmont', x: hpCenter.x, z: hpCenter.z, r: 34 });

  // ------------------------------------------------------------ pistes luge / snowmobile
  {
    let x = spawn.x + fwdX * 30 - rightX * 55;
    let z = spawn.z + fwdZ * 30 - rightZ * 55;
    const pts: TrackPoint[] = [];
    for (let i = 0; i < 16; i++) {
      pts.push({ x, z });
      const d = downhillAt(hf, x, z);
      const sway = Math.sin(i * 0.9) * 0.35;
      const a = d.yaw + sway;
      x += Math.sin(a) * 44;
      z += Math.cos(a) * 44;
      if (!inDomain(x, z)) break;
      const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
      hf.coreAt(x, z, sc);
      if (sc.lake) break;
    }
    if (pts.length >= 4) {
      tracks.push({ id: 'luge-valmont', discipline: 'sled', name: 'Piste de luge du Valmont', points: pts, closed: false });
      const mid = pts[Math.floor(pts.length / 2)];
      areas.push({ id: 'luge-zone', kind: 'sled-track', name: 'Piste de luge', x: mid.x, z: mid.z, r: 160 });
    }
  }
  {
    const c = findFlat(hf, spawn.x, spawn.z, 160, 460, 0.26, 0, 9999) ?? { x: spawn.x + fwdX * 240, z: spawn.z + fwdZ * 240, y: spawn.y, ny: 0.9, dist: 240 };
    const pts: TrackPoint[] = [];
    const R = 115;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const rr = R * (1 + 0.12 * Math.sin(3 * a + 0.6));
      pts.push({ x: c.x + Math.cos(a) * rr, z: c.z + Math.sin(a) * rr });
    }
    tracks.push({ id: 'moto-valmont', discipline: 'snowmobile', name: 'Circuit snowmobile du Valmont', points: pts, closed: true });
    areas.push({ id: 'moto-zone', kind: 'snowmobile-circuit', name: 'Circuit snowmobile', x: c.x, z: c.z, r: R + 30 });
  }

  // ------------------------------------------------------------ zones freeride
  areas.push(
    { id: 'freeride-bois', kind: 'freeride', name: 'Freeride — Bois du Valmont', x: spawn.x + fwdX * 70 - rightX * 150, z: spawn.z + fwdZ * 70 - rightZ * 150, r: 130 },
    { id: 'freeride-couloir', kind: 'freeride', name: 'Freeride — Couloir du Valmont', x: spawn.x + fwdX * 380 + rightX * 130, z: spawn.z + fwdZ * 380 + rightZ * 130, r: 110 },
  );

  // ------------------------------------------------------------ decollage parapente (decale a 26 m du spawn)
  // Le drapeau et les mâts de decollage restent hors du champ de la camera au depart.
  {
    const lx = spawn.x + rightX * 26;
    const lz = spawn.z + rightZ * 26;
    launchSites.push({
      id: 'pg-valmont',
      discipline: 'paraglider',
      name: 'Décollage du Valmont',
      x: lx,
      y: hf.heightAt(lx, lz),
      z: lz,
      yaw: spawn.yaw,
      r: 18,
    });
  }

  // ------------------------------------------------------------ falaise wingsuit (Dent de Valmont)
  {
    const m = MASSIFS[0];
    // Profil de vol neutre du wingsuit (identique aux anneaux des activites) :
    // forte chute au largage puis finesse ~2.7.
    const dropAt = (d: number): number => (d < 150 ? 115 * Math.sqrt(Math.max(0, d) / 150) : 115 + (d - 150) / 2.7);
    const findCliff = (strict: boolean): { x: number; z: number; h: number; yaw: number; drop: number; score: number } | null => {
      let best: { x: number; z: number; h: number; yaw: number; drop: number; score: number } | null = null;
      for (let ring = 0.08; ring <= 0.6; ring += 0.02) {
        for (let ai = 0; ai < 120; ai++) {
          const a = (ai / 120) * Math.PI * 2;
          const x = m.x + Math.cos(a) * m.radius * ring;
          const z = m.z + Math.sin(a) * m.radius * ring;
          if (!inDomain(x, z)) continue;
          const h = hf.heightAt(x, z);
          if (h < 2400 || h > 3700) continue;
          const d = downhillAt(hf, x, z);
          if (d.slope < 0.6) continue;
          const fx = Math.sin(d.yaw);
          const fz = Math.cos(d.yaw);
          const drop = h - hf.heightAt(x + fx * 48, z + fz * 48);
          if (drop < 30) continue;
          const back = hf.heightAt(x - fx * 6, z - fz * 6) - h;
          if (back > 4) continue;
          // Corridor de vol : une vallee descendante devant la falaise (pas un gouffre
          // etroit qui remonte juste en face).
          const corridor = h - hf.heightAt(x + fx * 300, z + fz * 300);
          if (strict && corridor < 110) continue;
          const dist = Math.hypot(x - spawn.x, z - spawn.z);
          if (dist < 120 || dist > 1800) continue;
          const score = drop * 0.05 + corridor * 0.03 + d.slope * 10 + h * 0.0015 - dist * 0.004;
          if (!best || score > best.score) best = { x, z, h, yaw: d.yaw, drop, score };
        }
      }
      return best;
    };
    let best = findCliff(true) ?? findCliff(false);
    if (!best) {
      // repli : point le plus raide proche du spawn
      let bx = spawn.x + fwdX * 120;
      let bz = spawn.z + fwdZ * 120;
      let bs = 0;
      for (let ai = 0; ai < 48; ai++) {
        const a = (ai / 48) * Math.PI * 2;
        for (const r of [120, 200, 300]) {
          const x = spawn.x + Math.cos(a) * r;
          const z = spawn.z + Math.sin(a) * r;
          const d = downhillAt(hf, x, z);
          if (d.slope > bs) {
            bs = d.slope;
            bx = x;
            bz = z;
          }
        }
      }
      best = { x: bx, z: bz, h: hf.heightAt(bx, bz), yaw: downhillAt(hf, bx, bz).yaw, drop: 40, score: 0 };
    }
    const hx = Math.sin(best.yaw);
    const hz = Math.cos(best.yaw);
    const deckTop = hf.heightAt(best.x - hx * 7, best.z - hz * 7) + 0.2;
    const deckLen = 20;
    const deckCx = best.x + hx * 3;
    const deckCz = best.z + hz * 3;
    ramps.push({ id: 'deck-wingsuit', kind: 'deck', x: deckCx, z: deckCz, rot: best.yaw, length: deckLen, width: 5.5, height: deckTop });
    launchSites.push({
      id: 'ws-falaise',
      discipline: 'wingsuit',
      name: 'Falaise du Belvédère',
      x: deckCx - hx * (deckLen / 2 - 4.5),
      y: deckTop,
      z: deckCz - hz * (deckLen / 2 - 4.5),
      yaw: best.yaw,
      r: 18,
    });

    // Zone de pose sous la falaise : balayage de candidats plats, accessibles en vol
    // (le couloir de vol neutre doit passer au-dessus du relief jusqu'au candidat).
    {
      const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
      let lz: { x: number; z: number; y: number } | null = null;
      const maxD = 1700;
      const tryPoint = (x: number, z: number): boolean => {
        if (!inDomain(x, z)) return false;
        hf.coreAt(x, z, sc);
        if (sc.lake) return false;
        const h = sc.h;
        if (h > deckTop - 110) return false;
        if (hf.normalAt(x, z).y < 0.985) return false;
        const dist = Math.hypot(x - best!.x, z - best!.z);
        for (let k = 1; k <= 12; k++) {
          const d = (dist * k) / 13;
          const px = best!.x + ((x - best!.x) * d) / dist;
          const pz = best!.z + ((z - best!.z) * d) / dist;
          const gy = deckTop - dropAt(d) + (d > 150 ? 0 : 26);
          if (hf.heightAt(px, pz) > gy - 8) return false;
        }
        lz = { x, z, y: h };
        return true;
      };
      outer: for (let d = 200; d <= maxD && !lz; d += 50) {
        for (let k = 0; k < 14 && !lz; k++) {
          const ang = best.yaw + ((k % 2 === 0 ? 1 : -1) * Math.floor(k / 2) * 14 * Math.PI) / 180;
          if (tryPoint(best.x + Math.sin(ang) * d, best.z + Math.cos(ang) * d)) break outer;
        }
      }
      const zone = lz ?? { x: best.x + hx * 600, z: best.z + hz * 600, y: hf.heightAt(best.x + hx * 600, best.z + hz * 600) };
      landingZones.push({ id: 'lz-valmont', name: 'Pré de Valmont', x: zone.x, y: zone.y, z: zone.z, r: 30, summit: false });
      airCurrents.push(
        { id: 'thermal-valmont', name: 'Thermal du Valmont', x: zone.x + 40, z: zone.z + 40, y0: zone.y - 10, y1: zone.y + 520, r: 105, strength: 5.5 },
        { id: 'subsidence-valmont', name: 'Subsidence du Valmont', x: zone.x - 230, z: zone.z + 150, y0: zone.y - 20, y1: zone.y + 420, r: 120, strength: -3.0 },
      );
      // Le decollage parapente est place face au thermal : 300 m en amont de la colonne, sur
      // une pente de ~54 deg qui descend vers la vallee (vol plane verifie jusqu'au thermal).
      const pgSite = launchSites.find((s) => s.id === 'pg-valmont');
      const therm = airCurrents.find((c) => c.id === 'thermal-valmont');
      if (pgSite && therm) {
        const a = 5.2;
        const R = 300;
        pgSite.x = therm.x + Math.sin(a) * R;
        pgSite.z = therm.z + Math.cos(a) * R;
        pgSite.y = hf.heightAt(pgSite.x, pgSite.z);
        pgSite.yaw = Math.atan2(therm.x - pgSite.x, therm.z - pgSite.z);
      }
    }
    pois.push({ id: 'belvedere', name: 'Belvédère du Valmont', x: best.x, y: best.h, z: best.z, note: 'Passerelle de décollage wingsuit' });
  }

  // ------------------------------------------------------------ posé parapente pres du depart
  {
    let found: FlatSpot | null = null;
    for (let d = 280; d <= 1100 && !found; d += 45) {
      const qx = spawn.x + fwdX * d;
      const qz = spawn.z + fwdZ * d;
      const spot = findFlat(hf, qx, qz, 0, 70, 0.14, 600, spawn.altitude - 60, 4, 12);
      if (spot && spot.dist < 70 && Math.hypot(spot.x - landingZones[0].x, spot.z - landingZones[0].z) > 90) found = spot;
    }
    if (found) {
      landingZones.push({ id: 'lz-clairiere', name: 'Clairière du Valmont', x: found.x, y: found.y, z: found.z, r: 26, summit: false });
    }
    if (landingZones.length < 2) {
      const qx = spawn.x + fwdX * 520 - rightX * 120;
      const qz = spawn.z + fwdZ * 520 - rightZ * 120;
      landingZones.push({ id: 'lz-clairiere', name: 'Clairière du Valmont', x: qx, y: hf.heightAt(qx, qz), z: qz, r: 26, summit: false });
    }
  }

  // ------------------------------------------------------------ sommet accessible seulement en vol (Aiguilles Rouges)
  {
    const m = MASSIFS[2];
    let best: { x: number; z: number; h: number; score: number } | null = null;
    for (let ring = 0.02; ring <= 0.5; ring += 0.02) {
      for (let ai = 0; ai < 72; ai++) {
        const a = (ai / 72) * Math.PI * 2;
        const x = m.x + Math.cos(a) * m.radius * ring;
        const z = m.z + Math.sin(a) * m.radius * ring;
        if (!inDomain(x, z)) continue;
        const h = hf.heightAt(x, z);
        if (h < 2600) continue;
        const n = hf.normalAt(x, z);
        if (n.y < 0.9) continue;
        // environment escarpe : pentes fortes tout autour (60 m)
        let steep = 0;
        for (let k = 0; k < 8; k++) {
          const b = (k / 8) * Math.PI * 2;
          const nb = hf.normalAt(x + Math.cos(b) * 70, z + Math.sin(b) * 70);
          if (nb.y < 0.78) steep++;
        }
        if (steep < 7) continue;
        const score = h + steep * 30;
        if (!best || score > best.score) best = { x, z, h, score };
      }
    }
    if (best) {
      landingZones.push({
        id: 'lz-aigle',
        name: "Pic de l'Aigle",
        x: best.x,
        y: best.h,
        z: best.z,
        r: 17,
        summit: true,
        unlockItem: 'wingsuit-or',
      });
      pois.push({ id: 'pic-aigle', name: "Pic de l'Aigle", x: best.x, y: best.h, z: best.z, note: 'Posé d’altitude — accessible uniquement en vol' });
    }
  }

  // ------------------------------------------------------------ lot 8 : nouvelles zones
  {
    const cl = (v: number, lo: number, hi: number): number => clamp(v, lo, hi);
    const dom = MAXP - 200;

    // --- VTT : 3 zones balisees (station, foret, descente), toutes sur des pentes carrossables ---
    const vttStationSpot = findRideable(hf, anchor.x, anchor.z, 60, 420, 6, 20, 12);
    const vttStation = vttStationSpot
      ? { x: cl(vttStationSpot.x, -dom, dom), z: cl(vttStationSpot.z, -dom, dom) }
      : { x: cl(anchor.x + rightX * 95, -dom, dom), z: cl(anchor.z + rightZ * 95, -dom, dom) };
    const foretCx = spawn.x + fwdX * 70 - rightX * 150;
    const foretCz = spawn.z + fwdZ * 70 - rightZ * 150;
    const vttForetSpot = findRideable(hf, foretCx, foretCz, 0, 420, 8, 22, 14, [vttStation], 220);
    const vttForet = vttForetSpot
      ? { x: cl(vttForetSpot.x, -dom, dom), z: cl(vttForetSpot.z, -dom, dom) }
      : { x: cl(foretCx, -dom, dom), z: cl(foretCz, -dom, dom) };
    const descCx = anchor.x + pf.x * 300 + rightX * 40;
    const descCz = anchor.z + pf.z * 300 + rightZ * 40;
    const vttDescSpot = findRideable(hf, descCx, descCz, 0, 520, 12, 26, 19, [vttStation, vttForet], 260);
    const vttDescente = vttDescSpot
      ? { x: cl(vttDescSpot.x, -dom, dom), z: cl(vttDescSpot.z, -dom, dom) }
      : { x: cl(descCx, -dom, dom), z: cl(descCz, -dom, dom) };
    areas.push(
      { id: 'vtt-station', kind: 'vtt-piste', name: 'Piste VTT de la station', x: vttStation.x, z: vttStation.z, r: 100 },
      { id: 'vtt-foret', kind: 'vtt-foret', name: 'Sentier VTT de la forêt', x: vttForet.x, z: vttForet.z, r: 110 },
      { id: 'vtt-descente', kind: 'vtt-piste', name: 'Descente VTT du Valmont', x: vttDescente.x, z: vttDescente.z, r: 130 },
    );

    // --- Speed riding : 2 pentes regulieres (pente 14 a 34 degres, denivele suffisant) ---
    const srSlopes: Array<{ x: number; z: number; score: number }> = [];
    for (let ring = 2; ring <= 16; ring++) {
      const rr = ring * 70;
      for (let ai = 0; ai < 28; ai++) {
        const a = (ai / 28) * Math.PI * 2 + ring * 0.21;
        const x = spawn.x + Math.cos(a) * rr;
        const z = spawn.z + Math.sin(a) * rr;
        if (!inDomain(x, z) || Math.abs(x) > dom || Math.abs(z) > dom) continue;
        // Laisse le point de depart (ski) hors des zones de speed riding.
        if (Math.hypot(x - spawn.x, z - spawn.z) < 340) continue;
        const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
        hf.coreAt(x, z, sc);
        if (sc.lake) continue;
        const d = downhillAt(hf, x, z);
        if (d.slope < 0.24 || d.slope > 0.6) continue;
        const fx = Math.sin(d.yaw);
        const fz = Math.cos(d.yaw);
        const drop = hf.heightAt(x, z) - hf.heightAt(x + fx * 140, z + fz * 140);
        if (drop < 38) continue;
        // Evite les faux plats en aval immediat.
        if (hf.heightAt(x + fx * 60, z + fz * 60) > hf.heightAt(x, z) - 12) continue;
        // Corridor de glisse : les 175 m de la pente (portes de l'activite) restent
        // skiables, sans paroi ni faux plat.
        let okS = true;
        for (let dist = 15; dist <= 175 && okS; dist += 15) {
          const px = x + fx * dist;
          const pz = z + fz * dist;
          if (!inDomain(px, pz)) {
            okS = false;
            break;
          }
          hf.coreAt(px, pz, sc);
          if (sc.lake) {
            okS = false;
            break;
          }
          const sl = downhillAt(hf, px, pz).slope;
          if (sl < 0.1 || sl > 0.68) {
            okS = false;
            break;
          }
          for (const lat of [-10, 10]) {
            if (downhillAt(hf, px - fz * lat, pz + fx * lat).slope > 0.72) {
              okS = false;
              break;
            }
          }
        }
        if (!okS) continue;
        const score = drop * 0.04 + d.slope * 8 - Math.abs(d.slope - 0.42) * 6;
        srSlopes.push({ x, z, score });
      }
    }
    srSlopes.sort((a, b) => b.score - a.score);
    const srPick: Array<{ x: number; z: number }> = [];
    for (const c of srSlopes) {
      if (srPick.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 420)) continue;
      srPick.push({ x: c.x, z: c.z });
      if (srPick.length >= 2) break;
    }
    while (srPick.length < 2) {
      const k = srPick.length;
      const bx = cl(anchor.x + pf.x * (420 + k * 260) + rightX * (k === 0 ? 180 : -180), -dom, dom);
      const bz = cl(anchor.z + pf.z * (420 + k * 260) + rightZ * (k === 0 ? 180 : -180), -dom, dom);
      srPick.push({ x: bx, z: bz });
    }
    srPick.forEach((p, i) => {
      areas.push({ id: i === 0 ? 'sr-pente-nord' : 'sr-pente-sud', kind: 'speedriding', name: i === 0 ? 'Pente de speed riding — Nord' : 'Pente de speed riding — Sud', x: p.x, z: p.z, r: 150 });
    });

    // --- Patinage : un lac gele + piste de glace ---
    let lake: { x: number; z: number; r: number } | null = null;
    {
      const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
      outerLake: for (let ring = 2; ring <= 80; ring++) {
        const rr = ring * 80;
        for (let ai = 0; ai < 32; ai++) {
          const a = (ai / 32) * Math.PI * 2 + ring * 0.17;
          const x = spawn.x + Math.cos(a) * rr;
          const z = spawn.z + Math.sin(a) * rr;
          if (!inDomain(x, z) || Math.abs(x) > dom || Math.abs(z) > dom) continue;
          hf.coreAt(x, z, sc);
          if (!sc.lake) continue;
          // Lac de glace plat : pente douce au centre.
          if (hf.normalAt(x, z).y < 0.93) continue;
          // Rayon du lac dans 8 directions.
          let minR = 400;
          for (let k = 0; k < 8; k++) {
            const b = (k / 8) * Math.PI * 2;
            let d = 0;
            for (; d < 400; d += 10) {
              if (!inDomain(x + Math.cos(b) * d, z + Math.sin(b) * d)) break;
              hf.coreAt(x + Math.cos(b) * d, z + Math.sin(b) * d, sc);
              if (!sc.lake) break;
            }
            if (d < minR) minR = d;
          }
          if (minR < 80) continue;
          lake = { x, z, r: Math.min(170, Math.max(55, minR * 0.85)) };
          break outerLake;
        }
      }
    }
    if (!lake) {
      const f = findFlat(hf, spawn.x, spawn.z, 120, 900, 0.05, 0, 9999, 16, 24);
      const x = f ? f.x : cl(spawn.x + fwdX * 400, -dom, dom);
      const z = f ? f.z : cl(spawn.z + fwdZ * 400, -dom, dom);
      lake = { x, z, r: 90 };
    }
    areas.push({ id: 'lac-gele', kind: 'skating', name: 'Lac gelé du Valmont', x: lake.x, z: lake.z, r: lake.r + 12 });
    {
      const pts: TrackPoint[] = [];
      const R = Math.max(24, lake.r * 0.62);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        pts.push({ x: lake.x + Math.cos(a) * R, z: lake.z + Math.sin(a) * R });
      }
      tracks.push({ id: 'glace-lac', discipline: 'skating', name: 'Piste de glace du lac', points: pts, closed: true });
    }

    // --- Escalade : 3 voies sur les parois rocheuses des massifs ---
    const routeNames = ['Voie du Belvédère', 'Voie des Aiguilles', 'Voie du Glacier'];
    for (let mi = 0; mi < 3; mi++) {
      const m = MASSIFS[Math.min(mi, MASSIFS.length - 1)];
      let best: { x: number; z: number; h: number; slope: number; score: number } | null = null;
      for (let ring = 0.12; ring <= 0.6; ring += 0.04) {
        for (let ai = 0; ai < 48; ai++) {
          const a = (ai / 48) * Math.PI * 2;
          const x = m.x + Math.cos(a) * m.radius * ring;
          const z = m.z + Math.sin(a) * m.radius * ring;
          if (!inDomain(x, z) || Math.abs(x) > dom || Math.abs(z) > dom) continue;
          const h = hf.heightAt(x, z);
          if (h < 1700 || h > 3700) continue;
          const d = downhillAt(hf, x, z);
          if (d.slope < 0.72) continue;
          // La paroi doit dominer : le pied est plus bas devant (acces a pied).
          const fx = Math.sin(d.yaw);
          const fz = Math.cos(d.yaw);
          const foot = h - hf.heightAt(x + fx * 90, z + fz * 90);
          if (foot < 25) continue;
          const score = d.slope * 10 + Math.min(foot, 160) * 0.09 + h * 0.001 - Math.hypot(x - spawn.x, z - spawn.z) * 0.003;
          if (!best || score > best.score) best = { x, z, h, slope: d.slope, score };
        }
      }
      if (!best) {
        const x = cl(m.x + m.radius * 0.3, -dom, dom);
        const z = cl(m.z, -dom, dom);
        best = { x, z, h: hf.heightAt(x, z), slope: 0.8, score: 0 };
      }
      areas.push({ id: `voie-${mi + 1}`, kind: 'climbing', name: routeNames[mi] ?? `Voie d'escalade ${mi + 1}`, x: best.x, z: best.z, r: 34 });
    }

    // --- Alpinisme : itineraire jusqu'au sommet du Pic de l'Aigle ---
    const summitZone = landingZones.find((l) => l.summit);
    const alpX = summitZone ? summitZone.x : MASSIFS[Math.min(2, MASSIFS.length - 1)].x;
    const alpZ = summitZone ? summitZone.z : MASSIFS[Math.min(2, MASSIFS.length - 1)].z;
    areas.push({ id: 'itineraire-aigle', kind: 'alpinism', name: "Itinéraire du Pic de l'Aigle", x: alpX, z: alpZ, r: 340 });
  }

  // ------------------------------------------------------------ objets agreges
  const features: WorldFeatures = {
    launchSites,
    landingZones,
    airCurrents,
    areas,
    tracks,
    ramps,
    pois,
    launchAt(x, z, discipline) {
      let best: LaunchSite | null = null;
      let bd = Infinity;
      for (const s of launchSites) {
        if (s.discipline !== discipline) continue;
        const d = Math.hypot(s.x - x, s.z - z);
        if (d <= s.r && d < bd) {
          bd = d;
          best = s;
        }
      }
      return best;
    },
    landingAt(x, z) {
      let best: LandingZone | null = null;
      let bd = Infinity;
      for (const l of landingZones) {
        const d = Math.hypot(l.x - x, l.z - z);
        if (d <= l.r && d < bd) {
          bd = d;
          best = l;
        }
      }
      return best;
    },
    currentAt(x, y, z, out) {
      let any = false;
      for (const c of airCurrents) {
        const dx = x - c.x;
        const dz = z - c.z;
        const d = Math.hypot(dx, dz);
        if (d >= c.r) continue;
        if (y < c.y0 - 30 || y > c.y1 + 30) continue;
        const hr = 1 - (d / c.r) * (d / c.r);
        const vIn = clamp((y - (c.y0 - 30)) / 40, 0, 1);
        const vOut = clamp((c.y1 + 30 - y) / 40, 0, 1);
        const a = c.strength * hr * Math.min(vIn, vOut);
        if (a === 0) continue;
        out.x += 0;
        out.y += a;
        out.z += 0;
        any = true;
      }
      return any;
    },
    areaAt(x, z, kind) {
      let best: WorldArea | null = null;
      let bd = Infinity;
      for (const a of areas) {
        if (kind && a.kind !== kind) continue;
        const d = Math.hypot(a.x - x, a.z - z);
        if (d <= a.r && d < bd) {
          bd = d;
          best = a;
        }
      }
      return best;
    },
  };
  void rnd;
  return features;
}
