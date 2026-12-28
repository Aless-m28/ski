import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, type Controller, type PlayerInput, type StepContext } from '../src/disciplines/types';
import type { TerrainLike, Vec3 } from '../src/physics/Terrain';
import type { SnowType } from '../src/physics/Snow';
import type { CollisionProbe } from '../src/physics/SkiPhysics';
import { SkiPhysics, createSkiState, NO_INPUT } from '../src/physics/SkiPhysics';
import { SnowboardPhysics, BOARD } from '../src/disciplines/SnowboardPhysics';
import { WingsuitPhysics, WING } from '../src/disciplines/WingsuitPhysics';
import { ParagliderPhysics, PG } from '../src/disciplines/ParagliderPhysics';
import { SledPhysics, SLED } from '../src/disciplines/SledPhysics';
import { SnowmobilePhysics, MOTO } from '../src/disciplines/SnowmobilePhysics';

const DT = 1 / 120;

/** Pente plane infinie : la descente se fait vers (dirX, dirZ). */
class PlaneTerrain implements TerrainLike {
  private readonly tanA: number;
  private readonly nx: number;
  private readonly ny: number;
  private readonly nz: number;
  private readonly dx: number;
  private readonly dz: number;

  constructor(deg: number, dirX = 0, dirZ = 1) {
    const a = (deg * Math.PI) / 180;
    const len = Math.hypot(dirX, dirZ);
    dirX /= len;
    dirZ /= len;
    this.tanA = Math.tan(a);
    const inv = 1 / Math.hypot(1, this.tanA);
    this.nx = dirX * this.tanA * inv;
    this.ny = inv;
    this.nz = dirZ * this.tanA * inv;
    this.dx = dirX;
    this.dz = dirZ;
  }
  heightAt(x: number, z: number): number {
    return -this.tanA * (x * this.dx + z * this.dz);
  }
  normalAt(_x: number, _z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    out.x = this.nx;
    out.y = this.ny;
    out.z = this.nz;
    return out;
  }
}

/** Falaise : plateau a 1000 m pour z <= 0, puis chute de `drop` metres et pente douce a 30 %. */
class CliffTerrain implements TerrainLike {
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

/**
 * Pente a 20 deg jusqu'a `flatAt`, puis marche de `drop` metres et replat :
 * le parapente decolle sur la pente et evolue au-dessus du replat (posé ou thermique).
 */
class LaunchThenFlat implements TerrainLike {
  private readonly tanA = Math.tan((20 * Math.PI) / 180);
  constructor(
    private readonly flatAt = 40,
    private readonly drop = 0,
  ) {}
  heightAt(_x: number, z: number): number {
    if (z <= this.flatAt) return -this.tanA * z;
    return -this.tanA * this.flatAt - this.drop - 0.05 * (z - this.flatAt);
  }
  normalAt(_x: number, z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    if (z >= this.flatAt) {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return out;
    }
    const inv = 1 / Math.hypot(1, this.tanA);
    out.x = 0;
    out.y = inv;
    out.z = this.tanA * inv;
    return out;
  }
}

interface CtxOpts {
  snow?: SnowType;
  probe?: CollisionProbe | null;
  airAt?: (x: number, y: number, z: number, out: Vec3) => boolean;
  landingRadiusAt?: (x: number, z: number) => number;
}

const noAir = (): boolean => false;
const noZone = (_x: number, _z: number): number => 0;

function makeCtx(terrain: TerrainLike, o: CtxOpts = {}): StepContext {
  return {
    terrain,
    snow: o.snow ?? 'packed',
    probe: o.probe ?? null,
    airAt: o.airAt ?? noAir,
    landingRadiusAt: o.landingRadiusAt ?? noZone,
  };
}

function run(ctrl: Controller<unknown>, input: Partial<PlayerInput>, seconds: number, ctx: StepContext): void {
  const full: PlayerInput = { ...NEUTRAL_INPUT, ...input };
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) ctrl.step(full, DT, ctx);
}

// =====================================================================
// SNOWBOARD
// =====================================================================

describe('Snowboard — planche, neige, pas de glisse sur le plat', () => {
  it('ne glisse jamais sur du plat (compacte, poudreuse, glacee)', () => {
    for (const snow of ['powder', 'packed', 'ice'] as SnowType[]) {
      const ctrl = new SnowboardPhysics(new PlaneTerrain(0));
      ctrl.place(0, 0, 0);
      run(ctrl, {}, 4, makeCtx(new PlaneTerrain(0), { snow }));
      const s = ctrl.state;
      expect(s.speed).toBe(0);
      expect(s.pos.z).toBe(0);
      expect(s.pos.x).toBe(0);
    }
  });

  it('accelere selon la pente et la neige', () => {
    const go = (snow: SnowType) => {
      const t = new PlaneTerrain(20);
      const ctrl = new SnowboardPhysics(t);
      ctrl.place(0, 0, 0);
      run(ctrl, {}, 2.2, makeCtx(t, { snow }));
      return ctrl.state;
    };
    const packed = go('packed');
    expect(packed.speed).toBeGreaterThan(2.5);
    expect(packed.pos.z).toBeGreaterThan(2.5);
    expect(packed.mode).toBe('ground');
    expect(packed.grounded).toBe(true);
    expect(Math.abs(packed.vel.x)).toBeLessThan(0.1);
    const powder = go('powder');
    const ice = go('ice');
    expect(ice.speed).toBeGreaterThan(packed.speed);
    expect(packed.speed).toBeGreaterThan(powder.speed);
  });

  it('vire a droite et a gauche (yaw et trajectoire)', () => {
    const t = new PlaneTerrain(18);
    const right = new SnowboardPhysics(t);
    right.place(0, 0, 0);
    run(right, {}, 1.5, makeCtx(t));
    const yaw0 = right.state.yaw;
    run(right, { steer: 1 }, 1.0, makeCtx(t));
    expect(right.state.yaw).toBeLessThan(yaw0 - 0.15);
    expect(right.state.pos.x).toBeLessThan(-0.05);
    expect(right.state.speed).toBeGreaterThan(3);

    const left = new SnowboardPhysics(t);
    left.place(0, 0, 0);
    run(left, {}, 1.5, makeCtx(t));
    const yawL = left.state.yaw;
    run(left, { steer: -1 }, 1.0, makeCtx(t));
    expect(left.state.yaw).toBeGreaterThan(yawL + 0.15);
    expect(left.state.pos.x).toBeGreaterThan(0.05);
  });

  it('le powerslide (frein) ralentit nettement', () => {
    const make = () => {
      const t = new PlaneTerrain(14);
      const ctrl = new SnowboardPhysics(t);
      ctrl.place(0, 0, 0, 15);
      return { ctrl, ctx: makeCtx(t) };
    };
    const a = make();
    run(a.ctrl, {}, 2, a.ctx);
    const b = make();
    run(b.ctrl, { brake: true }, 2, b.ctx);
    expect(b.ctrl.state.speed).toBeLessThan(a.ctrl.state.speed - 3);
    expect(a.ctrl.state.speed).toBeGreaterThan(12);
    expect(b.ctrl.state.sliding).toBe(true);
  });

  it('le carving conserve mieux la vitesse que le powerslide en virage', () => {
    const go = (slide: boolean) => {
      const t = new PlaneTerrain(18);
      const ctrl = new SnowboardPhysics(t);
      ctrl.place(0, 0, 0, 15);
      run(ctrl, { steer: 1, back: slide }, 0.6, makeCtx(t));
      return ctrl.state;
    };
    const carve = go(false);
    const slide = go(true);
    expect(carve.speed).toBeGreaterThan(slide.speed + 0.4);
    expect(Math.abs(slide.slip)).toBeGreaterThan(Math.abs(carve.slip) + 0.5);
  });

  it('ollie puis reception propre', () => {
    const t = new PlaneTerrain(12);
    const ctrl = new SnowboardPhysics(t);
    ctrl.place(0, 0, 0, 0);
    run(ctrl, { forward: true }, 1.5, makeCtx(t));
    run(ctrl, { jump: true }, DT, makeCtx(t)); // impulsion
    expect(ctrl.state.mode).toBe('air');
    expect(ctrl.state.jumps).toBe(1);
    let steps = 0;
    while (ctrl.state.mode === 'air' && steps < 600) {
      ctrl.step(NEUTRAL_INPUT, DT, makeCtx(t));
      steps++;
    }
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.landings).toBe(1);
    expect(ctrl.state.crashes).toBe(0);
    expect(ctrl.state.trickScore).toBeGreaterThan(0); // temps de vol = points
  });

  it('une chute de trop haut fait chuter, puis on se releve', () => {
    const t = new PlaneTerrain(15);
    const ctrl = new SnowboardPhysics(t);
    ctrl.place(0, 0, 0);
    const s = ctrl.state;
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 35;
    let steps = 0;
    while (s.mode === 'air' && steps < 800) {
      ctrl.step(NEUTRAL_INPUT, DT, makeCtx(t));
      steps++;
    }
    expect(s.mode).toBe('crashed');
    expect(s.crashes).toBe(1);
    expect(s.crashReason).toBe('Réception ratée');
    // R immediat : delai de securite
    ctrl.step({ ...NEUTRAL_INPUT, recover: true }, DT, makeCtx(t));
    expect(s.mode).toBe('crashed');
    run(ctrl, { recover: true }, BOARD.recoverDelay + 0.05, makeCtx(t));
    expect(s.mode).toBe('ground');
    expect(s.grounded).toBe(true);
    expect(s.speed).toBeLessThan(1);
    // et le snowboard repart dans la pente
    run(ctrl, {}, 1.5, makeCtx(t));
    expect(s.speed).toBeGreaterThan(1);
  });

  it('un 360 en l\'air rapporte des points de tricks et se pose proprement', () => {
    const t = new PlaneTerrain(12);
    const ctrl = new SnowboardPhysics(t);
    ctrl.place(0, 0, 0, 4);
    const s = ctrl.state;
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 0.1;
    s.vel.y = 9.9; // ~2 s de vol : le temps de faire un 360
    s.airTime = 0;
    s.rotation = 0;
    let steps = 0;
    while (s.mode === 'air' && steps < 800) {
      ctrl.step({ ...NEUTRAL_INPUT, steer: 1 }, DT, makeCtx(t));
      steps++;
    }
    expect(s.mode).toBe('ground');
    expect(s.crashes).toBe(0);
    expect(s.trickScore).toBeGreaterThan(100);
    expect(s.rotation).toBe(0);
  });

  it('heurte un obstacle : chute avec la raison', () => {
    const t = new PlaneTerrain(16);
    const probe: CollisionProbe = (x, z) => (z > 4 && Math.abs(x) < 3 ? { kind: 'rock', x: 0, z: 4.2, r: 0.5, label: 'Rocher' } : null);
    const ctrl = new SnowboardPhysics(t, probe);
    ctrl.place(0, 0, 0);
    run(ctrl, {}, 3, makeCtx(t));
    expect(ctrl.state.mode).toBe('crashed');
    expect(ctrl.state.crashReason).toBe('Rocher');
    expect(ctrl.state.crashes).toBe(1);
  });

  it('a sa propre physique : seuils de glisse differents de ceux du ski', () => {
    // Pente de 2,4 deg : le ski (compacte) glisse encore, le snowboard s'arrete.
    const t = new PlaneTerrain(2.4);
    const ski = new SkiPhysics(t);
    const ss = createSkiState();
    ski.place(ss, 0, 0, 0);
    for (let i = 0; i < 600; i++) ski.step(ss, NO_INPUT, DT, 'packed');
    expect(ss.speed).toBeGreaterThan(0.02);

    const board = new SnowboardPhysics(t);
    board.place(0, 0, 0);
    run(board, {}, 5, makeCtx(t));
    expect(board.state.speed).toBe(0);
    // et les constantes sont bien distinctes
    expect(BOARD.flatGrip).not.toBe(0.3);
  });
});

// =====================================================================
// WINGSUIT
// =====================================================================

function wingReady(drop = 200): { ctrl: WingsuitPhysics; ctx: StepContext; t: CliffTerrain } {
  const t = new CliffTerrain(drop);
  const ctrl = new WingsuitPhysics(t);
  const ctx = makeCtx(t, { landingRadiusAt: (_x: number, _z: number) => 0 });
  ctrl.place(0, -3, 0);
  run(ctrl, { forward: true }, 1.8, ctx); // court sur la passerelle et saute dans le vide
  return { ctrl, ctx, t };
}

describe('Wingsuit — decollage, vol, portance, atterrissage', () => {
  it('court sur la passerelle puis passe en vol, ailes deployees', () => {
    const t = new CliffTerrain();
    const ctrl = new WingsuitPhysics(t);
    const ctx = makeCtx(t);
    ctrl.place(0, -3, 0);
    run(ctrl, {}, 1.0, ctx);
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.pos.z).toBe(-3); // sans forward, il ne bouge pas
    run(ctrl, { forward: true }, 1.8, ctx);
    expect(ctrl.state.mode).toBe('flying');
    expect(ctrl.state.deploy).toBeGreaterThan(0.95);
    expect(ctrl.state.jumps).toBe(1);
    expect(ctrl.state.pos.y).toBeLessThan(1000);
    // les ailes se deploient progressivement (pas instantanement)
    expect(WING.deployTime).toBeGreaterThan(0.3);
  });

  it('le deploiement est progressif juste apres le saut', () => {
    const t = new CliffTerrain();
    const ctrl = new WingsuitPhysics(t);
    const ctx = makeCtx(t);
    ctrl.place(0, -2.5, 0);
    let launched = false;
    let deployAtLaunch = 0;
    for (let i = 0; i < 400 && !launched; i++) {
      ctrl.step({ ...NEUTRAL_INPUT, forward: true }, DT, ctx);
      if (ctrl.state.mode === 'flying') {
        launched = true;
        deployAtLaunch = ctrl.state.deploy;
      }
    }
    expect(launched).toBe(true);
    expect(deployAtLaunch).toBeLessThan(0.5);
    run(ctrl, {}, 0.8, ctx);
    expect(ctrl.state.deploy).toBeGreaterThan(0.95);
  });

  it('vol plane : finesse entre 2 et 4', () => {
    const { ctrl, ctx } = wingReady();
    run(ctrl, {}, 9, ctx); // sortie de falaise + pull-out
    expect(ctrl.state.mode).toBe('flying');
    const y0 = ctrl.state.pos.y;
    let hdist = 0;
    let px = ctrl.state.pos.x;
    let pz = ctrl.state.pos.z;
    for (let i = 0; i < Math.round(14 / DT); i++) {
      ctrl.step(NEUTRAL_INPUT, DT, ctx);
      hdist += Math.hypot(ctrl.state.pos.x - px, ctrl.state.pos.z - pz);
      px = ctrl.state.pos.x;
      pz = ctrl.state.pos.z;
    }
    expect(ctrl.state.mode).toBe('flying');
    const drop = y0 - ctrl.state.pos.y;
    const ratio = hdist / drop;
    expect(ratio).toBeGreaterThan(2.0);
    expect(ratio).toBeLessThan(4.0);
  });

  it('plonger (forward) accelere, cabrer (back) ralentit', () => {
    const measure = (input: Partial<PlayerInput>) => {
      const { ctrl, ctx } = wingReady(3000);
      // sortie de falaise puis stabilisation en vol plane
      run(ctrl, {}, 4, ctx);
      run(ctrl, input, 8, ctx);
      return ctrl.state.speed;
    };
    const neutral = measure({});
    const dive = measure({ forward: true });
    const flare = measure({ back: true });
    expect(dive).toBeGreaterThan(neutral + 5);
    expect(flare).toBeLessThan(neutral - 2);
    // vitesses plausibles pour un wingsuit (km/h)
    expect(neutral * 3.6).toBeGreaterThan(70);
    expect(neutral * 3.6).toBeLessThan(140);
    expect(dive * 3.6).toBeGreaterThan(150);
    expect(dive * 3.6).toBeLessThan(220);
  });

  it('virer a droite / a gauche modifie le cap', () => {
    const right = wingReady();
    run(right.ctrl, {}, 1, right.ctx);
    const y0 = right.ctrl.state.yaw;
    run(right.ctrl, { steer: 1 }, 2, right.ctx);
    expect(right.ctrl.state.yaw).toBeLessThan(y0 - 0.6);

    const left = wingReady();
    run(left.ctrl, {}, 1, left.ctx);
    const y1 = left.ctrl.state.yaw;
    run(left.ctrl, { steer: -1 }, 2, left.ctx);
    expect(left.ctrl.state.yaw).toBeGreaterThan(y1 + 0.6);
  });

  it('un courant ascendant fait monter le wingsuit', () => {
    const fly = (thermal: boolean) => {
      const t = new CliffTerrain();
      const ctrl = new WingsuitPhysics(t);
      const ctx = makeCtx(t, {
        airAt: (_x, _y, _z, out) => {
          if (!thermal) return false;
          out.y = 6;
          return true;
        },
      });
      ctrl.place(0, -3, 0);
      run(ctrl, { forward: true }, 1.8, ctx);
      const y0 = ctrl.state.pos.y;
      run(ctrl, {}, 6, ctx);
      return ctrl.state.pos.y - y0;
    };
    const without = fly(false);
    const withThermal = fly(true);
    expect(without).toBeLessThan(-20);
    expect(withThermal).toBeGreaterThan(without + 30);
  });

  it('se pose dans une zone d\'atterrissage', () => {
    const t = new CliffTerrain(90);
    const ctrl = new WingsuitPhysics(t);
    const ctx = makeCtx(t, { landingRadiusAt: (_x, z) => (z > 100 ? 60 : 0) });
    ctrl.place(0, -3, 0);
    run(ctrl, { forward: true }, 1.8, ctx);
    let steps = 0;
    while (ctrl.state.mode === 'flying' && steps < 120 * 40) {
      ctrl.step(NEUTRAL_INPUT, DT, ctx);
      steps++;
    }
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.landings).toBe(1);
    expect(ctrl.state.crashes).toBe(0);
    expect(ctrl.state.grounded).toBe(true);
    expect(ctrl.state.deploy).toBeLessThan(0.7);
  });

  it('hors zone d\'atterrissage : chute, puis releve', () => {
    const t = new CliffTerrain(90);
    const ctrl = new WingsuitPhysics(t);
    const ctx = makeCtx(t, { landingRadiusAt: (_x: number, _z: number) => 0 });
    ctrl.place(0, -3, 0);
    run(ctrl, { forward: true }, 1.8, ctx);
    let steps = 0;
    while (ctrl.state.mode === 'flying' && steps < 120 * 40) {
      ctrl.step(NEUTRAL_INPUT, DT, ctx);
      steps++;
    }
    expect(ctrl.state.mode).toBe('crashed');
    expect(ctrl.state.crashes).toBe(1);
    expect(ctrl.state.crashReason).toBe('Atterrissage hors zone');
    run(ctrl, { recover: true }, WING.crashDelay + 0.1, ctx);
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.speed).toBe(0);
  });

  it('les statistiques de portance changent la finesse', () => {
    const ratio = (stats: [number, number, number]) => {
      const { ctrl, ctx } = wingReady();
      ctrl.setStats(stats);
      run(ctrl, {}, 9, ctx);
      const y0 = ctrl.state.pos.y;
      let hdist = 0;
      let px = ctrl.state.pos.x;
      let pz = ctrl.state.pos.z;
      for (let i = 0; i < Math.round(14 / DT); i++) {
        ctrl.step(NEUTRAL_INPUT, DT, ctx);
        hdist += Math.hypot(ctrl.state.pos.x - px, ctrl.state.pos.z - pz);
        px = ctrl.state.pos.x;
        pz = ctrl.state.pos.z;
      }
      return hdist / (y0 - ctrl.state.pos.y);
    };
    const low = ratio([0.1, 0.35, 0.4]);
    const high = ratio([1, 0.35, 0.4]);
    expect(high).toBeGreaterThan(low + 0.15);
  });
});

// =====================================================================
// PARAPENTE
// =====================================================================

describe('Parapente — gonflage, decollage, vol, thermiques, atterrissage', () => {
  it('au sol : la voile se gonfle progressivement en courant, sans decoller sur le plat', () => {
    const t = new PlaneTerrain(0);
    const ctrl = new ParagliderPhysics(t);
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 0.6, ctx);
    expect(ctrl.state.deploy).toBeGreaterThan(0.3);
    expect(ctrl.state.deploy).toBeLessThan(0.7);
    run(ctrl, { forward: true }, 1.6, ctx);
    expect(ctrl.state.deploy).toBeGreaterThan(0.95);
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.speed).toBeGreaterThan(4);
  });

  it('decollage : sur une pente de 20 deg, course + voile gonflee => vol', () => {
    const t = new PlaneTerrain(20);
    const ctrl = new ParagliderPhysics(t);
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: false }, 1, ctx);
    expect(ctrl.state.mode).toBe('ground');
    run(ctrl, { forward: true }, 3, ctx);
    expect(ctrl.state.mode).toBe('flying');
    expect(ctrl.state.deploy).toBeGreaterThan(0.95);
    expect(ctrl.state.jumps).toBe(1);
    expect(ctrl.state.pos.z).toBeGreaterThan(3);
    expect(PG.inflateTime).toBeCloseTo(1.5, 5);
  });

  it('vire a droite / a gauche', () => {
    const launch = () => {
      const t = new PlaneTerrain(20);
      const ctrl = new ParagliderPhysics(t);
      const ctx = makeCtx(t);
      ctrl.place(0, 0, 0);
      run(ctrl, { forward: true }, 3, ctx);
      expect(ctrl.state.mode).toBe('flying');
      return { ctrl, ctx };
    };
    const r = launch();
    run(r.ctrl, {}, 1, r.ctx);
    const y0 = r.ctrl.state.yaw;
    run(r.ctrl, { steer: 1 }, 2, r.ctx);
    expect(r.ctrl.state.yaw).toBeLessThan(y0 - 0.6);

    const l = launch();
    run(l.ctrl, {}, 1, l.ctx);
    const y1 = l.ctrl.state.yaw;
    run(l.ctrl, { steer: -1 }, 2, l.ctx);
    expect(l.ctrl.state.yaw).toBeGreaterThan(y1 + 0.6);
  });

  it('finesse en vol : L/D entre 5 et 11', () => {
    const t = new PlaneTerrain(20);
    const ctrl = new ParagliderPhysics(t);
    const ctx = makeCtx(t);
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 3, ctx);
    expect(ctrl.state.mode).toBe('flying');
    run(ctrl, {}, 1.5, ctx); // laisse retomber la barre
    const y0 = ctrl.state.pos.y;
    let hdist = 0;
    let px = ctrl.state.pos.x;
    let pz = ctrl.state.pos.z;
    for (let i = 0; i < Math.round(18 / DT); i++) {
      ctrl.step(NEUTRAL_INPUT, DT, ctx);
      hdist += Math.hypot(ctrl.state.pos.x - px, ctrl.state.pos.z - pz);
      px = ctrl.state.pos.x;
      pz = ctrl.state.pos.z;
    }
    expect(ctrl.state.mode).toBe('flying');
    const ratio = hdist / (y0 - ctrl.state.pos.y);
    expect(ratio).toBeGreaterThan(5);
    expect(ratio).toBeLessThan(11);
  });

  it('un thermique fait monter, un courant descendant fait descendre', () => {
    const climb = (w: number, active: boolean) => {
      const t = new LaunchThenFlat(12, 80);
      const ctrl = new ParagliderPhysics(t);
      const ctx = makeCtx(t, {
        airAt: (_x, _y, _z, out) => {
          if (!active) return false;
          out.y = w;
          return true;
        },
      });
      ctrl.place(0, 0, 0);
      run(ctrl, { forward: true }, 3, ctx);
      const y0 = ctrl.state.pos.y;
      run(ctrl, {}, 7, ctx);
      return ctrl.state.pos.y - y0;
    };
    const none = climb(0, false);
    const up = climb(5.5, true);
    const down = climb(-3, true);
    expect(up).toBeGreaterThan(0);
    expect(up).toBeGreaterThan(none + 15);
    expect(down).toBeLessThan(none - 5);
  });

  it('les freins (back) ralentissent et la barre (forward) accelere', () => {
    const speedAfter = (input: Partial<PlayerInput>) => {
      const t = new PlaneTerrain(20);
      const ctrl = new ParagliderPhysics(t);
      const ctx = makeCtx(t);
      ctrl.place(0, 0, 0);
      run(ctrl, { forward: true }, 3, ctx);
      run(ctrl, {}, 1.5, ctx);
      run(ctrl, input, 6, ctx);
      return ctrl.state.speed;
    };
    const neutral = speedAfter({});
    const brake = speedAfter({ back: true });
    const bar = speedAfter({ forward: true });
    expect(brake).toBeLessThan(neutral - 0.3);
    expect(bar).toBeGreaterThan(neutral + 0.3);
  });

  it('se pose dans une zone d\'atterrissage', () => {
    const t = new LaunchThenFlat();
    const ctrl = new ParagliderPhysics(t);
    const ctx = makeCtx(t, { landingRadiusAt: () => 40 });
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 3, ctx);
    let steps = 0;
    while (ctrl.state.mode === 'flying' && steps < 120 * 90) {
      ctrl.step(NEUTRAL_INPUT, DT, ctx);
      steps++;
    }
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.landings).toBe(1);
    expect(ctrl.state.crashes).toBe(0);
    expect(ctrl.state.grounded).toBe(true);
  });

  it('hors zone d\'atterrissage : chute avec la raison', () => {
    const t = new LaunchThenFlat();
    const ctrl = new ParagliderPhysics(t);
    const ctx = makeCtx(t, { landingRadiusAt: (_x: number, _z: number) => 0 });
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 3, ctx);
    let steps = 0;
    while (ctrl.state.mode === 'flying' && steps < 120 * 90) {
      ctrl.step(NEUTRAL_INPUT, DT, ctx);
      steps++;
    }
    expect(ctrl.state.mode).toBe('crashed');
    expect(ctrl.state.crashes).toBe(1);
    expect(ctrl.state.crashReason).toBe('Atterrissage hors zone');
  });
});

// =====================================================================
// LUGE
// =====================================================================

describe('Luge — glisse, virages, freinage', () => {
  it('ne glisse jamais sur du plat (aucune neige)', () => {
    for (const snow of ['powder', 'packed', 'ice'] as SnowType[]) {
      const t = new PlaneTerrain(0);
      const ctrl = new SledPhysics(t);
      ctrl.place(0, 0, 0);
      run(ctrl, {}, 4, makeCtx(t, { snow }));
      expect(ctrl.state.speed).toBe(0);
      expect(ctrl.state.pos.z).toBe(0);
    }
  });

  it('accelere sur une pente de 18 deg et s\'arrete sur une pente trop faible', () => {
    const t = new PlaneTerrain(18);
    const ctrl = new SledPhysics(t);
    ctrl.place(0, 0, 0);
    run(ctrl, {}, 2.5, makeCtx(t));
    expect(ctrl.state.speed).toBeGreaterThan(2);
    expect(ctrl.state.pos.z).toBeGreaterThan(4);
    expect(ctrl.state.mode).toBe('ground');

    for (const snow of ['powder', 'packed'] as SnowType[]) {
      const flat = new PlaneTerrain(1.2);
      const c2 = new SledPhysics(flat);
      c2.place(0, 0, 0, 1.0);
      run(c2, {}, 4, makeCtx(flat, { snow }));
      expect(c2.state.speed).toBe(0);
    }
  });

  it('vire a droite et a gauche quand elle avance', () => {
    const t = new PlaneTerrain(18);
    const r = new SledPhysics(t);
    r.place(0, 0, 0);
    run(r, {}, 1.5, makeCtx(t));
    const y0 = r.state.yaw;
    run(r, { steer: 1 }, 1.0, makeCtx(t));
    expect(r.state.yaw).toBeLessThan(y0 - 0.15);
    expect(r.state.pos.x).toBeLessThan(-0.05);

    const l = new SledPhysics(t);
    l.place(0, 0, 0);
    run(l, {}, 1.5, makeCtx(t));
    const y1 = l.state.yaw;
    run(l, { steer: -1 }, 1.0, makeCtx(t));
    expect(l.state.yaw).toBeGreaterThan(y1 + 0.15);
    expect(l.state.pos.x).toBeGreaterThan(0.05);
  });

  it('le freinage des pieds ralentit nettement', () => {
    const make = () => {
      const t = new PlaneTerrain(14);
      const ctrl = new SledPhysics(t);
      ctrl.place(0, 0, 0, 15);
      return { ctrl, ctx: makeCtx(t) };
    };
    const a = make();
    run(a.ctrl, {}, 2, a.ctx);
    const b = make();
    run(b.ctrl, { brake: true }, 2, b.ctx);
    expect(b.ctrl.state.speed).toBeLessThan(a.ctrl.state.speed - 3);
    expect(a.ctrl.state.speed).toBeGreaterThan(13);
  });

  it('collision avec un arbre : chute et raison, puis releve par R', () => {
    const t = new PlaneTerrain(16);
    let armed = true;
    const probe: CollisionProbe = (x, z) => (armed && z > 4 && Math.abs(x) < 3 ? { kind: 'tree', x: 0, z: 4.2, r: 0.5, label: 'Arbre' } : null);
    const ctrl = new SledPhysics(t, probe);
    ctrl.place(0, 0, 0);
    run(ctrl, {}, 3, makeCtx(t));
    expect(ctrl.state.mode).toBe('crashed');
    expect(ctrl.state.crashReason).toBe('Arbre');
    expect(ctrl.state.crashes).toBe(1);
    armed = false;
    run(ctrl, { recover: true }, SLED.recoverDelay + 0.1, makeCtx(t));
    expect(ctrl.state.mode).toBe('ground');
  });
});

// =====================================================================
// SNOWMOBILE
// =====================================================================

describe('Snowmobile — moteur, direction, frein, pente, obstacles', () => {
  it('accelere avec les gaz sur le plat, et s\'arrete sans gaz', () => {
    const t = new PlaneTerrain(0);
    const ctrl = new SnowmobilePhysics(t);
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 3, makeCtx(t));
    expect(ctrl.state.speed).toBeGreaterThan(6);
    expect(ctrl.state.pos.z).toBeGreaterThan(10);
    expect(ctrl.state.mode).toBe('ground');

    // Sans gaz, le vehicule s'arrete (pas de roulage libre sur le plat).
    const c2 = new SnowmobilePhysics(t);
    c2.place(0, 0, 0, 8);
    run(c2, {}, 9, makeCtx(t));
    expect(c2.state.speed).toBe(0);
    expect(c2.state.forwardSpeed).toBe(0);
  });

  it('ne bouge pas sans gaz depuis l\'arret', () => {
    const t = new PlaneTerrain(0);
    const ctrl = new SnowmobilePhysics(t);
    ctrl.place(0, 0, 0);
    run(ctrl, {}, 3, makeCtx(t));
    expect(ctrl.state.speed).toBe(0);
    expect(ctrl.state.pos.z).toBe(0);
  });

  it('le frein (back) arrete plus vite que le frein moteur', () => {
    const t = new PlaneTerrain(0);
    const a = new SnowmobilePhysics(t);
    a.place(0, 0, 0, 10);
    run(a, {}, 1.0, makeCtx(t));
    const b = new SnowmobilePhysics(t);
    b.place(0, 0, 0, 10);
    run(b, { back: true }, 1.0, makeCtx(t));
    expect(b.state.speed).toBeLessThan(3);
    expect(b.state.speed).toBeLessThan(a.state.speed - 2);
  });

  it('ne tourne pas a l\'arret, mais tourne en roulant', () => {
    const t = new PlaneTerrain(0);
    const still = new SnowmobilePhysics(t);
    still.place(0, 0, 0);
    run(still, { steer: 1 }, 1, makeCtx(t));
    expect(still.state.yaw).toBe(0);

    const moving = new SnowmobilePhysics(t);
    moving.place(0, 0, 0);
    run(moving, { forward: true }, 2, makeCtx(t));
    const y0 = moving.state.yaw;
    run(moving, { forward: true, steer: 1 }, 1, makeCtx(t));
    expect(moving.state.yaw).toBeLessThan(y0 - 0.3);
    expect(moving.state.pos.x).toBeLessThan(-1);

    const left = new SnowmobilePhysics(t);
    left.place(0, 0, 0);
    run(left, { forward: true }, 2, makeCtx(t));
    const y1 = left.state.yaw;
    run(left, { forward: true, steer: -1 }, 1, makeCtx(t));
    expect(left.state.yaw).toBeGreaterThan(y1 + 0.3);
  });

  it('grimpe une pente de 15 deg avec les gaz', () => {
    const t = new PlaneTerrain(15); // descente vers +z : on grimpe en regardant -z
    const ctrl = new SnowmobilePhysics(t);
    ctrl.place(0, 0, Math.PI);
    run(ctrl, { forward: true }, 6, makeCtx(t));
    expect(ctrl.state.pos.z).toBeLessThan(-15);
    expect(ctrl.state.forwardSpeed).toBeGreaterThan(2);
    expect(ctrl.state.mode).toBe('ground');
  });

  it('marche arriere avec back a l\'arret', () => {
    const t = new PlaneTerrain(0);
    const ctrl = new SnowmobilePhysics(t);
    ctrl.place(0, 0, 0);
    run(ctrl, { back: true }, 2, makeCtx(t));
    expect(ctrl.state.forwardSpeed).toBeLessThan(-1);
    expect(ctrl.state.pos.z).toBeLessThan(-0.5);
  });

  it('collision avec un rocher : chute puis releve automatique', () => {
    const t = new PlaneTerrain(0);
    let armed = true;
    const probe: CollisionProbe = (x, z) => (armed && z > 6 && Math.abs(x) < 3 ? { kind: 'rock', x: 0, z: 6.2, r: 0.6, label: 'Rocher' } : null);
    const ctrl = new SnowmobilePhysics(t, probe);
    ctrl.place(0, 0, 0);
    run(ctrl, { forward: true }, 4, makeCtx(t));
    expect(ctrl.state.mode).toBe('crashed');
    expect(ctrl.state.crashes).toBe(1);
    expect(ctrl.state.crashReason).toContain('Rocher');
    armed = false;
    run(ctrl, {}, MOTO.crashAuto + 0.3, makeCtx(t));
    expect(ctrl.state.mode).toBe('ground');
    expect(ctrl.state.speed).toBe(0);
  });

  it('les statistiques moteur changent l\'acceleration', () => {
    const t = new PlaneTerrain(0);
    const go = (stats: [number, number, number]) => {
      const c = new SnowmobilePhysics(t);
      c.setStats(stats);
      c.place(0, 0, 0);
      run(c, { forward: true }, 2, makeCtx(t));
      return c.state.speed;
    };
    expect(go([1, 0.5, 0.5])).toBeGreaterThan(go([0.1, 0.5, 0.5]) + 0.5);
  });
});
