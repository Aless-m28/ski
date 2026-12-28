import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildWorldFeatures } from '../src/world/WorldFeatures';
import { RampField } from '../src/world/RampField';
import { FeatureTerrain } from '../src/world/FeatureTerrain';
import { buildActivities, ActivityRunner, type ActivityDef, type ActivityEvent } from '../src/activities/Activities';
import { DisciplineManager } from '../src/disciplines/DisciplineManager';
import {
  DISCIPLINE_IDS,
  NEUTRAL_INPUT,
  type DisciplineId,
  type PlayerInput,
  type RigState,
  type StepContext,
} from '../src/disciplines/types';
import { Progress, SAVE_KEY, type StorageLike } from '../src/progression/Progression';
import { ALP } from '../src/disciplines/AlpinismPhysics';
import { PHYS } from '../src/physics/SkiPhysics';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const features = buildWorldFeatures(hf, spawn);
const ramps = new RampField(features.ramps);
const terrain = new FeatureTerrain(hf, ramps);
const activities = buildActivities(hf, features, spawn);
const DT = PHYS.fixedDt;

function makeCtx(snow: StepContext['snow'] = 'packed'): StepContext {
  return {
    terrain,
    snow,
    probe: null,
    airAt: (x, y, z, out) => {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      return features.currentAt(x, y, z, out);
    },
    landingRadiusAt: (x, z) => features.landingAt(x, z)?.r ?? 0,
  };
}

interface PlayResult {
  status: 'done' | 'failed' | 'timeout' | 'running';
  time: number;
  events: ActivityEvent[];
}

/**
 * Pilote automatique : mene l'activite avec la VRAIE physique de la discipline.
 * Il vise la prochaine porte (ou la zone cible), freine dans les virages serres.
 */
function playPhysics(def: ActivityDef): PlayResult {
  const dm = new DisciplineManager(terrain, null, features);
  const runner = new ActivityRunner();
  dm.place(def.discipline, def.site.x, def.site.z, def.site.yaw, 0);
  runner.start(def, dm.view(), 0);
  const ctx = makeCtx(def.discipline === 'skating' ? 'ice' : 'packed');
  const events: ActivityEvent[] = [];
  const n = Math.round(def.timeLimit / DT);
  const hardBrake = def.discipline === 'skating' || def.discipline === 'alpinism';
  for (let i = 0; i < n; i++) {
    const v = dm.view();
    const run = runner.run!;
    let inp: PlayerInput;
    if (def.kind === 'tricks') {
      // Figures : toupie sur place sur la glace (sans avance), rotation continue ailleurs.
      inp = { ...NEUTRAL_INPUT, steer: 1, forward: def.discipline !== 'skating' };
    } else {
      let tx: number;
      let tz: number;
      let turnNext = 0;
      if (def.kind === 'gates') {
        const g = def.gates[Math.min(run.gateIndex, def.gates.length - 1)];
        tx = g.x;
        tz = g.z;
        if (run.gateIndex + 1 < def.gates.length) {
          const g2 = def.gates[run.gateIndex + 1];
          turnNext = Math.atan2(g2.x - g.x, g2.z - g.z) - Math.atan2(g.x - v.pos.x, g.z - v.pos.z);
          while (turnNext > Math.PI) turnNext -= Math.PI * 2;
          while (turnNext < -Math.PI) turnNext += Math.PI * 2;
        }
      } else if (def.targetZone) {
        tx = def.targetZone.x;
        tz = def.targetZone.z;
      } else {
        tx = v.pos.x + Math.sin(def.site.yaw) * 200;
        tz = v.pos.z + Math.cos(def.site.yaw) * 200;
      }
      const dx = tx - v.pos.x;
      const dz = tz - v.pos.z;
      const d = Math.hypot(dx, dz);
      let diff = Math.atan2(dx, dz) - v.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      {
        const k = hardBrake ? 2.2 : 1.3;
        inp = {
          ...NEUTRAL_INPUT,
          forward: !(hardBrake && Math.abs(diff) > 1.4 && v.speed > 2),
          tuck: !hardBrake,
          recover: v.mode === 'crashed',
          steer: Math.max(-0.85, Math.min(0.85, -diff * k)) * Math.min(1, v.speed / 3),
          brake:
            (Math.abs(diff) > 1.25 && v.speed > 5) ||
            (d < 24 && Math.abs(turnNext) > 0.55 && v.speed > 3) ||
            (hardBrake && Math.abs(diff) > 0.5 && v.speed > 2.5),
        };
      }
    }
    dm.step(inp, DT, ctx);
    const after = dm.view();
    for (const e of runner.update(DT, after, dm.trickScore(), null)) events.push(e);
    if (run.status !== 'running') return { status: run.status, time: run.finalTime, events };
  }
  return { status: 'timeout', time: def.timeLimit, events };
}

/** Verification du runner sans pilotage (vol / itineraire scriptes) : mêmes règles de reussite. */
function playScripted(def: ActivityDef): PlayResult {
  const runner = new ActivityRunner();
  const view = (x: number, y: number, z: number, mode: RigState['mode'] = 'ground'): RigState => ({
    pos: { x, y, z },
    yaw: 0,
    speed: 0,
    mode,
    grounded: mode === 'ground',
    lean: 0,
    edge: 0,
    slip: 0,
    carve: 1,
    pitch: 0,
    slopeAngle: 0,
    snow: 'packed',
    crashTimer: 0,
    crashReason: '',
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    distance: 0,
    maxSpeed: 0,
    deploy: 0,
    climb: 0,
    agl: 0,
  });
  runner.start(def, view(def.site.x, hf.heightAt(def.site.x, def.site.z), def.site.z), 0);
  const events: ActivityEvent[] = [];
  let t = 0;
  const push = (st: RigState): boolean => {
    t += 0.5;
    for (const e of runner.update(0.5, st, 0, null)) events.push(e);
    return runner.run!.status !== 'running';
  };
  if (def.kind === 'gates') {
    for (let i = 0; i < def.gates.length; i++) {
      const g = def.gates[i];
      if (push(view(g.x, g.y, g.z, def.gates[i].air ? 'flying' : 'ground'))) break;
    }
  } else if (def.kind === 'distance') {
    for (let d = 10; d <= def.target + 20; d += 10) {
      if (push(view(def.site.x + Math.sin(def.site.yaw) * d, 2500, def.site.z + Math.cos(def.site.yaw) * d, 'flying'))) break;
    }
  } else if (def.kind === 'summit' && def.targetZone) {
    if (push(view(def.targetZone.x, hf.heightAt(def.targetZone.x, def.targetZone.z), def.targetZone.z))) {
      /* termine */
    }
  } else {
    throw new Error(`kind ${def.kind} non gere par le pilotage scripte`);
  }
  return { status: runner.run!.status, time: runner.run!.finalTime, events };
}

/** Verifie recompenses, record, sauvegarde, rechargement et relance pour une activite reussie. */
function checkRewards(def: ActivityDef, res: PlayResult, replay: PlayResult): void {
  const ls = memLS();
  const p = new Progress(ls);
  const xp0 = p.data.xp;
  const cr0 = p.data.credits;
  const fin = p.finishActivity(def, res.time, Math.min(1, Math.max(0, 1 - res.time / def.timeLimit)));
  expect(fin.credits).toBeGreaterThan(0);
  expect(fin.xp).toBeGreaterThan(0);
  expect(p.data.credits).toBe(cr0 + fin.credits);
  expect(p.data.xp).toBe(xp0 + fin.xp);
  expect(p.record(def.id).bestTime).toBeCloseTo(res.time, 2);
  expect(p.record(def.id).completions).toBe(1);
  expect(p.data.activitiesDone).toContain(def.id);
  // Relecture apres rechargement de la page (meme stockage).
  const p2 = new Progress(ls);
  expect(ls.map.has(SAVE_KEY)).toBe(true);
  expect(p2.data.credits).toBe(p.data.credits);
  expect(p2.data.xp).toBe(p.data.xp);
  expect(p2.record(def.id).completions).toBe(1);
  expect(p2.record(def.id).bestTime).toBeCloseTo(res.time, 2);
  expect(p2.data.activitiesDone).toContain(def.id);
  // Relance : la deuxieme reussite compte et les recompenses s'ajoutent.
  expect(replay.status).toBe('done');
  const fin2 = p2.finishActivity(def, replay.time, Math.min(1, 1 - replay.time / def.timeLimit));
  expect(fin2.credits).toBeGreaterThan(0);
  expect(p2.record(def.id).completions).toBe(2);
  // Le record est arrondi au centieme pres.
  expect(p2.record(def.id).bestTime).toBeLessThanOrEqual(Math.max(res.time, replay.time) + 0.011);
}

function memLS(init: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

/** Activites menees avec la vraie physique (7 disciplines). */
const PHYSICS_PICK: Partial<Record<DisciplineId, string>> = {
  ski: 'ski-course',
  snowboard: 'sb-snowpark',
  sled: 'luge-descente',
  snowmobile: 'sm-circuit',
  vtt: 'vtt-descente',
  speedriding: 'sr-run',
  skating: 'pat-pirouettes',
};

/** Activites verifiees par le runner avec trajectoire scriptee (3 disciplines aeriennes / montagne). */
const SCRIPTED_PICK: Partial<Record<DisciplineId, string>> = {
  wingsuit: 'ws-course',
  paraglider: 'pg-distance',
  alpinism: 'alp-sommet',
};

describe('Lot 9 — activites reussies de bout en bout, recompenses et sauvegarde', () => {
  for (const id of DISCIPLINE_IDS) {
    const aid = PHYSICS_PICK[id] ?? SCRIPTED_PICK[id]!;
    const mode = PHYSICS_PICK[id] ? 'physique reelle' : 'runner (trajectoire scriptee)';
    it(`${id} — ${aid} (${mode}) : reussie, payee, sauvegardee, relancable`, () => {
      const def = activities.find((a) => a.id === aid)!;
      expect(def, aid).toBeDefined();
      expect(def.discipline).toBe(id);
      const run = PHYSICS_PICK[id] ? playPhysics : playScripted;
      const res = run(def);
      expect(
        res.status,
        `${aid} -> ${res.status} t=${res.time.toFixed(1)} ev=${JSON.stringify(res.events.slice(-2))}`,
      ).toBe('done');
      expect(res.time).toBeLessThanOrEqual(def.timeLimit + 1e-6);
      expect(res.events.some((e) => e.type === 'done')).toBe(true);
      expect(res.time).toBeGreaterThan(0);
      const replay = run(def);
      checkRewards(def, res, replay);
    });
  }
});

describe('Lot 9 — portes franchissables et equilibrage', () => {
  it('les parcours a portes suivent la descente : pas de montee raide entre deux portes', () => {
    for (const id of ['ski-course', 'ski-slalom', 'sb-snowpark', 'sb-freeride', 'vtt-descente', 'vtt-foret', 'sr-run', 'luge-descente']) {
      const def = activities.find((a) => a.id === id)!;
      expect(def.kind, id).toBe('gates');
      expect(def.gates.length, id).toBeGreaterThanOrEqual(3);
      let prev = { x: def.site.x, z: def.site.z };
      let prevH = hf.heightAt(prev.x, prev.z);
      for (let i = 0; i < def.gates.length; i++) {
        const g = def.gates[i];
        const dist = Math.hypot(g.x - prev.x, g.z - prev.z);
        expect(dist, `${id} porte ${i + 1} trop proche`).toBeGreaterThan(12);
        expect(dist, `${id} porte ${i + 1} trop loin`).toBeLessThan(80);
        const h = hf.heightAt(g.x, g.z);
        // Une porte ne doit pas demander de remonter une pente raide (> 4 m de montee).
        expect(h - prevH, `${id} porte ${i + 1} en montee`).toBeLessThan(4.5);
        prev = g;
        prevH = h;
      }
    }
  });

  it('la boucle de patinage reste sur la glace plate du lac', () => {
    const def = activities.find((a) => a.id === 'pat-course')!;
    expect(def.gates.length).toBeGreaterThanOrEqual(4);
    const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
    for (const g of def.gates) {
      hf.coreAt(g.x, g.z, sc);
      expect(sc.lake, `porte (${g.x.toFixed(0)}, ${g.z.toFixed(0)}) hors du lac`).toBe(true);
      expect(hf.normalAt(g.x, g.z).y).toBeGreaterThan(0.93);
    }
  });

  it('une chute en alpinisme ne projette plus le joueur a des kilometres', () => {
    // La glissade apres chute reste locale (quelques metres), pas 1 200 m/s.
    expect(ALP.fallSlide).toBeLessThanOrEqual(20);
  });

  it('bareme coherent : les credits par seconde restent dans une fourchette raisonnable pour les 30 activites', () => {
    expect(activities.length).toBe(30);
    for (const a of activities) {
      const rate = a.credits / a.timeLimit;
      expect(rate, `${a.id} rapporte trop peu`).toBeGreaterThanOrEqual(0.55);
      expect(rate, `${a.id} rapporte trop par seconde`).toBeLessThanOrEqual(3.5);
      expect(a.timeLimit).toBeGreaterThanOrEqual(60);
      expect(a.timeLimit).toBeLessThanOrEqual(480);
    }
  });
});
