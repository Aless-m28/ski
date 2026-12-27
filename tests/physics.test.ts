import { describe, expect, it } from 'vitest';
import { createSkiState, NO_INPUT, PHYS, SkiPhysics, type CollisionProbe, type SkiInput, type SkiState } from '../src/physics/SkiPhysics';
import type { SnowType } from '../src/physics/Snow';
import type { TerrainLike, Vec3 } from '../src/physics/Terrain';

/** Pente plane infinie : la descente se fait vers (dirX, dirZ). */
class PlaneTerrain implements TerrainLike {
  private readonly tanA: number;
  private readonly nx: number;
  private readonly ny: number;
  private readonly nz: number;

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
  private readonly dx: number;
  private readonly dz: number;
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

const DT = 1 / 120;

function run(sim: SkiPhysics, s: SkiState, seconds: number, snow: SnowType, input: Partial<SkiInput> = {}): void {
  const n = Math.round(seconds / DT);
  const full: SkiInput = { ...NO_INPUT, ...input };
  for (let i = 0; i < n; i++) sim.step(s, full, DT, snow);
}

describe('Physique du ski — pente, gravite, neige', () => {
  it('ne glisse jamais sur du plat (compacte, poudreuse, glacee)', () => {
    for (const snow of ['powder', 'packed', 'ice'] as SnowType[]) {
      const sim = new SkiPhysics(new PlaneTerrain(0));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      run(sim, s, 4, snow);
      expect(s.speed).toBe(0);
      expect(s.pos.z).toBe(0);
      expect(s.pos.x).toBe(0);
    }
  });

  it("s'arrete sur une pente plus faible que le seuil de frottement", () => {
    const simPacked = new SkiPhysics(new PlaneTerrain(0.8));
    const p = createSkiState();
    simPacked.place(p, 0, 0, 0);
    p.vel.z = 1.0; // petite impulsion
    run(simPacked, p, 4, 'packed');
    expect(p.speed).toBe(0);

    // La glace accroche moins : 0,6 deg laisse glisser, 1,2 deg non.
    const simIce = new SkiPhysics(new PlaneTerrain(1.4));
    const g = createSkiState();
    simIce.place(g, 0, 0, 0);
    run(simIce, g, 3, 'ice');
    expect(g.speed).toBeGreaterThan(0.2);
  });

  it('accelere selon la pente reelle du terrain', () => {
    const sim = new SkiPhysics(new PlaneTerrain(20));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 2, 'packed');
    // a = g (sin 20 - mu cos 20) ~ 2.9 m/s2, moins la trainee de l'air
    expect(s.speed).toBeGreaterThan(2.5);
    expect(s.speed).toBeLessThan(7);
    expect(s.pos.z).toBeGreaterThan(2);
    expect(s.grounded).toBe(true);
    expect(s.mode).toBe('ski');
    // la vitesse est bien orientee vers la descente (+z)
    expect(s.vel.z).toBeGreaterThan(0);
    expect(Math.abs(s.vel.x)).toBeLessThan(0.05);
  });

  it('une pente plus forte donne une vitesse plus elevee', () => {
    const runOn = (deg: number) => {
      const sim = new SkiPhysics(new PlaneTerrain(deg));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      run(sim, s, 2.5, 'packed');
      return s.speed;
    };
    const v15 = runOn(15);
    const v30 = runOn(30);
    expect(v30).toBeGreaterThan(v15 * 1.5);
  });

  it('la qualite de neige change la vitesse : glace > compacte > poudreuse', () => {
    const runOn = (snow: SnowType) => {
      const sim = new SkiPhysics(new PlaneTerrain(20));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      run(sim, s, 3, snow);
      return s.speed;
    };
    const powder = runOn('powder');
    const packed = runOn('packed');
    const ice = runOn('ice');
    expect(packed).toBeGreaterThan(powder);
    expect(ice).toBeGreaterThan(packed);
  });

  it('la position aerodynamique (Maj) reduit la trainee et augmente la vitesse de pointe', () => {
    const runOn = (tuck: boolean) => {
      const sim = new SkiPhysics(new PlaneTerrain(26));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      run(sim, s, 14, 'packed', { tuck });
      return s.speed;
    };
    const normal = runOn(false);
    const tuck = runOn(true);
    expect(tuck).toBeGreaterThan(normal + 2);
    // vitesses plausibles pour un skieur (km/h)
    expect(tuck * 3.6).toBeGreaterThan(80);
    expect(tuck * 3.6).toBeLessThan(200);
  });

  it('le freinage chasse-neige ralentit nettement', () => {
    const make = () => {
      const sim = new SkiPhysics(new PlaneTerrain(14));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      s.vel.z = 15;
      return { sim, s };
    };
    const a = make();
    run(a.sim, a.s, 2, 'packed');
    const b = make();
    run(b.sim, b.s, 2, 'packed', { brake: true });
    expect(b.s.speed).toBeLessThan(a.s.speed - 4);
    expect(a.s.speed).toBeGreaterThan(12);
  });

  it('ne freine presque pas sur la glace', () => {
    const make = (snow: SnowType) => {
      const sim = new SkiPhysics(new PlaneTerrain(14));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      s.vel.z = 15;
      run(sim, s, 1.5, snow, { brake: true });
      return s.speed;
    };
    expect(make('ice')).toBeGreaterThan(make('packed'));
  });
});

describe('Physique du ski — virages, carving, derapage', () => {
  it('virer a droite (D) fait tourner le skieur vers la droite et vers -x', () => {
    const sim = new SkiPhysics(new PlaneTerrain(16));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 1.2, 'packed'); // prend de la vitesse
    const yaw0 = s.yaw;
    run(sim, s, 0.9, 'packed', { steer: 1 });
    // droite = yaw qui diminue
    expect(s.yaw).toBeLessThan(yaw0 - 0.2);
    // la trajectoire part vers -x (a droite quand on regarde vers +z)
    expect(s.pos.x).toBeLessThan(-0.3);
    expect(s.speed).toBeGreaterThan(4);
  });

  it('virer a gauche (Q/A) fait tourner le yaw dans l\'autre sens', () => {
    const sim = new SkiPhysics(new PlaneTerrain(16));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 1.2, 'packed');
    const yaw0 = s.yaw;
    run(sim, s, 0.9, 'packed', { steer: -1 });
    expect(s.yaw).toBeGreaterThan(yaw0 + 0.2);
    expect(s.pos.x).toBeGreaterThan(0.3);
  });

  it('le carving conserve mieux la vitesse que le derapage', () => {
    const runWith = (drift: boolean) => {
      const sim = new SkiPhysics(new PlaneTerrain(18));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      run(sim, s, 1.5, 'packed');
      let maxSlip = 0;
      for (let i = 0; i < 90; i++) {
        sim.step(s, { ...NO_INPUT, steer: 1, drift }, DT, 'packed');
        maxSlip = Math.max(maxSlip, Math.abs(s.slip));
      }
      return { speed: s.speed, maxSlip, carve: s.carve };
    };
    const carve = runWith(false);
    const drift = runWith(true);
    expect(drift.maxSlip).toBeGreaterThan(carve.maxSlip);
    expect(carve.speed).toBeGreaterThan(drift.speed);
  });

  it('la glace reduit l\'accroche des carres : le skieur derape davantage', () => {
    const slipOn = (snow: SnowType) => {
      const sim = new SkiPhysics(new PlaneTerrain(18));
      const s = createSkiState();
      sim.place(s, 0, 0, 0);
      run(sim, s, 1.5, snow);
      let maxSlip = 0;
      for (let i = 0; i < 90; i++) {
        sim.step(s, { ...NO_INPUT, steer: 1 }, DT, snow);
        maxSlip = Math.max(maxSlip, Math.abs(s.slip));
      }
      return maxSlip;
    };
    expect(slipOn('ice')).toBeGreaterThan(slipOn('packed') * 1.5);
  });
});

describe('Physique du ski — sauts, chutes, obstacles', () => {
  it('saute, reste en l\'air puis receptionne proprement', () => {
    const sim = new SkiPhysics(new PlaneTerrain(12));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 1.5, 'packed');
    const y0 = s.pos.y;
    sim.step(s, { ...NO_INPUT, jump: true }, DT, 'packed');
    expect(s.mode).toBe('air');
    expect(s.grounded).toBe(false);
    expect(s.jumps).toBe(1);
    let maxHeight = 0;
    for (let i = 0; i < 240 && (s.mode as string) === 'air'; i++) {
      sim.step(s, NO_INPUT, DT, 'packed');
      maxHeight = Math.max(maxHeight, s.pos.y - sim.terrain.heightAt(s.pos.x, s.pos.z));
    }
    expect(maxHeight).toBeGreaterThan(0.8);
    expect(s.mode).toBe('ski');
    expect(s.grounded).toBe(true);
    expect(s.landings).toBe(1);
    expect(s.pos.y).toBeLessThan(y0); // on a bien descendu la pente
    expect(s.crashes).toBe(0);
  });

  it('un saut effectue en plein virage se receptionne sans chuter', () => {
    const sim = new SkiPhysics(new PlaneTerrain(20));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 1.6, 'packed', { steer: 1 });
    sim.step(s, { ...NO_INPUT, jump: true }, DT, 'packed');
    expect(s.mode).toBe('air');
    let steps = 0;
    while ((s.mode as string) === 'air' && steps < 600) {
      sim.step(s, NO_INPUT, DT, 'packed');
      steps++;
    }
    expect(s.mode).toBe('ski');
    expect(s.landings).toBe(1);
    expect(s.crashes).toBe(0);
  });

  it('une chute de trop haut provoque une chute, R releve le skieur', () => {
    const sim = new SkiPhysics(new PlaneTerrain(15));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 35;
    for (let i = 0; i < 400 && (s.mode as string) === 'air'; i++) sim.step(s, NO_INPUT, DT, 'packed');
    expect(s.mode).toBe('crashed');
    expect(s.crashes).toBe(1);
    expect(s.crashReason.length).toBeGreaterThan(0);
    expect(s.speed).toBeLessThan(1);
    // R immediat : pas encore (delai de securite)
    sim.step(s, { ...NO_INPUT, recover: true }, DT, 'packed');
    expect(s.mode).toBe('crashed');
    run(sim, s, PHYS.recoverDelay + 0.05, 'packed');
    sim.step(s, { ...NO_INPUT, recover: true }, DT, 'packed');
    expect(s.mode).toBe('ski');
    expect(s.grounded).toBe(true);
    expect(s.speed).toBe(0);
    // apres releve, le skieur repart dans la pente
    run(sim, s, 1.5, 'packed');
    expect(s.speed).toBeGreaterThan(1);
  });

  it('se releve automatiquement apres quelques secondes sans touche', () => {
    const sim = new SkiPhysics(new PlaneTerrain(15));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 30;
    for (let i = 0; i < 600 && (s.mode as string) !== 'crashed'; i++) sim.step(s, NO_INPUT, DT, 'packed');
    expect(s.mode).toBe('crashed');
    run(sim, s, PHYS.autoRecover + 0.2, 'packed');
    expect(s.mode).toBe('ski');
  });

  it('une reception avec trop de vitesse verticale est une chute', () => {
    const sim = new SkiPhysics(new PlaneTerrain(10));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    s.mode = 'air';
    s.grounded = false;
    s.pos.y += 22;
    s.vel.y = -8;
    for (let i = 0; i < 300 && (s.mode as string) === 'air'; i++) sim.step(s, NO_INPUT, DT, 'packed');
    expect(s.mode).toBe('crashed');
    expect(s.lastImpact).toBeGreaterThan(PHYS.crashImpactSpeed);
  });

  it('collision avec un arbre : chute et raison "Arbre"', () => {
    let armed = true;
    const probe: CollisionProbe = (x, z, _y) => (armed && z > 3 && Math.abs(x) < 3 ? { kind: 'tree', x: 0, z: 3.2, r: 0.5, label: 'Arbre' } : null);
    const sim = new SkiPhysics(new PlaneTerrain(18), probe);
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 2, 'packed');
    expect(s.mode).toBe('crashed');
    expect(s.crashReason).toBe('Arbre');
    expect(s.crashes).toBe(1);
    armed = false;
    // une fois releve, on ne retouche pas l'arbre (sonde desactivee)
    run(sim, s, PHYS.autoRecover + 0.2, 'packed');
    expect(s.mode).toBe('ski');
  });

  it('accumule la distance parcourue et la vitesse max', () => {
    const sim = new SkiPhysics(new PlaneTerrain(20));
    const s = createSkiState();
    sim.place(s, 0, 0, 0);
    run(sim, s, 3, 'packed');
    expect(s.distance).toBeGreaterThan(10);
    expect(s.maxSpeed).toBeGreaterThanOrEqual(s.speed);
  });

  it('le skieur ne sort pas du domaine', () => {
    const flat = new PlaneTerrain(0);
    const sim = new SkiPhysics(flat);
    const s = createSkiState();
    sim.place(s, 23900, 0, 0);
    sim.place(s, 1e9, -1e9, 0);
    expect(Math.abs(s.pos.x)).toBeLessThan(24000);
    expect(Math.abs(s.pos.z)).toBeLessThan(24000);
  });
});
