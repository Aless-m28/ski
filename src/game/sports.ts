/**
 * Physique des disciplines spéciales (logique pure, sans Three.js) :
 * wingsuit, parapente, motoneige, VTT, patinage sur lac gelé, alpinisme/escalade.
 */
import { WORLD, clamp, heightAt } from './terrain';
import type { DisciplineId } from './disciplines';
import { LAKE, iceHeightAt, type ClimbHold, type Gate, type SportZone } from './activities';

export type SpecialKind = 'wingsuit' | 'paraglider' | 'snowmobile' | 'mountainbike' | 'iceskate' | 'alpinism';
export type SportStatus = 'ready' | 'active' | 'crashed' | 'landed' | 'finished';

export interface SportInput {
  steer: number;
  forward: number;
  brake: number;
  jump: boolean;
}

export interface SportState {
  kind: SpecialKind;
  status: SportStatus;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  yaw: number;
  time: number;
  /** Prochain anneau / porte / prise. */
  nextCheckpoint: number;
  /** Nombre de tours bouclés (géré par le jeu). */
  laps: number;
  /** Escalade : prise en cours, progression vers la prise suivante, endurance. */
  climbIndex: number;
  climbProgress: number;
  climbSide: number;
  climbTimer: number;
  stamina: number;
  pitch: number;
  thermal: number;
  iceSlide: number;
  landAccuracy: number;
  crashTime: number;
  /** Compteur de poussée pour le patinage. */
  stroke: number;
}

export type SportEvent =
  | { type: 'start' }
  | { type: 'ring'; index: number }
  | { type: 'gate'; index: number }
  | { type: 'land'; ok: boolean; accuracy: number; hard: boolean }
  | { type: 'crash' }
  | { type: 'recover' }
  | { type: 'hold'; index: number }
  | { type: 'slip' }
  | { type: 'finish' };

export function isSpecialKind(id: DisciplineId): id is SpecialKind {
  return id === 'wingsuit' || id === 'paraglider' || id === 'snowmobile' || id === 'mountainbike' || id === 'iceskate' || id === 'alpinism';
}

export function createSportState(kind: SpecialKind, zone: SportZone): SportState {
  const st: SportState = {
    kind,
    status: 'ready',
    x: zone.start.x,
    y: 0,
    z: zone.start.z,
    vx: 0,
    vy: 0,
    vz: 0,
    speed: 0,
    yaw: zone.start.yaw,
    time: 0,
    nextCheckpoint: 0,
    laps: 0,
    climbIndex: 0,
    climbProgress: 0,
    climbSide: 0,
    climbTimer: 0,
    stamina: 1,
    pitch: 0,
    thermal: 0,
    iceSlide: 0,
    landAccuracy: 0,
    crashTime: 0,
    stroke: 0,
  };
  resetSportState(st, zone);
  return st;
}

export function resetSportState(st: SportState, zone: SportZone): void {
  st.status = 'ready';
  st.x = zone.start.x;
  st.z = zone.start.z;
  st.yaw = zone.start.yaw;
  st.vx = 0;
  st.vy = 0;
  st.vz = 0;
  st.speed = 0;
  st.time = 0;
  st.nextCheckpoint = 0;
  st.laps = 0;
  st.climbIndex = 0;
  st.climbProgress = 0;
  st.climbSide = 0;
  st.climbTimer = 0;
  st.stamina = 1;
  st.pitch = 0;
  st.thermal = 0;
  st.iceSlide = 0;
  st.landAccuracy = 0;
  st.crashTime = 0;
  st.stroke = 0;
  switch (st.kind) {
    case 'wingsuit':
    case 'paraglider':
      st.y = zone.start.y ?? heightAt(st.x, st.z) + 10;
      break;
    case 'iceskate':
      st.y = iceHeightAt(st.x, st.z);
      break;
    case 'alpinism':
      st.y = (zone.baseY ?? heightAt(st.x, st.z)) + 0;
      break;
    default:
      st.y = heightAt(st.x, st.z);
  }
}

function nearestOnPolyline(x: number, z: number, pts: readonly { x: number; z: number }[]): { x: number; z: number; d: number } {
  let best = { x: pts[0].x, z: pts[0].z, d: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0, 1);
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { x: px, z: pz, d };
  }
  return best;
}

function groundGlide(st: SportState, zone: SportZone, input: SportInput, dt: number, gates: readonly Gate[] | null, events: SportEvent[]): void {
  const kind = st.kind;
  const steer = clamp(input.steer, -1, 1);
  const forward = clamp(input.forward, 0, 1);
  const brake = clamp(input.brake, 0, 1);

  if (st.status === 'ready') {
    st.y = kind === 'iceskate' ? iceHeightAt(st.x, st.z) : heightAt(st.x, st.z);
    if (forward > 0.15 || Math.abs(steer) > 0.25 || brake > 0.15) {
      st.status = 'active';
      events.push({ type: 'start' });
    } else {
      return;
    }
  }
  st.time += dt;

  let turnRate: number;
  let maxSpeed: number;
  let accel: number;
  let brakeDecel: number;
  let grip: number;
  let rollFric: number;
  if (kind === 'snowmobile') {
    turnRate = 1.05 * (0.45 + 0.55 * Math.min(1, st.speed / 8));
    maxSpeed = 27;
    accel = 7.5;
    brakeDecel = 12;
    grip = 4.2;
    rollFric = 0.7;
  } else if (kind === 'mountainbike') {
    turnRate = 2.15 * (0.35 + 0.65 * Math.min(1, st.speed / 5));
    maxSpeed = 17.5;
    accel = 3.3;
    brakeDecel = 8.5;
    grip = 5.5;
    rollFric = 0.45;
  } else {
    turnRate = 1.95 * (0.3 + 0.7 * Math.min(1, st.speed / 5));
    maxSpeed = 16.5;
    accel = 3.1;
    brakeDecel = 5.8;
    grip = 1.15;
    rollFric = 0.22;
  }

  // Le cap tourne d'abord ; la vitesse garde sa direction et se réaligne selon l'adhérence.
  const speedNow = Math.hypot(st.vx, st.vz);
  const direction = Math.sign(st.vx * Math.sin(st.yaw) + st.vz * Math.cos(st.yaw)) || 1;
  st.yaw += steer * turnRate * dt * (speedNow > 0.5 ? (direction > 0 ? 1 : 0.35) : 1);

  const fx = Math.sin(st.yaw);
  const fz = Math.cos(st.yaw);
  const rx = Math.cos(st.yaw);
  const rz = -Math.sin(st.yaw);
  let vf = st.vx * fx + st.vz * fz;
  let vr = st.vx * rx + st.vz * rz;
  vr *= Math.exp(-grip * dt);

  const eps = 0.6;
  const gx = (heightAt(st.x + eps, st.z) - heightAt(st.x - eps, st.z)) / (2 * eps);
  const gz = (heightAt(st.x, st.z + eps) - heightAt(st.x, st.z - eps)) / (2 * eps);

  if (kind === 'iceskate') {
    vf += accel * forward * dt;
    if (brake > 0.1) {
      const d = brakeDecel * brake * dt;
      vf = Math.abs(vf) <= d ? 0 : vf - Math.sign(vf) * d;
    }
    st.stroke -= dt;
    if (forward > 0.4 && st.stroke <= 0 && Math.abs(vf) < maxSpeed - 1) {
      st.stroke = 0.42;
      vf += 1.15;
      events.push({ type: 'hold', index: -1 });
    }
    vf -= Math.sign(vf) * rollFric * dt;
    st.iceSlide = clamp(Math.abs(vr) / 3.5, 0, 1);
  } else {
    vf += accel * forward * dt;
    vf += -(gx * fx + gz * fz) * 9.81 * 0.62 * dt;
    if (brake > 0.05) {
      const d = brakeDecel * brake * dt;
      vf = Math.abs(vf) <= d ? 0 : vf - Math.sign(vf) * d;
    }
    vf -= Math.sign(vf) * rollFric * dt;
    if (Math.abs(vf) > 0.1) vf -= vf * Math.abs(vf) * 0.0045 * dt;
    if (vf < -4) vf = -4;
    st.iceSlide = 0;
  }

  st.vx = fx * vf + rx * vr;
  st.vz = fz * vf + rz * vr;
  const speed = Math.hypot(st.vx, st.vz);
  if (speed > maxSpeed) {
    const k = maxSpeed / speed;
    st.vx *= k;
    st.vz *= k;
  }
  st.x += st.vx * dt;
  st.z += st.vz * dt;
  st.speed = Math.hypot(st.vx, st.vz);

  if (kind === 'iceskate') {
    // Le lac est un disque : on glisse le long du bord si on sort.
    const dx = st.x - LAKE.cx;
    const dz = st.z - LAKE.cz;
    const d = Math.hypot(dx, dz);
    const lim = LAKE.radius - 1.4;
    if (d > lim) {
      const nx = dx / d;
      const nz = dz / d;
      st.x = LAKE.cx + nx * lim;
      st.z = LAKE.cz + nz * lim;
      const outward = st.vx * nx + st.vz * nz;
      if (outward > 0) {
        st.vx -= nx * outward;
        st.vz -= nz * outward;
      }
    }
    st.y = iceHeightAt(st.x, st.z);
  } else if (kind === 'snowmobile') {
    // Circuit fermé : on reste dans l'emprise balisée de la zone.
    const dx = st.x - zone.center.x;
    const dz = st.z - zone.center.z;
    const d = Math.hypot(dx, dz);
    const lim = zone.radius + 12;
    if (d > lim) {
      const nx = dx / d;
      const nz = dz / d;
      st.x = zone.center.x + nx * lim;
      st.z = zone.center.z + nz * lim;
      const outward = st.vx * nx + st.vz * nz;
      if (outward > 0) {
        st.vx -= nx * outward;
        st.vz -= nz * outward;
      }
      st.vx *= 0.9;
      st.vz *= 0.9;
    }
    st.y = heightAt(st.x, st.z);
  } else {
    // Sentier VTT : corridor boisé de part et d'autre du tracé.
    const pts = [zone.start, ...(zone.gates ?? [])];
    const near = nearestOnPolyline(st.x, st.z, pts);
    const lim = 30;
    if (near.d > lim) {
      const nx = (st.x - near.x) / near.d;
      const nz = (st.z - near.z) / near.d;
      st.x = near.x + nx * lim;
      st.z = near.z + nz * lim;
      const outward = st.vx * nx + st.vz * nz;
      if (outward > 0) {
        st.vx -= nx * outward;
        st.vz -= nz * outward;
      }
      st.vx *= 0.92;
      st.vz *= 0.92;
    }
    st.y = heightAt(st.x, st.z);
  }

  if (gates && gates.length > 0 && st.nextCheckpoint < gates.length) {
    const g = gates[st.nextCheckpoint];
    const d = Math.hypot(st.x - g.x, st.z - g.z);
    if (d <= g.r) {
      events.push({ type: 'gate', index: st.nextCheckpoint });
      st.nextCheckpoint += 1;
    }
  }
}

function airStep(st: SportState, zone: SportZone, input: SportInput, dt: number, events: SportEvent[]): void {
  const wingsuit = st.kind === 'wingsuit';
  const steer = clamp(input.steer, -1, 1);
  const forward = clamp(input.forward, 0, 1);
  const brake = clamp(input.brake, 0, 1);
  const ground = heightAt(st.x, st.z);

  if (st.status === 'ready') {
    if (forward > 0.15 || st.time === 0) {
      // Bonus : le premier pas déclenche le saut ; sans entrée le joueur reste prêt.
    }
    if (forward > 0.15) {
      st.status = 'active';
      st.vy = wingsuit ? -1.6 : -0.9;
      const v0 = wingsuit ? 23 : 10.5;
      st.vx = Math.sin(st.yaw) * v0;
      st.vz = Math.cos(st.yaw) * v0;
      st.speed = v0;
      events.push({ type: 'start' });
    } else {
      return;
    }
  }
  if (st.status !== 'active') return;
  st.time += dt;

  if (wingsuit) {
    // Profil de vol : plongée (avant) ou freinage (arrière).
    const dive = forward > 0.15 ? forward : 0;
    const flare = brake > 0.15 ? brake : 0;
    let gammaTarget = -0.42;
    if (dive > 0) gammaTarget = -0.42 - 0.26 * dive;
    if (flare > 0) gammaTarget = -0.42 + 0.12 * flare;
    // La vitesse tend vers la vitesse de finesse du profil.
    const speedTarget = gammaTarget < -0.5 ? 50 : gammaTarget > -0.36 ? 24 : 36;
    const along = Math.hypot(st.vx, st.vz) || 1;
    const dirX = st.vx / along;
    const dirZ = st.vz / along;
    st.yaw += steer * (1.05 - 0.25 * Math.min(1, along / 45)) * dt;
    const yawX = Math.sin(st.yaw);
    const yawZ = Math.cos(st.yaw);
    // Le vent relatif réaligne la trajectoire.
    const align = 1 - Math.exp(-2.8 * dt);
    const v = clamp(along + (speedTarget - along) * (1 - Math.exp(-0.55 * dt)), 16, 56);
    let nx = dirX + (yawX - dirX) * align;
    let nz = dirZ + (yawZ - dirZ) * align;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const gamma = gammaTarget;
    st.vx = nx * v * Math.cos(gamma);
    st.vz = nz * v * Math.cos(gamma);
    st.vy = v * Math.sin(gamma);
    st.pitch = flare > 0 ? flare : -dive * 0.75;
    st.thermal = 0;
  } else {
    // Parapente : voile stable, frein = plus lent et plus de taux de chute, virage appuyé = spirale.
    const speedH = 12.2 * (1 - 0.34 * brake);
    const spiral = Math.abs(steer) > 0.55 && brake > 0.35 && st.y - heightAt(st.x, st.z) > 8;
    const sinkBase = 2.35 + 1.3 * brake + Math.abs(steer) * 0.7 + (spiral ? 3.2 : 0);
    let lift = 0;
    let thermal = 0;
    for (const th of zone.thermals ?? []) {
      const d = Math.hypot(st.x - th.x, st.z - th.z);
      if (d < th.r) {
        const k = 1 - d / th.r;
        const gain = th.lift * (0.35 + 0.65 * k);
        lift += gain;
        thermal = Math.max(thermal, k);
      }
    }
    st.thermal = thermal;
    st.yaw += steer * (0.72 + (spiral ? 0.5 : 0)) * dt;
    const yawX = Math.sin(st.yaw);
    const yawZ = Math.cos(st.yaw);
    const align = 1 - Math.exp(-2.2 * dt);
    const cur = Math.hypot(st.vx, st.vz) || 1;
    const dx = st.vx / cur;
    const dz = st.vz / cur;
    let nx = dx + (yawX - dx) * align;
    let nz = dz + (yawZ - dz) * align;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    st.vx = nx * speedH;
    st.vz = nz * speedH;
    st.vy = clamp(-sinkBase + lift, -8.5, 2.4);
    st.pitch = brake > 0.15 || flipSign(st.vy) < 0 ? brake : 0;
  }
  st.x += st.vx * dt;
  st.z += st.vz * dt;
  st.y += st.vy * dt;
  st.speed = Math.hypot(st.vx, st.vz);

  // Anneaux dans l'ordre.
  const rings = zone.rings ?? [];
  if (rings.length > 0 && st.nextCheckpoint < rings.length) {
    const r = rings[st.nextCheckpoint];
    const d = Math.hypot(st.x - r.x, st.y - r.y, st.z - r.z);
    if (d <= r.r + 2.5) {
      events.push({ type: 'ring', index: st.nextCheckpoint });
      st.nextCheckpoint += 1;
    }
  }

  // Sortie de la zone de vol : plafond, bords du domaine → chute.
  const startY = zone.start.y ?? heightAt(zone.start.x, zone.start.z);
  if (
    st.y > startY + (wingsuit ? 260 : 230) ||
    st.x < WORLD.minX + 18 ||
    st.x > WORLD.maxX - 18 ||
    st.z < WORLD.minZ + 18 ||
    st.z > Math.max(WORLD.maxZ, 950) - 18
  ) {
    st.status = 'crashed';
    st.crashTime = 0;
    st.vx = 0;
    st.vz = 0;
    st.vy = 0;
    st.speed = 0;
    st.landAccuracy = 0;
    events.push({ type: 'crash' });
    return;
  }

  // Contact avec le sol, ou entrée dans la fenêtre d'atterrissage de la zone.
  const g2 = heightAt(st.x, st.z);
  const land = zone.landing;
  const dLand = land ? Math.hypot(st.x - land.x, st.z - land.z) : Infinity;
  const inLandingWindow = !!land && dLand <= land.r && st.y <= land.y + (wingsuit ? 3.5 : 3) && st.vy < 0;
  if (st.y <= g2 + 0.6 || inLandingWindow) {
    st.y = Math.max(g2 + 0.6, land && inLandingWindow ? land.y + (wingsuit ? 3.5 : 3) : g2 + 0.6);
    const impact = -st.vy;
    const speed = Math.hypot(st.vx, st.vz);
    const accuracy = land ? clamp(1 - dLand / land.r, 0, 1) : 0;
    const hard = wingsuit ? impact > 15.5 || speed > 28 : impact > 4.4 || speed > 12.5;
    const ok = !!land && dLand <= land.r && !hard;
    st.landAccuracy = ok ? accuracy : 0;
    st.vy = 0;
    st.speed = 0;
    st.vx = 0;
    st.vz = 0;
    if (ok) {
      st.status = 'landed';
      events.push({ type: 'land', ok: true, accuracy, hard: false });
    } else {
      st.status = 'crashed';
      st.crashTime = 0;
      events.push({ type: 'crash' });
      events.push({ type: 'land', ok: false, accuracy: 0, hard });
    }
  }
  void ground;
}

function flipSign(v: number): number {
  return v >= 0 ? 1 : -1;
}

function climbStep(st: SportState, zone: SportZone, input: SportInput, dt: number, events: SportEvent[]): void {
  const holds = zone.holds ?? [];
  const n = holds.length;
  const baseY = zone.baseY ?? heightAt(zone.start.x, zone.start.z);
  const steer = clamp(input.steer, -1, 1);
  const forward = clamp(input.forward, 0, 1);
  const brake = clamp(input.brake, 0, 1);

  if (st.status === 'ready') {
    st.y = baseY;
    st.x = zone.start.x;
    st.z = zone.start.z;
    if (forward > 0.15 || input.jump) {
      st.status = 'active';
      st.climbIndex = 0;
      st.climbProgress = 0;
      st.stamina = 1;
      events.push({ type: 'start' });
    } else {
      return;
    }
  }
  if (st.status !== 'active' || n === 0) return;
  st.time += dt;

  if (st.climbIndex >= n) return;
  const need = holds[st.climbIndex].side;
  const matched = need === 0 ? Math.abs(steer) < 0.5 : steer * need > 0.35;

  if (brake > 0.25) {
    // Repos sur les prises : l'endurance remonte.
    st.stamina = clamp(st.stamina + 0.24 * dt, 0, 1);
    st.climbTimer = 0;
  } else if (forward > 0.15 && matched) {
    st.climbTimer += dt;
    st.climbProgress += dt / 1.55;
    st.stamina = clamp(st.stamina - 0.075 * dt, 0, 1);
  } else {
    st.climbTimer = 0;
    // Bras tendus : l'endurance remonte lentement.
    st.stamina = clamp(st.stamina + 0.06 * dt, 0, 1);
  }

  if (st.stamina <= 0.001) {
    // Épuisement : on redescend de deux prises.
    st.stamina = 0.35;
    st.climbIndex = Math.max(0, st.climbIndex - 2);
    st.climbProgress = 0;
    st.climbTimer = 0;
    events.push({ type: 'slip' });
  }

  if (st.climbProgress >= 1) {
    st.climbProgress = 0;
    st.climbIndex += 1;
    events.push({ type: 'hold', index: st.climbIndex });
    if (st.climbIndex >= n) {
      st.status = 'finished';
      st.x = holds[n - 1].x;
      st.z = holds[n - 1].z;
      st.y = baseY + (zone.climbHeight ?? 46) - 1.35;
      events.push({ type: 'finish' });
      return;
    }
  }

  const idx = clamp(st.climbIndex, 0, n - 1);
  const h = holds[idx];
  const prevIdx = Math.max(0, idx - 1);
  const prev = holds[prevIdx];
  const k = st.climbProgress;
  const footOf = (hh: ClimbHold, pIdx: number): number => baseY + Math.max(0, hh.y - 1.35) * (pIdx === 0 ? Math.max(1, k) : 1);
  st.x = prev.x + (h.x - prev.x) * k;
  st.z = prev.z + (h.z - prev.z) * k;
  const prevFoot = baseY + Math.max(0, prev.y - 1.35);
  const foot = footOf(h, idx);
  st.y = Math.max(baseY, prevFoot + (foot - prevFoot) * k);
  st.speed = forward > 0.15 && matched ? 1.2 : 0;
  st.climbSide = need;
  st.pitch = steer;
}

/** Avance une discipline spéciale d'un pas de temps. */
export function stepSport(
  st: SportState,
  zone: SportZone,
  input: SportInput,
  dt: number,
  gates: readonly Gate[] | null = null,
): SportEvent[] {
  const events: SportEvent[] = [];
  if (dt <= 0) return events;
  dt = Math.min(dt, 1 / 30);
  if (st.kind === 'wingsuit' || st.kind === 'paraglider') airStep(st, zone, input, dt, events);
  else if (st.kind === 'alpinism') climbStep(st, zone, input, dt, events);
  else groundGlide(st, zone, input, dt, gates, events);
  return events;
}

/** Réinitialise après une chute (au point de départ de la zone). */
export function recoverSport(st: SportState, zone: SportZone): void {
  resetSportState(st, zone);
}
