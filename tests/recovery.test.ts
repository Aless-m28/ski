import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, type Controller, type PlayerInput, type StepContext } from '../src/disciplines/types';
import type { TerrainLike, Vec3 } from '../src/physics/Terrain';
import type { CollisionProbe } from '../src/physics/SkiPhysics';
import { SkiPhysics, createSkiState, NO_INPUT as SKI_NO_INPUT, PHYS } from '../src/physics/SkiPhysics';
import { SnowboardPhysics, BOARD } from '../src/disciplines/SnowboardPhysics';
import { SledPhysics, SLED } from '../src/disciplines/SledPhysics';
import { SnowmobilePhysics, MOTO } from '../src/disciplines/SnowmobilePhysics';
import { WingsuitPhysics, WING } from '../src/disciplines/WingsuitPhysics';
import { ParagliderPhysics, PG } from '../src/disciplines/ParagliderPhysics';

const DT = 1 / 60;

/** Pente plane (deg) qui descend vers +z. */
class Slope implements TerrainLike {
  private readonly tanA: number;
  constructor(deg: number) {
    this.tanA = Math.tan((deg * Math.PI) / 180);
  }
  heightAt(_x: number, z: number): number {
    return -this.tanA * z;
  }
  normalAt(_x: number, _z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    const inv = 1 / Math.hypot(1, this.tanA);
    out.x = 0;
    out.y = inv;
    out.z = this.tanA * inv;
    return out;
  }
}

/** Falaise : plateau pour z <= 0, puis chute de `drop` metres. */
class Cliff implements TerrainLike {
  constructor(readonly drop = 90) {}
  heightAt(_x: number, z: number): number {
    if (z <= 0) return 1000;
    return 1000 - this.drop - 0.3 * z;
  }
  normalAt(_x: number, z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    if (z <= 0) {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return out;
    }
    const inv = 1 / Math.hypot(1, 0.3);
    out.x = 0;
    out.y = inv;
    out.z = 0.3 * inv;
    return out;
  }
}

/** Mur de rochers en travers de la pente (z de 3,6 a 4,8 m, |x| < 0,8 m). */
function wallProbe(isArmed: () => boolean): CollisionProbe {
  return (x, z) => (isArmed() && Math.abs(x) < 0.8 && z > 3.6 && z < 4.8 ? { kind: 'rock', x: 0, z: 4.0, r: 0.5, label: 'Rocher' } : null);
}

function makeCtx(terrain: TerrainLike, o: { probe?: CollisionProbe | null; landingRadiusAt?: (x: number, z: number) => number } = {}): StepContext {
  return {
    terrain,
    snow: 'packed',
    probe: o.probe ?? null,
    airAt: () => false,
    landingRadiusAt: o.landingRadiusAt ?? (() => 0),
  };
}

function run(ctrl: Controller<unknown>, input: Partial<PlayerInput>, seconds: number, ctx: StepContext): void {
  const full: PlayerInput = { ...NEUTRAL_INPUT, ...input };
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) ctrl.step(full, DT, ctx);
}

function runUntil(ctrl: Controller<unknown>, input: Partial<PlayerInput>, ctx: StepContext, maxSeconds: number, stop: () => boolean): void {
  const full: PlayerInput = { ...NEUTRAL_INPUT, ...input };
  const n = Math.round(maxSeconds / DT);
  for (let i = 0; i < n && !stop(); i++) ctrl.step(full, DT, ctx);
}

const posOf = (ctrl: Controller<unknown>): { x: number; y: number; z: number } => (ctrl.state as { pos: { x: number; y: number; z: number } }).pos;
const modeOf = (ctrl: Controller<unknown>): string => (ctrl.state as { mode: string }).mode;

describe('Delais de releve : R et releve automatique courts sur tous les vehicules', () => {
  it('R agit en moins de 0,3 s et le releve automatique en 2,5 s au plus', () => {
    for (const d of [PHYS.recoverDelay, BOARD.recoverDelay, SLED.recoverDelay, MOTO.crashDelay, WING.crashDelay, PG.crashDelay]) {
      expect(d).toBeLessThanOrEqual(0.3);
    }
    for (const a of [PHYS.autoRecover, BOARD.autoRecover, SLED.autoRecover, MOTO.crashAuto, WING.crashAuto, PG.crashAuto]) {
      expect(a).toBeLessThanOrEqual(2.5);
    }
  });
});

describe('Releve contre un obstacle : R degage le vehicule vers le bas de la pente', () => {
  it('ski : chute contre le mur, R releve en moins d une seconde et recule de plus d un metre', () => {
    const t = new Slope(16);
    const sim = new SkiPhysics(t, wallProbe(() => true));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    for (let i = 0; i < 600 && s.mode !== 'crashed'; i++) sim.step(s, SKI_NO_INPUT, DT, 'packed');
    expect(s.mode).toBe('crashed');
    const crashZ = s.pos.z;
    for (let i = 0; i < Math.round(1.0 / DT); i++) sim.step(s, { ...SKI_NO_INPUT, recover: true }, DT, 'packed');
    expect(s.mode).not.toBe('crashed');
    expect(s.pos.z - crashZ).toBeGreaterThan(1);
  });

  it('snowboard : chute contre le mur, R releve en moins d une seconde et recule de plus d un metre', () => {
    const t = new Slope(16);
    const ctrl = new SnowboardPhysics(t, wallProbe(() => true));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, {}, ctx, 6, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    const crashZ = posOf(ctrl).z;
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
    expect(posOf(ctrl).z - crashZ).toBeGreaterThan(1);
  });

  it('luge : chute contre le mur, R releve en moins d une seconde et recule de plus d un metre', () => {
    const t = new Slope(16);
    const ctrl = new SledPhysics(t, wallProbe(() => true));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, {}, ctx, 6, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    const crashZ = posOf(ctrl).z;
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
    expect(posOf(ctrl).z - crashZ).toBeGreaterThan(1);
  });

  it('snowmobile : chute contre le mur, R releve en moins d une seconde et recule de plus d un metre', () => {
    const t = new Slope(16);
    const ctrl = new SnowmobilePhysics(t, wallProbe(() => true));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, { forward: true }, ctx, 8, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    const crashZ = posOf(ctrl).z;
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
    expect(posOf(ctrl).z - crashZ).toBeGreaterThan(1);
  });

  it('snowmobile : R repete apres chaque chute finit toujours par relever (pas de boucle de chute)', () => {
    const t = new Slope(16);
    const ctrl = new SnowmobilePhysics(t, wallProbe(() => true));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, { forward: true }, ctx, 8, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    const crashes0 = (ctrl.state as { crashes: number }).crashes;
    // R maintenu 1 s : le vehicule doit etre releve et ne pas retomber pendant le delai de grace.
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).toBe('ground');
    expect((ctrl.state as { crashes: number }).crashes).toBeLessThanOrEqual(crashes0 + 1);
  });
});

describe('Releve par R ou automatique : les six disciplines finissent hors de l etat chute', () => {
  it('ski : chute d une hauteur excessive puis R en moins d une seconde', () => {
    const sim = new SkiPhysics(new Slope(15));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 35;
    for (let i = 0; i < 400 && s.mode === 'air'; i++) sim.step(s, SKI_NO_INPUT, DT, 'packed');
    expect(s.mode).toBe('crashed');
    for (let i = 0; i < Math.round(1.0 / DT); i++) sim.step(s, { ...SKI_NO_INPUT, recover: true }, DT, 'packed');
    expect(s.mode).not.toBe('crashed');
  });

  it('ski : releve automatique en 2,5 s sans touche', () => {
    const sim = new SkiPhysics(new Slope(15));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 35;
    for (let i = 0; i < 400 && s.mode === 'air'; i++) sim.step(s, SKI_NO_INPUT, DT, 'packed');
    expect(s.mode).toBe('crashed');
    for (let i = 0; i < Math.round(2.6 / DT); i++) sim.step(s, SKI_NO_INPUT, DT, 'packed');
    expect(s.mode).not.toBe('crashed');
  });

  it('snowboard : chute contre un rocher puis R en moins d une seconde', () => {
    const t = new Slope(16);
    const ctrl = new SnowboardPhysics(t, wallProbe(() => true));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, {}, ctx, 6, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
  });

  it('luge : chute contre un rocher puis releve automatique en 2,5 s', () => {
    const t = new Slope(16);
    let armed = true;
    const ctrl = new SledPhysics(t, wallProbe(() => armed));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, {}, ctx, 6, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    armed = false;
    run(ctrl, {}, 2.6, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
  });

  it('snowmobile : chute contre un rocher puis releve automatique en 2,5 s', () => {
    const t = new Slope(8);
    let armed = true;
    const ctrl = new SnowmobilePhysics(t, wallProbe(() => armed));
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    runUntil(ctrl, { forward: true }, ctx, 8, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    armed = false;
    run(ctrl, {}, 2.6, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
  });

  it('wingsuit : atterrissage hors zone puis R en moins d une seconde', () => {
    const t = new Cliff(90);
    const ctrl = new WingsuitPhysics(t);
    const ctx = makeCtx(t);
    ctrl.place(0, -3, 0);
    run(ctrl, { forward: true }, 1.8, ctx);
    runUntil(ctrl, {}, ctx, 60, () => modeOf(ctrl) === 'flying');
    runUntil(ctrl, {}, ctx, 60, () => modeOf(ctrl) === 'crashed');
    expect(modeOf(ctrl)).toBe('crashed');
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
  });

  it('parapente : atterrissage hors zone puis R en moins d une seconde', () => {
    const t = new Slope(12);
    let armed = true;
    const ctrl = new ParagliderPhysics(t, (x, z, y) => (armed && y > t.heightAt(x, z) + 2 ? { kind: 'tree', x, z, r: 0.5, label: 'Arbre' } : null));
    const ctx = makeCtx(t, { landingRadiusAt: () => 0 });
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 4, ctx);
    expect(modeOf(ctrl)).toBe('crashed');
    // L'obstacle reste present au point de chute : R doit quand meme relever.
    run(ctrl, { recover: true }, 1.0, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
    armed = false;
  });

  it('parapente : releve automatique en 2,5 s sans touche', () => {
    const t = new Slope(12);
    const ctrl = new ParagliderPhysics(t);
    const ctx = makeCtx(t, { landingRadiusAt: () => 0 });
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 4, ctx);
    expect(modeOf(ctrl)).toBe('crashed');
    run(ctrl, {}, 2.6, ctx);
    expect(modeOf(ctrl)).not.toBe('crashed');
  });
});

