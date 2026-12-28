import { describe, expect, it } from 'vitest';
import {
  DISCIPLINES,
  DISCIPLINE_ORDER,
  getDiscipline,
  isDisciplineId,
  isSnowDiscipline,
  isSpecialDiscipline,
  nextDiscipline,
  type DisciplineId,
} from '../src/game/disciplines';
import {
  NEUTRAL_INPUT,
  SkiPhysics,
  createSkierState,
  type PhysicsEvent,
  type PhysicsInput,
  type SkiWorld,
} from '../src/game/physics';
import { weatherModifiers } from '../src/game/weather';

const DT = 1 / 120;

function planeWorld(slope = 0.3, finishZ = 1000): SkiWorld {
  return {
    heightAt: (_x, z) => -slope * z,
    trailCenterX: () => 0,
    trailYaw: () => 0,
    trailDistance: (x) => Math.abs(x) - 30,
    trailHalfWidth: 30,
    playerStartZ: 0,
    finishZ,
    startYaw: 0,
    isOutOfBounds: (x, z) => Math.abs(x) > 400 || z > 1300 || z < -120,
  };
}

function run(
  physics: SkiPhysics,
  state: ReturnType<typeof createSkierState>,
  input: Partial<PhysicsInput>,
  seconds: number,
): PhysicsEvent[] {
  const events: PhysicsEvent[] = [];
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) events.push(...physics.step(state, { ...NEUTRAL_INPUT, ...input }, DT));
  return events;
}

function speedAfter(disc: DisciplineId, seconds = 9, slope = 0.3): number {
  const physics = new SkiPhysics(planeWorld(slope));
  physics.setDiscipline(disc);
  const state = createSkierState(physics.world);
  run(physics, state, { forward: 1 }, seconds);
  return state.speed;
}

function brakeResult(disc: DisciplineId): number {
  const physics = new SkiPhysics(planeWorld(0.12));
  physics.setDiscipline(disc);
  const state = createSkierState(physics.world);
  run(physics, state, { forward: 1 }, 7);
  const before = state.speed;
  expect(before).toBeGreaterThan(8);
  run(physics, state, { brake: 1 }, 0.9);
  return state.speed;
}

describe('Disciplines', () => {
  it('propose 9 disciplines avec équipement et physique propres', () => {
    expect(DISCIPLINE_ORDER).toEqual(['alpine', 'snowboard', 'sled', 'wingsuit', 'paraglider', 'snowmobile', 'mountainbike', 'iceskate', 'alpinism']);
    expect(nextDiscipline('alpine')).toBe('snowboard');
    expect(nextDiscipline('snowboard')).toBe('sled');
    expect(nextDiscipline('sled')).toBe('wingsuit');
    expect(nextDiscipline('alpinism')).toBe('alpine');
    expect(DISCIPLINES.alpine.equipment).toBe('skis');
    expect(DISCIPLINES.snowboard.equipment).toBe('snowboard');
    expect(DISCIPLINES.sled.equipment).toBe('sled');
    expect(DISCIPLINES.wingsuit.equipment).toBe('wingsuit');
    expect(DISCIPLINES.paraglider.equipment).toBe('paraglider');
    expect(DISCIPLINES.snowmobile.equipment).toBe('snowmobile');
    expect(DISCIPLINES.mountainbike.equipment).toBe('bike');
    expect(DISCIPLINES.iceskate.equipment).toBe('skates');
    expect(DISCIPLINES.alpinism.equipment).toBe('climbing');
    expect(new Set(DISCIPLINE_ORDER.map((id) => DISCIPLINES[id].equipment)).size).toBe(9);
    expect(new Set(DISCIPLINE_ORDER.map((id) => DISCIPLINES[id].label)).size).toBe(9);
    // Les disciplines de neige restent libres, les 6 autres exigent leur zone.
    expect(DISCIPLINE_ORDER.filter((id) => isSnowDiscipline(id))).toEqual(['alpine', 'snowboard', 'sled']);
    expect(DISCIPLINE_ORDER.filter((id) => isSpecialDiscipline(id)).length).toBe(6);
    for (const id of ['wingsuit', 'paraglider', 'snowmobile', 'mountainbike', 'iceskate', 'alpinism'] as DisciplineId[]) {
      expect(DISCIPLINES[id].zoneId).toBeTruthy();
      expect(isSpecialDiscipline(id)).toBe(true);
    }
    expect(DISCIPLINES.alpine.zoneId).toBeNull();
    expect(DISCIPLINES.sled.zoneId).toBeNull();
    expect(isDisciplineId('alpine')).toBe(true);
    expect(isDisciplineId('monoski')).toBe(false);
    expect(getDiscipline('inconnue').id).toBe('alpine');
    expect(getDiscipline('sled').id).toBe('sled');

    // Le ski alpin garde exactement les réglages du Lot 1.
    const a = DISCIPLINES.alpine.physics;
    expect(a.turnMul).toBe(1);
    expect(a.gripMul).toBe(1);
    expect(a.brakeMul).toBe(1);
    expect(a.dragMul).toBe(1);
    expect(a.rollFrictionMul).toBe(1);
    expect(a.jumpMul).toBe(1);
    expect(a.maxSpeedMul).toBe(1);
    expect(a.slipThreshold).toBeCloseTo(0.92, 5);

    // Snowboard : plus de grip, moins de frein, meilleur hors-piste.
    expect(DISCIPLINES.snowboard.physics.gripMul).toBeGreaterThan(1);
    expect(DISCIPLINES.snowboard.physics.brakeMul).toBeLessThan(1);
    expect(DISCIPLINES.snowboard.physics.offTrailDragMul).toBeLessThan(1);
    expect(DISCIPLINES.snowboard.physics.slipThreshold).toBeGreaterThan(a.slipThreshold);
    // Luge : plus rapide, braque moins, freine plus fort, pas de figure.
    expect(DISCIPLINES.sled.physics.maxSpeedMul).toBeGreaterThan(1);
    expect(DISCIPLINES.sled.physics.turnMul).toBeLessThan(a.turnMul);
    expect(DISCIPLINES.sled.physics.brakeMul).toBeGreaterThan(1);
    expect(DISCIPLINES.sled.physics.canTrick).toBe(false);
    expect(DISCIPLINES.snowboard.physics.canTrick).toBe(true);
    expect(DISCIPLINES.alpine.physics.canTrick).toBe(true);
  });

  it('change de discipline instantanément et revient au comportement alpin à l’identique', () => {
    const physics = new SkiPhysics(planeWorld());
    physics.setDiscipline('snowboard');
    expect(physics.getDiscipline().id).toBe('snowboard');
    physics.setDiscipline('sled');
    expect(physics.getDiscipline().id).toBe('sled');
    physics.setDiscipline('alpine');
    expect(physics.getDiscipline().id).toBe('alpine');
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 9);
    expect(state.speed).toBeCloseTo(speedAfter('alpine', 9), 6);
  });

  it('donne des vitesses différentes : luge plus rapide, snowboard plus lent que le ski', () => {
    const ski = speedAfter('alpine', 9);
    const board = speedAfter('snowboard', 9);
    const sled = speedAfter('sled', 9);
    expect(ski).toBeGreaterThan(10);
    expect(ski).toBeLessThanOrEqual(46.01);
    expect(board).toBeLessThan(ski);
    expect(sled).toBeGreaterThan(ski);
    expect(sled).toBeLessThanOrEqual(46 * 1.1 + 0.01);
  });

  it('freine plus fort en luge et moins fort en snowboard', () => {
    const ski = brakeResult('alpine');
    const board = brakeResult('snowboard');
    const sled = brakeResult('sled');
    expect(board).toBeGreaterThan(ski);
    expect(sled).toBeLessThan(ski);
  });

  it('reste stable sur les trois disciplines de neige en virage et en saut', () => {
    for (const disc of ['alpine', 'snowboard', 'sled'] as DisciplineId[]) {
      const physics = new SkiPhysics(planeWorld(0.3));
      physics.setDiscipline(disc);
      const state = createSkierState(physics.world);
      run(physics, state, { forward: 1 }, 4);
      const yaw0 = state.yaw;
      run(physics, state, { forward: 1, steer: 1 }, 0.6);
      expect(state.yaw).toBeGreaterThan(yaw0);
      expect(Number.isFinite(state.speed)).toBe(true);
      expect(state.speed).toBeLessThanOrEqual(46 * 1.1 + 0.01);
      run(physics, state, { forward: 1 }, 0.5);

      const jumpPhysics = new SkiPhysics(planeWorld(0.3));
      jumpPhysics.setDiscipline(disc);
      const jumper = createSkierState(jumpPhysics.world);
      run(jumpPhysics, jumper, { forward: 1 }, 4);
      const jumpEvents = jumpPhysics.step(jumper, { ...NEUTRAL_INPUT, forward: 1, jump: true }, DT);
      expect(jumpEvents.some((e) => e.type === 'jump')).toBe(true);
      expect(jumper.status).toBe('airborne');
      let landed = false;
      for (let i = 0; i < 1400 && !landed; i++) {
        const evs = jumpPhysics.step(jumper, { ...NEUTRAL_INPUT, forward: 1 }, DT);
        if (evs.some((e) => e.type === 'land')) landed = true;
      }
      expect(landed).toBe(true);
    }
  });

  it('applique la météo à la glisse sans toucher au ski alpin par temps clair', () => {
    const make = (weather: 'clear' | 'snow' | 'storm'): number => {
      const physics = new SkiPhysics(planeWorld(0.3));
      physics.setDiscipline('alpine');
      physics.setConditions(weatherModifiers(weather));
      const state = createSkierState(physics.world);
      run(physics, state, { forward: 1 }, 9);
      return state.speed;
    };
    const clear = make('clear');
    const snow = make('snow');
    const storm = make('storm');
    expect(clear).toBeCloseTo(speedAfter('alpine', 9), 5);
    expect(snow).toBeLessThan(clear);
    expect(storm).toBeLessThan(snow);

    // La sonde de piste pilote l'état hors-piste.
    const physics = new SkiPhysics(planeWorld(0.3));
    physics.setTrailProbe(() => true);
    const state = createSkierState(physics.world);
    state.x = 80;
    state.status = 'skiing';
    state.vx = 0;
    state.vz = 8;
    physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT);
    expect(state.offTrail).toBe(false);
    physics.setTrailProbe(() => false);
    physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT);
    expect(state.offTrail).toBe(true);

    // La ligne d'arrivée peut être désactivée pour les autres pistes.
    const finishWorld = planeWorld(0.3, 30);
    const finishPhysics = new SkiPhysics(finishWorld);
    finishPhysics.setFinishEnabled(false);
    const runner = createSkierState(finishWorld);
    const noFinish = run(finishPhysics, runner, { forward: 1 }, 7);
    expect(noFinish.some((e) => e.type === 'finish')).toBe(false);
    expect(runner.status).toBe('skiing');
    expect(runner.z).toBeGreaterThan(30);
    finishPhysics.setFinishEnabled(true);
    const evs = finishPhysics.step(runner, { ...NEUTRAL_INPUT, forward: 1 }, DT);
    expect(evs.some((e) => e.type === 'finish')).toBe(true);
    expect(runner.status).toBe('finished');
  });
});
