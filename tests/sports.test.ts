import { describe, expect, it } from 'vitest';
import { ACTIVITIES, ZONE_BY_ID, ZONES, iceHeightAt, localLeaderboard, medalFor, seriesDone } from '../src/game/activities';
import { createSportState, stepSport, type SportState } from '../src/game/sports';

const DT = 1 / 60;
const norm = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const statusOf = (s: SportState): string => s.status;

function simWingsuit(landing = false): SportState {
  const zone = ZONE_BY_ID['wingsuit-falaise'];
  const st = createSportState('wingsuit', zone);
  for (let i = 0; i < 60 * 130 && (st.status === 'ready' || st.status === 'active'); i++) {
    const rings = zone.rings!;
    const land = zone.landing!;
    if (st.status === 'ready') {
      stepSport(st, zone, { steer: 0, forward: 1, brake: 0, jump: false }, DT);
      continue;
    }
    const target = !landing && st.nextCheckpoint < rings.length ? rings[st.nextCheckpoint] : { x: land.x, y: land.y + 1, z: land.z };
    const want = Math.atan2(target.x - st.x, target.z - st.z);
    const steer = clamp(norm(want - st.yaw) * 2.2, -1, 1);
    const remaining = Math.hypot(target.x - st.x, target.z - st.z);
    const desired = Math.atan2(target.y - st.y, Math.max(1, remaining));
    let forward = 0;
    let brake = 0;
    if (desired < -0.5) forward = 1;
    else if (desired < -0.44) forward = 0.4;
    else if (desired > -0.36) brake = 1;
    // Atterrissage : arrondi (flare) près du sol pour réduire la vitesse verticale.
    const alt = st.y - (land.y + 0.6);
    if (st.nextCheckpoint >= rings.length && remaining < 44 && alt < 30) {
      brake = 1;
      forward = 0;
    }
    stepSport(st, zone, { steer, forward, brake, jump: false }, DT);
  }
  return st;
}

function simParaglider(): SportState {
  const zone = ZONE_BY_ID['parapente-belvedere'];
  const st = createSportState('paraglider', zone);
  const rings = zone.rings!;
  const land = zone.landing!;
  for (let i = 0; i < 60 * 280 && (st.status === 'ready' || st.status === 'active'); i++) {
    if (st.status === 'ready') {
      stepSport(st, zone, { steer: 0, forward: 1, brake: 0, jump: false }, DT);
      continue;
    }
    let steer = 0;
    let brake = 0;
    let forward = 0;
    if (st.nextCheckpoint < rings.length) {
      const target = rings[st.nextCheckpoint];
      const altErr = st.y - target.y;
      const dist = Math.hypot(target.x - st.x, target.z - st.z);
      // Compensation du vent : on vise un point décalé face au flux.
      const wind = zone.wind;
      const airspeed = brake > 0.2 ? 9 : 12;
      const aimX = target.x - ((wind?.x ?? 0) * dist) / airspeed;
      const aimZ = target.z - ((wind?.z ?? 0) * dist) / airspeed;
      const want = Math.atan2(aimX - st.x, aimZ - st.z);
      const turn = Math.max(1.4, 2.4 - dist * 0.02);
      steer = clamp(norm(want - st.yaw) * turn, -1, 1);
      // Trop haut : freine pour perdre de l'altitude ; trop bas : accélère.
      if (altErr > 6) brake = altErr > 16 ? 1 : 0.5;
      else if (altErr < -8) forward = 1;
    } else {
      const dx = land.x - st.x;
      const dz = land.z - st.z;
      const dist = Math.hypot(dx, dz);
      const alt = st.y - (land.y + 0.6);
      const rx = st.x - land.x;
      const rz = st.z - land.z;
      const rr = Math.hypot(rx, rz) || 1;
      const orbitR = land.r * 0.24;
      if (alt > 5) {
        if (dist > land.r * 0.7) {
          // Retour vers la cible : accélère pour ne pas perdre d'altitude.
          const tx = land.x + (rx / rr) * orbitR;
          const tz = land.z + (rz / rr) * orbitR;
          steer = clamp(norm(Math.atan2(tx - st.x, tz - st.z) - st.yaw) * 2.6, -1, 1);
          forward = 1;
          brake = 0;
        } else {
          // Spirale au-dessus de la cible : viser le point tangent du petit cercle.
          const phi = Math.atan2(rx, rz) + 1.15;
          const tx = land.x + Math.sin(phi) * orbitR;
          const tz = land.z + Math.cos(phi) * orbitR;
          steer = clamp(norm(Math.atan2(tx - st.x, tz - st.z) - st.yaw) * 3, -1, 1);
          if (Math.abs(steer) < 0.66) steer = (steer >= 0 ? 1 : -1) * 0.66;
          brake = 1;
        }
      } else {
        // Arrondi final : frein plein, cap compensé du vent.
        const wind = zone.wind;
        const aimX = land.x - ((wind?.x ?? 0) * Math.min(dist, 30)) / 8.6;
        const aimZ = land.z - ((wind?.z ?? 0) * Math.min(dist, 30)) / 8.6;
        steer = clamp(norm(Math.atan2(aimX - st.x, aimZ - st.z) - st.yaw) * 2.8, -1, 1);
        brake = 1;
      }
    }
    stepSport(st, zone, { steer, forward, brake, jump: false }, DT);
  }
  return st;
}

function simGround(kind: 'snowmobile' | 'mountainbike' | 'iceskate', zoneId: string, gatesKey: 'gates' | 'slalomGates' | 'rails', loops: boolean, maxSeconds: number): { st: SportState; passed: number; laps: number } {
  const zone = ZONE_BY_ID[zoneId];
  const st = createSportState(kind, zone);
  const gates = zone[gatesKey]!;
  let passed = 0;
  let laps = 0;
  for (let i = 0; i < 60 * maxSeconds; i++) {
    if (st.nextCheckpoint >= gates.length) {
      if (loops) {
        laps++;
        st.nextCheckpoint = 0;
      } else break;
    }
    const g = gates[st.nextCheckpoint];
    const want = Math.atan2(g.x - st.x, g.z - st.z);
    const err = norm(want - st.yaw);
    const steer = clamp(err * 2.4, -1, 1);
    const d = Math.hypot(g.x - st.x, g.z - st.z);
    const targetSpeed = d < 10 ? 6 : kind === 'iceskate' ? 11 : 14;
    const forward = st.speed < targetSpeed ? 1 : 0;
    const brake = st.speed > targetSpeed + 6 ? 0.5 : 0;
    const ev = stepSport(st, zone, { steer, forward, brake, jump: false }, DT, gates);
    for (const e of ev) if (e.type === 'gate') passed++;
  }
  return { st, passed, laps };
}

function simClimb(): SportState {
  const zone = ZONE_BY_ID['voie-cristaux'];
  const st = createSportState('alpinism', zone);
  for (let i = 0; i < 60 * 130 && st.status !== 'finished'; i++) {
    const hold = zone.holds![Math.min(st.climbIndex, zone.holds!.length - 1)];
    const need = st.climbIndex < zone.holds!.length ? hold.side : 0;
    const rest = st.stamina < 0.32;
    stepSport(st, zone, { steer: need, forward: rest ? 0 : 1, brake: rest ? 1 : 0, jump: false }, DT);
  }
  return st;
}

describe('Disciplines spéciales', () => {
  it('wingsuit : anneaux puis atterrissage réussi', () => {
    const race = simWingsuit(false);
    const land = simWingsuit(true);
    expect(race.status).toBe('landed');
    expect(race.nextCheckpoint).toBe(ZONE_BY_ID['wingsuit-falaise'].rings!.length);
    expect(land.status).toBe('landed');
    expect(land.landAccuracy).toBeGreaterThan(0.45);
  });

  it('parapente : anneaux, thermiques et atterrissage', () => {
    const zone = ZONE_BY_ID['parapente-belvedere'];
    const st = simParaglider();
    expect(st.status).toBe('landed');
    expect(st.nextCheckpoint).toBe(ZONE_BY_ID['parapente-belvedere'].rings!.length);
    expect(st.landAccuracy).toBeGreaterThan(0.45);

    // Cas réel : les 5 anneaux passés, arrivée en spirale freinée (vy ~-5,9 m/s) puis finale
    // au frein sur la cible. Avant le correctif, l'impact ~5,4 m/s dépassait la tolérance 5,2.
    const late = createSportState('paraglider', zone);
    late.status = 'active';
    late.nextCheckpoint = zone.rings!.length;
    const land = zone.landing!;
    late.x = land.x + 12.2;
    late.z = land.z + 11.9;
    late.y = land.y + 33;
    late.yaw = 0;
    late.vx = 0;
    late.vz = 7;
    late.vy = -5.9;
    let lateLanded = false;
    for (let i = 0; i < 60 * 40 && !lateLanded && late.status === 'active'; i++) {
      const dx = land.x - late.x;
      const dz = land.z - late.z;
      const dist = Math.hypot(dx, dz);
      const alt = late.y - (land.y + 0.6);
      const rx = late.x - land.x;
      const rz = late.z - land.z;
      const rr = Math.hypot(rx, rz) || 1;
      const orbitR = land.r * 0.24;
      let steer = 0;
      let brake = 0;
      let forward = 0;
      if (alt > 5) {
        if (dist > land.r * 0.7) {
          const tx = land.x + (rx / rr) * orbitR;
          const tz = land.z + (rz / rr) * orbitR;
          steer = clamp(norm(Math.atan2(tx - late.x, tz - late.z) - late.yaw) * 2.6, -1, 1);
          forward = 1;
        } else {
          const phi = Math.atan2(rx, rz) + 1.15;
          const tx = land.x + Math.sin(phi) * orbitR;
          const tz = land.z + Math.cos(phi) * orbitR;
          steer = clamp(norm(Math.atan2(tx - late.x, tz - late.z) - late.yaw) * 3, -1, 1);
          if (Math.abs(steer) < 0.66) steer = (steer >= 0 ? 1 : -1) * 0.66;
          brake = 1;
        }
      } else {
        const wind = zone.wind;
        const aimX = land.x - ((wind?.x ?? 0) * Math.min(dist, 30)) / 8.6;
        const aimZ = land.z - ((wind?.z ?? 0) * Math.min(dist, 30)) / 8.6;
        steer = clamp(norm(Math.atan2(aimX - late.x, aimZ - late.z) - late.yaw) * 2.8, -1, 1);
        brake = 1;
      }
      const evs = stepSport(late, zone, { steer, forward, brake, jump: false }, DT);
      if (evs.some((e) => e.type === 'land' && e.ok)) lateLanded = true;
    }
    expect(late.status).toBe('landed');
    expect(lateLanded).toBe(true);
    expect(late.landAccuracy).toBeGreaterThan(0.45);

    // Hors de la cible, un contact au sol reste un échec.
    const outside = createSportState('paraglider', zone);
    outside.status = 'active';
    outside.x = zone.landing!.x + 60;
    outside.z = zone.landing!.z;
    outside.y = zone.landing!.y + 14;
    outside.yaw = 0;
    outside.vx = 0;
    outside.vz = 8;
    outside.vy = -4;
    let outsideCrashed = false;
    for (let i = 0; i < 60 * 20 && !outsideCrashed; i++) {
      const evs = stepSport(outside, zone, { steer: 0, forward: 0, brake: 0, jump: false }, DT);
      if (evs.some((e) => e.type === 'crash')) outsideCrashed = true;
    }
    expect(outsideCrashed).toBe(true);
    expect(outside.status).toBe('crashed');
  });

  it('parapente : un thermique porte vraiment et le vent dérive le vol', () => {
    const zone = ZONE_BY_ID['parapente-belvedere'];
    const th = zone.thermals![0];
    // Vol circulaire dans le coeur du thermique : l'altitude doit monter.
    const st = createSportState('paraglider', zone);
    st.status = 'active';
    st.x = th.x;
    st.z = th.z;
    st.y = 900;
    st.vy = -2;
    st.yaw = 0;
    const y0 = st.y;
    let peakVy = -99;
    let peakThermal = 0;
    for (let i = 0; i < 60 * 5; i++) {
      stepSport(st, zone, { steer: 1, forward: 0, brake: 0, jump: false }, DT);
      peakVy = Math.max(peakVy, st.vy);
      peakThermal = Math.max(peakThermal, st.thermal);
    }
    expect(peakThermal).toBeGreaterThan(0.9);
    expect(peakVy).toBeGreaterThan(1.5);
    expect(st.y).toBeGreaterThan(y0 + 2);

    // Sans aucune action, le vent pousse le parapente vers +x (vent d'ouest).
    const w = createSportState('paraglider', zone);
    w.status = 'active';
    w.x = 300;
    w.z = -100;
    w.y = 720;
    w.yaw = 0;
    w.vx = 0;
    w.vz = 12.4;
    for (let i = 0; i < 60 * 2; i++) stepSport(w, zone, { steer: 0, forward: 0, brake: 0, jump: false }, DT);
    expect(w.windX).toBeGreaterThan(1.5);
    expect(w.x).toBeGreaterThan(300 + 3);
  });

  it('motoneige : circuit bouclé et slalom', () => {
    const circuit = simGround('snowmobile', 'circuit-snowmobile', 'gates', true, 100);
    const slalom = simGround('snowmobile', 'circuit-snowmobile', 'slalomGates', false, 60);
    expect(circuit.passed).toBeGreaterThanOrEqual(16);
    expect(slalom.passed).toBe(6);
    expect(circuit.st.speed).toBeGreaterThan(4);
  });

  it('VTT : sentier et rails', () => {
    const trail = simGround('mountainbike', 'vtt-sentier', 'gates', false, 130);
    const rails = simGround('mountainbike', 'vtt-sentier', 'rails', false, 130);
    expect(trail.passed).toBe(6);
    expect(rails.passed).toBe(4);
    expect(trail.st.time).toBeLessThan(110);
  });

  it('patinage : anneau et slalom sur le lac gelé', () => {
    const loop = simGround('iceskate', 'lac-glace', 'gates', true, 90);
    const slalom = simGround('iceskate', 'lac-glace', 'slalomGates', false, 60);
    const zone = ZONE_BY_ID['lac-glace'];
    expect(loop.passed).toBeGreaterThanOrEqual(16);
    expect(slalom.passed).toBe(6);
    expect(Math.abs(loop.st.y - iceHeightAt(loop.st.x, loop.st.z))).toBeLessThan(0.001);
    expect(Math.hypot(loop.st.x - zone.center.x, loop.st.z - zone.center.z)).toBeLessThanOrEqual(36);
  });

  it('alpinisme : 16 prises puis sommet', () => {
    const st = simClimb();
    expect(st.status).toBe('finished');
    expect(st.climbIndex).toBe(16);
    expect(st.time).toBeLessThan(100);
  });

  it('alpinisme : choix de prise (rapide ou sûre) et chute possible', () => {
    const zone = ZONE_BY_ID['voie-cristaux'];
    const holds = zone.holds!;
    const alts = zone.altHolds!;
    expect(alts).toHaveLength(holds.length);

    const runRow = (side: number): { steps: number; stamina: number } => {
      const st = createSportState('alpinism', zone);
      let steps = 0;
      let started = false;
      for (let i = 0; i < 600 && st.climbIndex < 1; i++) {
        stepSport(st, zone, { steer: side, forward: started ? 1 : 1, brake: 0, jump: false }, DT);
        started = true;
        steps++;
      }
      return { steps, stamina: st.stamina };
    };
    const safe = runRow(holds[0].side);
    const fast = runRow(alts[0].side);
    expect(alts[0].side).not.toBe(holds[0].side);
    expect(fast.steps).toBeLessThan(safe.steps);
    expect(fast.stamina).toBeLessThan(safe.stamina);

    // Mauvais côté : la main glisse, la corde amortit la chute deux prises plus bas.
    const miss = createSportState('alpinism', zone);
    miss.status = 'active';
    miss.climbIndex = 6;
    miss.climbProgress = 0;
    miss.y = zone.baseY! + Math.max(0, holds[6].y - 1.35);
    const wrong = [holds[6].side, alts[6].side].includes(1) ? -1 : 1;
    stepSport(miss, zone, { steer: wrong, forward: 1, brake: 0, jump: false }, DT);
    expect(miss.status).toBe('falling');
    let slip = 0;
    for (let i = 0; i < 240 && statusOf(miss) === 'falling'; i++) {
      for (const e of stepSport(miss, zone, { steer: 0, forward: 0, brake: 0, jump: false }, DT)) if (e.type === 'slip') slip++;
    }
    expect(slip).toBe(1);
    expect(miss.status).toBe('active');
    expect(miss.climbIndex).toBe(4);

    // Endurance épuisée : chute jusqu'au sol et événement crash.
    const fall = createSportState('alpinism', zone);
    fall.status = 'active';
    fall.climbIndex = 3;
    fall.stamina = 0.002;
    fall.x = holds[3].x;
    fall.z = holds[3].z;
    fall.y = zone.baseY! + Math.max(0, holds[3].y - 1.35);
    let crashed = 0;
    for (let i = 0; i < 60 * 12 && statusOf(fall) !== 'crashed'; i++) {
      for (const e of stepSport(fall, zone, { steer: holds[3].side, forward: 1, brake: 0, jump: false }, DT)) if (e.type === 'crash') crashed++;
    }
    expect(fall.status).toBe('crashed');
    expect(crashed).toBe(1);
  });

  it('activités : 21 défis, médailles, séries et classement local', () => {
    expect(ACTIVITIES.length).toBe(21);
    expect(ZONES.length).toBe(7);
    for (const a of ACTIVITIES) {
      expect(a.timeLimit).toBeGreaterThanOrEqual(0);
      if (a.kind !== 'descent') expect(a.timeLimit).toBeGreaterThan(0);
      expect(a.rewardXp).toBeGreaterThan(0);
      expect(medalFor(a, { time: a.thresholds.silver, score: a.thresholds.silver, completed: false })).toBeNull();
    }
    const descente = ACTIVITIES.find((a) => a.id === 'alpine-descente')!;
    expect(medalFor(descente, { time: 120, score: 0, completed: true })).toBeNull();
    expect(medalFor(descente, { time: 94, score: 0, completed: true })).toBe('bronze');
    expect(medalFor(descente, { time: 70, score: 0, completed: true })).toBe('silver');
    expect(medalFor(descente, { time: 55, score: 0, completed: true })).toBe('gold');
    const lb = localLeaderboard(descente, { time: 65, score: 0, completed: true });
    expect(lb.rank).toBe(1);
    expect(lb.entries.filter((e) => e.isPlayer)).toHaveLength(1);
    expect(seriesDone({ id: 'x', discipline: 'alpine', tier: 1, title: '', description: '', need: 'silver-one', rewardXp: 0, rewardCredits: 0 }, { completed: 1, total: 3, bestMedal: 'silver' })).toBe(true);
  });
});
