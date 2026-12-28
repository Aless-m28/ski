import { describe, expect, it } from 'vitest';
import {
  NEUTRAL_INPUT,
  SkiPhysics,
  createSkierState,
  restartRun,
  respawnOnTrail,
  type PhysicsEvent,
  type PhysicsInput,
  type SkiWorld,
} from '../src/game/physics';
import { WORLD, clamp, heightAt, trailCenterX, trailYaw } from '../src/game/terrain';
import { SNOWPARK, snowparkHeightAt } from '../src/game/activities';

const DT = 1 / 120;

/** Monde de test : plan incliné régulier, piste rectiligne centrée en x = 0. */
function planeWorld(slope = 0.3): SkiWorld {
  return {
    heightAt: (_x, z) => -slope * z,
    trailCenterX: () => 0,
    trailYaw: () => 0,
    trailDistance: (x) => Math.abs(x) - 30,
    trailHalfWidth: 30,
    playerStartZ: 0,
    finishZ: 1000,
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
  for (let i = 0; i < steps; i++) {
    events.push(...physics.step(state, { ...NEUTRAL_INPUT, ...input }, DT));
  }
  return events;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

describe('Physique du ski', () => {
  it('reste immobile au départ tant que le skieur ne pousse pas', () => {
    const physics = new SkiPhysics(planeWorld());
    const state = createSkierState(physics.world);
    run(physics, state, {}, 1.5);
    expect(state.status).toBe('ready');
    expect(state.z).toBe(0);
    expect(state.speed).toBe(0);
  });

  it('accélère sous l’effet de la pente après l’impulsion', () => {
    const physics = new SkiPhysics(planeWorld(0.3));
    const state = createSkierState(physics.world);
    const events = run(physics, state, { forward: 1 }, 3);
    expect(events.some((e) => e.type === 'start')).toBe(true);
    expect(state.status).toBe('skiing');
    expect(state.z).toBeGreaterThan(12);
    expect(state.speed).toBeGreaterThan(5);
    expect(state.speed).toBeLessThan(35);
    expect(state.speed * 3.6).toBeCloseTo(state.speed * 3.6, 5);
    expect(state.maxSpeed).toBeGreaterThan(state.speed * 3.6 - 0.5);
  });

  it('va plus vite en recherche de vitesse qu’en position redressée', () => {
    const make = (forward: number): number => {
      const physics = new SkiPhysics(planeWorld(0.32));
      const state = createSkierState(physics.world);
      run(physics, state, { forward: 1 }, 1);
      run(physics, state, { forward }, 6);
      return state.speed;
    };
    const upright = make(0);
    const tucked = make(1);
    expect(tucked).toBeGreaterThan(upright + 1.3);
    expect(tucked * 3.6).toBeGreaterThan(65);
    expect(tucked * 3.6).toBeLessThan(140);
  });

  it('tourne à droite avec la carre et aligne la vitesse sur la trajectoire', () => {
    const physics = new SkiPhysics(planeWorld(0.28));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 3);
    const speedBefore = state.speed;
    run(physics, state, { forward: 1, steer: 1 }, 0.7);
    const yawAfterRight = state.yaw;
    expect(yawAfterRight).toBeGreaterThan(0.6);
    expect(state.x).toBeGreaterThan(1.0);
    expect(state.speed).toBeGreaterThan(speedBefore * 0.85);
    expect(state.slip).toBeLessThan(0.5);
    expect(state.edge).toBeGreaterThan(0.6);
    expect(state.status).toBe('skiing');
    run(physics, state, { forward: 1, steer: -1 }, 0.6);
    expect(state.yaw).toBeLessThan(yawAfterRight);
  });

  it('freine fortement skis en chasse-neige', () => {
    const physics = new SkiPhysics(planeWorld(0.3));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 4);
    const speedBefore = state.speed;
    run(physics, state, { brake: 1 }, 1.2);
    expect(state.speed).toBeLessThan(speedBefore * 0.55);
    expect(state.brakeAmount).toBeGreaterThan(0.85);
    run(physics, state, { brake: 1 }, 1.2);
    expect(state.speed).toBeLessThan(1.2);
  });

  it('ralentit en poudreuse hors-piste', () => {
    const physics = new SkiPhysics(planeWorld(0.32));
    const onTrail = createSkierState(physics.world);
    run(physics, onTrail, { forward: 1 }, 6);
    const offTrail = createSkierState(physics.world);
    offTrail.x = 70;
    run(physics, offTrail, { forward: 1 }, 6);
    expect(offTrail.offTrail).toBe(true);
    expect(offTrail.speed).toBeLessThan(onTrail.speed - 1.5);
  });

  it('saute, reste en l’air puis atterrit proprement', () => {
    const physics = new SkiPhysics(planeWorld(0.3));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 3);
    const events: PhysicsEvent[] = [];
    events.push(...physics.step(state, { ...NEUTRAL_INPUT, forward: 1, jump: true }, DT));
    expect(events.some((e) => e.type === 'jump')).toBe(true);
    expect(state.status).toBe('airborne');
    expect(state.vy).toBeGreaterThan(5);
    let landed = false;
    for (let i = 0; i < 1200 && !landed; i++) {
      const evs = physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT);
      for (const e of evs) {
        events.push(e);
        if (e.type === 'land') {
          landed = true;
          expect(e.impact).toBeGreaterThan(2);
          expect(e.airTime).toBeGreaterThan(0.5);
        }
      }
    }
    expect(landed).toBe(true);
    expect(state.status).toBe('skiing');
    expect(state.crashes).toBe(0);
    expect(state.lastImpact).toBeGreaterThan(2);
  });

  it('permet un 360 en l’air puis le valide à l’atterrissage', () => {
    const physics = new SkiPhysics(planeWorld(0.33));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 5);
    physics.step(state, { ...NEUTRAL_INPUT, forward: 1, jump: true }, DT);
    const events: PhysicsEvent[] = [];
    for (let i = 0; i < 1500; i++) {
      const evs = physics.step(state, { ...NEUTRAL_INPUT, forward: 1, steer: 1 }, DT);
      events.push(...evs);
      if (state.status !== 'airborne') break;
    }
    const trick = events.find((e) => e.type === 'trick');
    const land = events.find((e) => e.type === 'land');
    expect(trick).toBeDefined();
    expect(land).toBeDefined();
    if (land && land.type === 'land') {
      expect(land.turns).toBeGreaterThanOrEqual(1);
    }
    expect(state.status).toBe('skiing');
  });

  it('chute en dérapage critique (frein + virage à vitesse élevée), puis se relève', () => {
    const physics = new SkiPhysics(planeWorld(0.34));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 6);
    expect(state.speed).toBeGreaterThan(11);
    const events: PhysicsEvent[] = [];
    let crashed = false;
    for (let i = 0; i < 360 && !crashed; i++) {
      const evs = physics.step(state, { steer: 1, forward: 0, brake: 1, jump: false }, DT);
      events.push(...evs);
      crashed = evs.some((e) => e.type === 'crash');
    }
    expect(crashed).toBe(true);
    expect(state.status).toBe('crashed');
    expect(state.crashes).toBe(1);
    expect(events.find((e) => e.type === 'crash')).toMatchObject({ cause: 'slip' });

    let recovered = false;
    for (let i = 0; i < 400 && !recovered; i++) {
      const evs = physics.step(state, NEUTRAL_INPUT, DT);
      if (evs.some((e) => e.type === 'recover')) {
        recovered = true;
        expect(state.status).toBe('skiing');
        expect(state.speed).toBe(0);
        expect(state.crashTime).toBe(0);
        expect(Math.abs(state.yaw)).toBeLessThan(0.01);
      }
    }
    expect(recovered).toBe(true);
    expect(state.status).toBe('skiing');
  });

  it('se relève immédiatement avec Saut après une chute', () => {
    const physics = new SkiPhysics(planeWorld(0.3));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 2);
    expect(physics.crashSkier(state, 1, 'obstacle')).toMatchObject({ type: 'crash', cause: 'obstacle' });
    expect(physics.crashSkier(state, 1, 'obstacle')).toBeNull();
    run(physics, state, {}, 0.1);
    const early = physics.step(state, { ...NEUTRAL_INPUT, jump: true }, DT);
    expect(early.some((e) => e.type === 'recover')).toBe(false);
    run(physics, state, {}, 0.3);
    const rec = physics.step(state, { ...NEUTRAL_INPUT, jump: true }, DT);
    expect(rec.some((e) => e.type === 'recover')).toBe(true);
    expect(state.status).toBe('skiing');
  });

  it('rate un atterrissage latéral et compte la chute', () => {
    const physics = new SkiPhysics(planeWorld(0.25));
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 4);
    physics.step(state, { ...NEUTRAL_INPUT, forward: 1, jump: true }, DT);
    // Fait un demi-tour en l'air : réception à l'envers.
    const stopSpin = (0.5 * Math.PI) / 3.45;
    run(physics, state, { steer: 1, forward: 1 }, stopSpin);
    const events: PhysicsEvent[] = [];
    for (let i = 0; i < 600 && state.status === 'airborne'; i++) {
      events.push(...physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT));
    }
    expect(events.find((e) => e.type === 'crash')).toMatchObject({ type: 'crash', cause: 'landing' });
    expect(state.status).toBe('crashed');
    expect(state.crashes).toBe(1);
  });

  it('détecte la ligne d’arrivée et fige la descente', () => {
    const world = { ...planeWorld(0.35), finishZ: 70 };
    const physics = new SkiPhysics(world);
    const state = createSkierState(physics.world);
    const events: PhysicsEvent[] = [];
    for (let i = 0; i < 3000 && state.status !== 'finished'; i++) {
      events.push(...physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT));
    }
    const finish = events.find((e) => e.type === 'finish');
    expect(finish).toBeDefined();
    expect(state.status).toBe('finished');
    expect(state.finished).toBe(true);
    expect(state.z).toBeGreaterThanOrEqual(70);
    if (finish && finish.type === 'finish') {
      expect(finish.time).toBeGreaterThan(1);
      expect(finish.maxSpeed).toBeGreaterThan(40);
    }
    const after = events.length;
    physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT);
    expect(events.length).toBe(after);
  });

  it('ramène sur la piste hors des limites et après un repli', () => {
    const physics = new SkiPhysics(planeWorld());
    const state = createSkierState(physics.world);
    run(physics, state, { forward: 1 }, 1);
    state.x = 401;
    const evs = physics.step(state, { ...NEUTRAL_INPUT, forward: 1 }, DT);
    expect(evs.some((e) => e.type === 'reset')).toBe(true);
    expect(state.x).toBe(0);
    expect(state.status).toBe('skiing');

    state.x = 12;
    state.z = 140;
    respawnOnTrail(state, physics.world);
    expect(state.x).toBe(0);
    expect(state.z).toBe(140);
    expect(state.speed).toBe(0);
    restartRun(state, physics.world);
    expect(state.status).toBe('ready');
    expect(state.runTime).toBe(0);
    expect(state.crashes).toBe(0);
  });

  it('ne produit jamais de NaN ni de vitesse absurde', () => {
    const physics = new SkiPhysics(planeWorld(0.45));
    const state = createSkierState(physics.world);
    let seed = 7;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 2400; i++) {
      const input: PhysicsInput = {
        steer: rand() * 2 - 1,
        forward: rand() < 0.7 ? 1 : 0,
        brake: rand() < 0.15 ? 1 : 0,
        jump: rand() < 0.02,
      };
      physics.step(state, input, DT);
      expect(Number.isFinite(state.x)).toBe(true);
      expect(Number.isFinite(state.y)).toBe(true);
      expect(Number.isFinite(state.z)).toBe(true);
      expect(Number.isFinite(state.yaw)).toBe(true);
      expect(Number.isFinite(state.speed)).toBe(true);
      expect(state.speed).toBeLessThanOrEqual(46.01);
    }
  });
});

describe('Snowpark des Arolles', () => {
  it('halfpipe : sol plat dans la largeur et murs symétriques', () => {
    const { cx, cz, wallEdge } = SNOWPARK;
    expect(snowparkHeightAt(cx - 4, cz)).toBeCloseTo(snowparkHeightAt(cx + 4, cz), 5);
    expect(snowparkHeightAt(cx - wallEdge, cz + 10)).toBeCloseTo(snowparkHeightAt(cx + wallEdge, cz + 10), 5);
    expect(snowparkHeightAt(cx + wallEdge, cz + 10)).toBeGreaterThan(snowparkHeightAt(cx + 4, cz + 10) + 2);
    // Hors de l'emprise, le relief naturel est inchangé.
    expect(snowparkHeightAt(cx, cz - 70)).toBeCloseTo(heightAt(cx, cz - 70), 5);
  });

  it('décolle sur un kicker et valide un 360 snowboard sans chute', () => {
    const world: SkiWorld = {
      ...planeWorld(0.3),
      trailCenterX: () => SNOWPARK.cx,
      trailDistance: () => -10,
      trailHalfWidth: 60,
      isOutOfBounds: () => false,
    };
    const physics = new SkiPhysics(world);
    physics.setDiscipline('snowboard');
    physics.setGroundOverride(snowparkHeightAt);
    const state = createSkierState(world);
    state.x = SNOWPARK.cx;
    state.z = SNOWPARK.cz - 50;
    state.y = snowparkHeightAt(state.x, state.z);
    state.yaw = 0;
    state.status = 'ready';
    let jumped = false;
    let trick = false;
    let landed: Extract<PhysicsEvent, { type: 'land' }> | null = null;
    let crashed = false;
    for (let i = 0; i < 1400 && !(trick && landed); i++) {
      const dx = state.x - SNOWPARK.cx;
      const steer = (state.status as string) === 'airborne' ? 1 : Math.abs(dx) > 0.35 ? (dx > 0 ? -0.3 : 0.3) : 0;
      const evs = physics.step(state, { ...NEUTRAL_INPUT, forward: 1, steer }, DT);
      for (const e of evs) {
        if (e.type === 'jump') jumped = true;
        if (e.type === 'trick') trick = true;
        if (e.type === 'crash') crashed = true;
        if (e.type === 'land' && e.turns >= 1) landed = e;
      }
      if (state.z > SNOWPARK.cz + 30) break;
    }
    expect(jumped).toBe(true);
    expect(trick).toBe(true);
    expect(landed).not.toBeNull();
    expect(crashed).toBe(false);
    expect(state.status).toBe('skiing');
  });
});

describe('Descente réelle sur la Combe du Chamois', () => {
  it('se termine en pilotant le long de la piste, avec une vitesse crédible', () => {
    const physics = new SkiPhysics();
    const state = createSkierState();
    expect(state.y).toBeGreaterThan(600);
    let finish: Extract<PhysicsEvent, { type: 'finish' }> | null = null;
    let crashed = 0;
    const maxSteps = 120 * 100;
    for (let i = 0; i < maxSteps && state.status !== 'finished'; i++) {
      // Pilote automatique : viser le centre de la piste 28 m devant.
      const aheadZ = Math.min(WORLD.finishZ + 20, state.z + 28);
      const targetX = trailCenterX(aheadZ);
      const rawYaw = trailYaw(state.z);
      const baseYaw = Math.atan2(targetX - state.x, Math.max(4, aheadZ - state.z));
      const desired = clamp(baseYaw + rawYaw * 0.35, -Math.PI, Math.PI);
      const err = wrapAngle(desired - state.yaw);
      const steer = clamp(err * 2.1, -1, 1);
      const forward = Math.abs(err) < 0.55 ? 1 : 0.55;
      const brake = Math.abs(err) > 1.0 && state.speed > 9 ? 0.5 : 0;
      const evs = physics.step(state, { steer, forward, brake, jump: false }, DT);
      for (const ev of evs) {
        if (ev.type === 'crash') crashed++;
        if (ev.type === 'finish') finish = ev;
      }
      if (evs.some((e) => e.type === 'reset')) {
        // Le pilote automatique ne doit pas sortir du domaine.
        break;
      }
    }
    expect(state.status).toBe('finished');
    expect(finish).not.toBeNull();
    expect(crashed).toBe(0);
    if (finish) {
      const f: Extract<PhysicsEvent, { type: 'finish' }> = finish;
      expect(f.time).toBeGreaterThan(25);
      expect(f.time).toBeLessThan(100);
      expect(f.maxSpeed).toBeGreaterThan(60);
      expect(f.maxSpeed).toBeLessThan(145);
    }
  });

  it('reste stable en ligne droite sur la piste réelle', () => {
    const physics = new SkiPhysics();
    const state = createSkierState();
    const events: PhysicsEvent[] = [];
    for (let i = 0; i < 120 * 6; i++) {
      events.push(...physics.step(state, { ...NEUTRAL_INPUT, forward: 1, steer: 0 }, DT));
    }
    expect(state.status).toBe('skiing');
    expect(state.speed * 3.6).toBeGreaterThan(45);
    expect(state.speed * 3.6).toBeLessThan(140);
    expect(events.some((e) => e.type === 'crash')).toBe(false);
  });
});
