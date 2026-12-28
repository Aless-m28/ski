import { describe, expect, it } from 'vitest';
import { ACTIVITIES, ZONE_BY_ID, ZONES, iceHeightAt, localLeaderboard, medalFor, seriesDone } from '../src/game/activities';
import { createSportState, stepSport, type SportState } from '../src/game/sports';

const DT = 1 / 60;
const norm = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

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
    if (st.nextCheckpoint < rings.length) {
      const target = rings[st.nextCheckpoint];
      const want = Math.atan2(target.x - st.x, target.z - st.z);
      steer = clamp(norm(want - st.yaw) * 1.8, -1, 1);
      brake = 0;
    } else {
      const dx = land.x - st.x;
      const dz = land.z - st.z;
      const dist = Math.hypot(dx, dz);
      const alt = st.y - (land.y + 0.6);
      const want = Math.atan2(dx, dz);
      if (dist > land.r * 0.65) {
        steer = clamp(norm(want - st.yaw) * 2.2, -1, 1);
        brake = alt > 25 ? 0 : 0.45;
      } else if (alt > 4) {
        steer = 1;
        brake = 1;
      } else {
        steer = clamp(norm(want - st.yaw) * 2.5, -1, 1);
        brake = 1;
      }
    }
    stepSport(st, zone, { steer, forward: 0, brake, jump: false }, DT);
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
    const st = simParaglider();
    expect(st.status).toBe('landed');
    expect(st.nextCheckpoint).toBe(ZONE_BY_ID['parapente-belvedere'].rings!.length);
    expect(st.landAccuracy).toBeGreaterThan(0.45);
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
