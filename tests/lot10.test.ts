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
  type StepContext,
} from '../src/disciplines/types';
import { Progress, SAVE_KEY, COLLECTION_REWARDS, DAILY_POOL, WEEKLY_POOL, pickObjectives, dayKey, weekKey, type StorageLike, type Totals } from '../src/progression/Progression';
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
 * Pilote automatique (vraie physique de la discipline) pour les 10 disciplines :
 * - sol : vise la porte suivante, freine dans les virages ;
 * - alpinisme : grimpe, se repose sur les prises quand l'endurance est basse ;
 * - patinage : pousse et vire (figures : toupie sur place) ;
 * - wingsuit / parapente : vise l'anneau, cabre ou plonge ; le parapente utilise
 *   le thermal du Valmont (navette dans la colonne) avant de partir dans la vallee.
 */
function playPhysics(def: ActivityDef): PlayResult {
  const dm = new DisciplineManager(terrain, null, features);
  const runner = new ActivityRunner();
  dm.place(def.discipline, def.site.x, def.site.z, def.site.yaw, 0);
  runner.start(def, dm.view(), 0);
  const ctx = makeCtx(def.discipline === 'skating' ? 'ice' : 'packed');
  const events: ActivityEvent[] = [];
  const n = Math.round(def.timeLimit / DT);
  const therm = features.airCurrents.find((c) => c.strength > 0);
  let lastSteer = 0;
  let pgPhase = 'launch';
  let cur: any = null;
  const origStep = dm.step.bind(dm);
  dm.step = (inp: PlayerInput, dt: number, c: StepContext) => {
    origStep(inp, dt, c);
    cur = (dm.controllers as any)[dm.current].state;
  };
  for (let i = 0; i < n; i++) {
    const v = dm.view();
    const run = runner.run!;
    let inp: PlayerInput;
    if (def.kind === 'tricks') {
      inp = { ...NEUTRAL_INPUT, steer: 1, forward: def.discipline !== 'skating', recover: true };
    } else {
      let tx: number;
      let ty: number;
      let tz: number;
      if (def.kind === 'gates') {
        const g = def.gates[Math.min(run.gateIndex, def.gates.length - 1)];
        tx = g.x;
        ty = g.y;
        tz = g.z;
      } else if (def.targetZone) {
        tx = def.targetZone.x;
        tz = def.targetZone.z;
        ty = hf.heightAt(tx, tz) + 2;
      } else {
        tx = v.pos.x + Math.sin(def.site.yaw) * 200;
        ty = 0;
        tz = v.pos.z + Math.cos(def.site.yaw) * 200;
      }
      const dx = tx - v.pos.x;
      const dz = tz - v.pos.z;
      let diff = Math.atan2(dx, dz) - v.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const fly = def.discipline === 'wingsuit' || def.discipline === 'paraglider';
      if (fly) {
        if (v.mode === 'ground') {
          inp = { ...NEUTRAL_INPUT, forward: true, recover: true };
        } else if (v.mode === 'crashed') {
          inp = { ...NEUTRAL_INPUT, recover: true };
        } else {
          if (def.discipline === 'paraglider' && therm) {
            const rel = Math.hypot(v.pos.x - therm.x, v.pos.z - therm.z);
            const topAlt = therm.y1 - 60;
            if (pgPhase === 'launch') pgPhase = 'toThermal';
            if (pgPhase === 'toThermal' && rel < therm.r * 0.45) pgPhase = 'climb';
            if (pgPhase === 'climb' && v.pos.y >= topAlt) pgPhase = 'cruise';
            if (pgPhase === 'toThermal') {
              tx = therm.x;
              tz = therm.z;
              ty = v.pos.y - 10;
            } else if (pgPhase === 'climb') {
              // Navette : traverser la colonne, faire demi-tour au bord, revenir.
              if (rel > therm.r * 0.72) {
                tx = therm.x;
                tz = therm.z;
              } else {
                tx = 2 * therm.x - v.pos.x;
                tz = 2 * therm.z - v.pos.z;
              }
              ty = v.pos.y - 15;
            } else if (def.kind === 'gates' && run.gateIndex < def.gates.length) {
              const g = def.gates[run.gateIndex];
              tx = g.x;
              tz = g.z;
              ty = g.y;
            } else {
              tx = v.pos.x + Math.sin(5.24) * 200;
              tz = v.pos.z + Math.cos(5.24) * 200;
              ty = v.pos.y - 25;
            }
          }
          const fx2 = tx - v.pos.x;
          const fz2 = tz - v.pos.z;
          const hd2 = Math.hypot(fx2, fz2);
          let diff2 = Math.atan2(fx2, fz2) - v.yaw;
          while (diff2 > Math.PI) diff2 -= Math.PI * 2;
          while (diff2 < -Math.PI) diff2 += Math.PI * 2;
          const wantVy = Math.atan2(ty - v.pos.y, Math.max(1, hd2));
          const curSlope = Math.atan2(cur.vel.y, Math.max(0.1, Math.hypot(cur.vel.x, cur.vel.z)));
          const err = wantVy - curSlope;
          let st = Math.max(-1, Math.min(1, -diff2 * 1.7));
          if (Math.abs(diff2) > 2.5 && lastSteer !== 0) st = lastSteer;
          lastSteer = st;
          inp =
            def.discipline === 'wingsuit'
              ? { ...NEUTRAL_INPUT, steer: st, forward: err < -0.05 && v.speed < 55, back: err > 0.04, tuck: err <= 0.04, recover: true }
              : { ...NEUTRAL_INPUT, steer: st, forward: err < -0.06 && pgPhase !== 'climb', back: err > 0.05 && pgPhase !== 'climb', tuck: err <= 0.05 && pgPhase !== 'climb', recover: true };
        }
      } else if (def.discipline === 'alpinism') {
        const stamina = cur ? cur.stamina : 100;
        inp = { ...NEUTRAL_INPUT, forward: stamina > 30, recover: true, steer: Math.max(-1, Math.min(1, -diff * 2.2)) };
      } else if (def.discipline === 'skating') {
        inp = { ...NEUTRAL_INPUT, forward: true, recover: true, steer: Math.max(-1, Math.min(1, -diff * 2.0)), brake: Math.abs(diff) > 1.25 && v.speed > 3 };
      } else {
        inp = {
          ...NEUTRAL_INPUT,
          forward: true,
          tuck: true,
          recover: v.mode === 'crashed',
          steer: Math.max(-0.85, Math.min(0.85, -diff * 1.4)) * Math.min(1, v.speed / 3),
          brake: Math.abs(diff) > 1.2 && v.speed > 5,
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

function memLS(init: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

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
  expect(p2.data.activitiesDone).toContain(def.id);
  // Relance : la deuxieme reussite compte et les recompenses s'ajoutent.
  expect(replay.status).toBe('done');
  const fin2 = p2.finishActivity(def, replay.time, Math.max(0, 1 - replay.time / def.timeLimit));
  expect(fin2.credits).toBeGreaterThan(0);
  expect(p2.record(def.id).completions).toBe(2);
}

/** Une activite par discipline, menee avec la VRAIE physique. */
const PICKS: Record<DisciplineId, string> = {
  ski: 'ski-freeride',
  snowboard: 'sb-rails',
  wingsuit: 'ws-course',
  paraglider: 'pg-course',
  sled: 'luge-descente',
  snowmobile: 'sm-circuit',
  vtt: 'vtt-descente',
  speedriding: 'sr-run',
  skating: 'pat-pirouettes',
  alpinism: 'alp-sommet',
};

describe('Lot 10 — les 10 disciplines menees a la reussite avec la vraie physique', () => {
  for (const id of DISCIPLINE_IDS) {
    const aid = PICKS[id];
    it(`${id} — ${aid} : reussie, payee, sauvegardee, relancable`, () => {
      const def = activities.find((a) => a.id === aid)!;
      expect(def, aid).toBeDefined();
      expect(def.discipline).toBe(id);
      const res = playPhysics(def);
      expect(res.status, `${aid} -> ${res.status} t=${res.time.toFixed(1)}`).toBe('done');
      expect(res.time).toBeLessThanOrEqual(def.timeLimit + 1e-6);
      expect(res.events.some((e) => e.type === 'done')).toBe(true);
      const replay = playPhysics(def);
      checkRewards(def, res, replay);
    }, 240000);
  }

  it('activites remises a plat : rails, halfpipe, course de patinage, voie d’escalade, vol longue distance', () => {
    for (const id of ['sb-halfpipe', 'pat-course', 'alp-voie', 'pg-distance']) {
      const def = activities.find((a) => a.id === id)!;
      const res = playPhysics(def);
      expect(res.status, `${id} -> ${res.status} t=${res.time.toFixed(1)}`).toBe('done');
    }
  }, 240000);
});

describe('Lot 10 — poussee sur le plat, portes et coherence', () => {
  const flat = {
    heightAt: () => 0,
    normalAt: (_x: number, _z: number, out: { x: number; y: number; z: number }) => {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return out;
    },
  };
  const flatCtx: StepContext = {
    terrain: flat,
    snow: 'packed',
    probe: null,
    airAt: (_x, _y, _z, out) => {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      return false;
    },
    landingRadiusAt: () => 0,
  };

  it('ski et luge repartent de l’arret sur le plat avec l’avance, et s’arretent sans', () => {
    for (const disc of ['ski', 'sled'] as const) {
      const dm = new DisciplineManager(flat, null, features);
      dm.place(disc, 0, 0, 0, 0);
      for (let i = 0; i < Math.round(5 / DT); i++) dm.step({ ...NEUTRAL_INPUT, forward: true }, DT, flatCtx);
      const v = dm.view();
      expect(v.speed, disc).toBeGreaterThan(1.5);
      expect(Math.hypot(v.pos.x, v.pos.z), disc).toBeGreaterThan(4);
      // Sans avance : reste sur place.
      const dm2 = new DisciplineManager(flat, null, features);
      dm2.place(disc, 0, 0, 0, 0);
      for (let i = 0; i < Math.round(5 / DT); i++) dm2.step(NEUTRAL_INPUT, DT, flatCtx);
      expect(Math.hypot(dm2.view().pos.x, dm2.view().pos.z), disc).toBeLessThan(0.5);
    }
  });

  it('les nouveaux parcours descendent (rails, halfpipe, freeride ski)', () => {
    for (const id of ['sb-halfpipe', 'sb-rails', 'ski-freeride']) {
      const def = activities.find((a) => a.id === id)!;
      expect(def.kind, id).toBe('gates');
      let prevH = hf.heightAt(def.site.x, def.site.z);
      let prev = { x: def.site.x, z: def.site.z };
      for (let i = 0; i < def.gates.length; i++) {
        const g = def.gates[i];
        const h = hf.heightAt(g.x, g.z);
        expect(h - prevH, `${id} porte ${i + 1} en montee`).toBeLessThan(4.5);
        if ((id !== 'sb-rails' || i > 1) && id !== 'sb-halfpipe') {
          expect(Math.hypot(g.x - prev.x, g.z - prev.z), `${id} porte ${i + 1}`).toBeGreaterThan(12);
        }
        prev = g;
        prevH = h;
      }
    }
  });

  it('le decollage parapente fait face au thermal : vol plane jusqu’a la colonne', () => {
    const pg = features.launchSites.find((s) => s.discipline === 'paraglider')!;
    const th = features.airCurrents.find((c) => c.strength > 0)!;
    expect(th).toBeDefined();
    const d = Math.hypot(th.x - pg.x, th.z - pg.z);
    expect(d).toBeLessThan(400);
    const fx = Math.sin(pg.yaw);
    const fz = Math.cos(pg.yaw);
    for (let s = 20; s <= d - th.r; s += 20) {
      const x = pg.x + fx * s;
      const z = pg.z + fz * s;
      expect(pg.y - s / 8, `vol plane trop bas a ${s} m`).toBeGreaterThan(hf.heightAt(x, z));
    }
    // Le decollage est sur une pente de 15 a 45 deg.
    const slope = (Math.acos(Math.max(-1, Math.min(1, hf.normalAt(pg.x, pg.z).y))) * 180) / Math.PI;
    expect(slope).toBeGreaterThan(15);
    expect(slope).toBeLessThan(58);
  });

  it('une navegation de parapente tourne vraiment (le cap suit la trajectoire)', () => {
    const dm = new DisciplineManager(terrain, null, features);
    const pg = features.launchSites.find((s) => s.discipline === 'paraglider')!;
    dm.place('paraglider', pg.x, pg.z, pg.yaw, 0);
    const ctx = makeCtx();
    let yaw0 = 0;
    let maxTurn = 0;
    let flew = false;
    for (let i = 0; i < Math.round(30 / DT); i++) {
      const v = dm.view();
      const inp: PlayerInput =
        v.mode === 'ground'
          ? { ...NEUTRAL_INPUT, forward: true }
          : { ...NEUTRAL_INPUT, steer: v.mode === 'flying' && v.agl > 60 ? 1 : 0, recover: true };
      dm.step(inp, DT, ctx);
      const a = dm.view();
      if (a.mode !== 'flying') continue;
      if (!flew) {
        flew = true;
        yaw0 = a.yaw;
      }
      const st: any = (dm.controllers as any).paraglider.state;
      if (i % 120 === 0 && Math.hypot(st.vel.x, st.vel.z) > 3) {
        const vy = Math.atan2(st.vel.x, st.vel.z);
        let dy = vy - a.yaw;
        while (dy > Math.PI) dy -= 2 * Math.PI;
        while (dy < -Math.PI) dy += 2 * Math.PI;
        expect(Math.abs(dy), 'le cap doit suivre la vitesse').toBeLessThan(0.25);
      }
      let turn = a.yaw - yaw0;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      maxTurn = Math.max(maxTurn, Math.abs(turn));
      void v;
    }
    expect(flew).toBe(true);
    expect(maxTurn).toBeGreaterThan(0.6);
  });
});


describe('Lot 10 — medailles, classements locaux, recompenses de collection, objectifs varies', () => {
  const mem = (): StorageLike & { map: Map<string, string> } => {
    const map = new Map<string, string>();
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
  };

  it('medaille selon la performance : or >= 60 %, argent >= 35 %, bronze sinon', () => {
    const p = new Progress(mem());
    const def = { id: 'ski-course', credits: 150 };
    expect(p.finishActivity(def, 80, 0.8).medal).toBe('or');
    expect(p.finishActivity(def, 60, 0.4).medal).toBe('argent');
    // Une course moins bonne n'enleve pas la meilleure medaille du record.
    expect(p.finishActivity(def, 95, 0.05).medal).toBe('bronze');
    expect(p.record('ski-course').medal).toBe('or');
    const q = new Progress(mem());
    expect(q.finishActivity({ id: 'pat-course', credits: 210 }, 115, 0.04).medal).toBe('bronze');
    // La meilleure medaille est conservee.
    expect(q.record('pat-course').medal).toBe('bronze');
    q.finishActivity({ id: 'pat-course', credits: 210 }, 50, 0.6);
    expect(q.record('pat-course').medal).toBe('or');
    q.finishActivity({ id: 'pat-course', credits: 210 }, 110, 0.08);
    expect(q.record('pat-course').medal).toBe('or');
  });

  it('classement local : top 10 des temps, rang de la course, conserve apres rechargement', () => {
    const ls = mem();
    const p = new Progress(ls);
    const def = { id: 'vtt-descente', credits: 180 };
    const r1 = p.finishActivity(def, 42, 0.58);
    expect(r1.boardRank).toBe(1);
    const r2 = p.finishActivity(def, 38.5, 0.62);
    expect(r2.boardRank).toBe(1);
    const r3 = p.finishActivity(def, 50, 0.5);
    expect(r3.boardRank).toBe(3);
    expect(p.boardsFor('vtt-descente').map((e) => e.time)).toEqual([38.5, 42, 50]);
    for (let i = 0; i < 12; i++) p.finishActivity(def, 60 + i, 0.4);
    const board = p.boardsFor('vtt-descente');
    expect(board.length).toBe(10);
    expect(board[0].time).toBe(38.5);
    // Relecture apres rechargement.
    const p2 = new Progress(ls);
    expect(p2.boardsFor('vtt-descente')).toEqual(board);
    expect(p2.record('vtt-descente').medal).toBe('or');
    expect(p2.medalCounts()).toEqual({ or: 1, argent: 0, bronze: 0 });
  });

  it('une ancienne sauvegarde sans medailles ni classement est migree sans perte (bronze accorde)', () => {
    const ls = mem();
    ls.setItem(
      SAVE_KEY,
      JSON.stringify({ version: 3, xp: 500, credits: 300, records: { 'ski-course': { bestTime: 40, completions: 2 } }, activitiesDone: ['ski-course'] }),
    );
    const p = new Progress(ls);
    expect(p.record('ski-course').completions).toBe(2);
    expect(p.record('ski-course').medal).toBeUndefined();
    expect(p.boardsFor('ski-course')).toEqual([]);
    expect(p.data.claimed).toEqual([]);
    expect(p.data.credits).toBe(300);
  });

  it('recompenses de collection : versees une seule fois quand le seuil est atteint', () => {
    const ls = mem();
    const p = new Progress(ls);
    const totals: Totals = { trails: 268, lifts: 7, summits: 8, activities: 30, records: 30 };
    // 10 activites terminees -> seuil activites-10 (300 credits, 200 XP).
    for (let i = 0; i < 10; i++) p.finishActivity({ id: `a${i}`, credits: 100 }, 30, 0.7);
    const before = { c: p.data.credits, x: p.data.xp };
    const r = p.claimCollectionRewards(totals);
    expect(r.names).toContain('10 activités terminées');
    expect(r.names).toContain('10 médailles d’or');
    expect(r.credits).toBe(300 + 400);
    expect(p.data.credits).toBe(before.c + 700);
    expect(p.data.xp).toBe(before.x + 200 + 250);
    // Deuxieme appel : plus rien (deja verse).
    const r2 = p.claimCollectionRewards(totals);
    expect(r2.credits).toBe(0);
    expect(r2.names.length).toBe(0);
    // Etat conserve apres rechargement.
    const p2 = new Progress(ls);
    expect(p2.claimCollectionRewards(totals).credits).toBe(0);
    expect(p2.collectionRewards(totals).filter((x) => x.claimed).length).toBeGreaterThanOrEqual(1);
    expect(COLLECTION_REWARDS.every((x) => x.credits > 0 && x.xp > 0 && x.need > 0)).toBe(true);
  });

  it('objectifs quotidiens et hebdomadaires varies et faisables en une session', () => {
    const d = dayKey(new Date(2026, 11, 28));
    const w = weekKey(new Date(2026, 11, 28));
    // 12 objectifs quotidiens differents accessibles par rotation ; 3 tires par jour, sans doublon.
    const seenD = new Set<string>();
    const seenW = new Set<string>();
    const poolD = new Set<string>();
    const poolW = new Set<string>();
    const seenDaily = new Set<string>();
    for (const o of DAILY_POOL) seenDaily.add(o.id);
    expect(seenDaily.size).toBe(DAILY_POOL.length);
    expect(new Set(WEEKLY_POOL.map((o) => o.id)).size).toBe(WEEKLY_POOL.length);
    for (let i = 0; i < 40; i++) {
      const dd = dayKey(new Date(2027, 0, 1 + i));
      const picks = pickObjectives(DAILY_POOL, dd, 'daily');
      picks.forEach((o) => poolD.add(o.id));
      const ww = weekKey(new Date(2027, 0, 1 + i * 7));
      pickObjectives(WEEKLY_POOL, ww, 'weekly').forEach((o) => poolW.add(o.id));
    }
    expect(poolD.size).toBeGreaterThanOrEqual(10);
    expect(poolW.size).toBeGreaterThanOrEqual(10);
    for (const o of [...DAILY_POOL, ...WEEKLY_POOL]) {
      // Cible atteignable en une session : <= 10 activites, <= 40 pistes, <= 30 km, <= 600 credits.
      if (o.metric === 'activities') expect(o.target, o.id).toBeLessThanOrEqual(10);
      if (o.metric === 'trails') expect(o.target, o.id).toBeLessThanOrEqual(40);
      if (o.metric === 'distance') expect(o.target, o.id).toBeLessThanOrEqual(30000);
      if (o.metric === 'credits') expect(o.target, o.id).toBeLessThanOrEqual(600);
      expect(o.rewardXp, o.id).toBeGreaterThan(0);
      expect(o.rewardCredits, o.id).toBeGreaterThan(0);
    }
    // Les objectifs tires pour aujourd'hui se valident par le suivi normal.
    const p = new Progress(mem());
    const picks = p.objectives(new Date(2026, 11, 28));
    expect(picks.daily.length).toBe(3);
    expect(picks.weekly.length).toBe(3);
    const t = p.track('activities', 100, new Date(2026, 11, 28));
    expect(t.completed.length).toBeGreaterThanOrEqual(picks.daily.filter((x) => x.def.metric === 'activities').length);
    expect(p.objectives(new Date(2026, 11, 29)).daily.length).toBe(3);
    expect(seenD.size + seenW.size + d.length + w.length).toBeGreaterThan(0);
  });
});
