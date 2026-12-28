import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildWorldFeatures, type WorldFeatures } from '../src/world/WorldFeatures';
import { RampField } from '../src/world/RampField';
import { FeatureTerrain } from '../src/world/FeatureTerrain';
import { buildActivities, ActivityRunner } from '../src/activities/Activities';
import { buildDestinations } from '../src/ui/Destinations';
import { DisciplineManager } from '../src/disciplines/DisciplineManager';
import { DISCIPLINE_IDS, NEUTRAL_INPUT, type PlayerInput, type RigState, type StepContext } from '../src/disciplines/types';
import { VttPhysics } from '../src/disciplines/VttPhysics';
import { SpeedRidingPhysics } from '../src/disciplines/SpeedRidingPhysics';
import { SkatingPhysics } from '../src/disciplines/SkatingPhysics';
import { AlpinismPhysics } from '../src/disciplines/AlpinismPhysics';
import { DISCIPLINE_META, EQUIPMENT, EquipmentStore } from '../src/equipment/Equipment';
import { Progress, SAVE_KEY, migrateSave, emptySave, type StorageLike } from '../src/progression/Progression';
import { PHYS } from '../src/physics/SkiPhysics';
import { DEFAULT_DISCIPLINE_KEYS } from '../src/core/Settings';
import { defaultBindings } from '../src/core/Actions';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const features = buildWorldFeatures(hf, spawn);
const ramps = new RampField(features.ramps);
const terrain = new FeatureTerrain(hf, ramps);
const activities = buildActivities(hf, features, spawn);

const DT = PHYS.fixedDt;

function makeCtx(over: Partial<StepContext> = {}): StepContext {
  return {
    terrain,
    snow: 'packed',
    probe: null,
    airAt: (x, y, z, out) => {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      return features.currentAt(x, y, z, out);
    },
    landingRadiusAt: () => 0,
    ...over,
  };
}

const INP = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NEUTRAL_INPUT, ...p });

function runCtl(ctl: { step(i: PlayerInput, dt: number, c: StepContext): void }, input: Partial<PlayerInput>, seconds: number, ctx: StepContext): void {
  const full = INP(input);
  const n = Math.max(1, Math.round(seconds / DT));
  for (let i = 0; i < n; i++) ctl.step(full, DT, ctx);
}

// Terrain plat (normale haute) pour les tests unitaires de physique.
const flatTerrain = {
  heightAt: () => 0,
  normalAt: (_x: number, _z: number, out: { x: number; y: number; z: number }) => {
    out.x = 0;
    out.y = 1;
    out.z = 0;
    return out;
  },
};
// Pente reguliere (montee vers -x) pour l'alpinisme.
const slopeTerrain = {
  heightAt: (x: number) => -x * 0.8,
  normalAt: (_x: number, _z: number, out: { x: number; y: number; z: number }) => {
    out.x = 0.624695;
    out.y = 0.780869;
    out.z = 0;
    return out;
  },
};

describe('Lot 8 — monde des nouvelles disciplines', () => {
  it('contient les zones exigees : 3 VTT (station + foret), 2 speed riding, lac gele, 3 voies, alpinisme', () => {
    const vtt = features.areas.filter((a) => a.kind === 'vtt-piste' || a.kind === 'vtt-foret');
    expect(vtt.length).toBeGreaterThanOrEqual(3);
    expect(vtt.some((a) => /station/i.test(a.name))).toBe(true);
    expect(vtt.some((a) => a.kind === 'vtt-foret')).toBe(true);
    const sr = features.areas.filter((a) => a.kind === 'speedriding');
    expect(sr.length).toBe(2);
    const ice = features.areas.filter((a) => a.kind === 'skating');
    expect(ice.length).toBeGreaterThanOrEqual(1);
    expect(features.tracks.some((t) => t.discipline === 'skating' && t.points.length >= 6)).toBe(true);
    const climb = features.areas.filter((a) => a.kind === 'climbing');
    expect(climb.length).toBe(3);
    const alp = features.areas.filter((a) => a.kind === 'alpinism');
    expect(alp.length).toBe(1);
    // Coordonnees dans le domaine.
    for (const a of [...vtt, ...sr, ...ice, ...climb, ...alp]) {
      expect(Math.abs(a.x)).toBeLessThan(24000);
      expect(Math.abs(a.z)).toBeLessThan(24000);
      expect(a.r).toBeGreaterThan(10);
    }
  });

  it('les destinations teleportables couvrent les nouvelles zones', () => {
    const dests = buildDestinations(hf, features, { defs: [] }, spawn, activities);
    for (const kind of ['vtt', 'speedriding', 'skating', 'climbing', 'alpinism'] as const) {
      expect(dests.some((d) => d.kind === kind), kind).toBe(true);
    }
    for (const a of features.areas.filter((x) => ['vtt-piste', 'vtt-foret', 'speedriding', 'skating', 'climbing', 'alpinism'].includes(x.kind))) {
      const d = dests.find((x) => x.id === `zone-${a.id}`);
      expect(d, a.id).toBeDefined();
      expect(d!.group).toBe('VTT, glace & montagne');
    }
  });
});

describe('Lot 8 — activites des nouvelles disciplines', () => {
  it('propose 8 a 12 activites nouvelles, toutes disciplines confondues', () => {
    const fresh = activities.filter((a) => ['vtt', 'speedriding', 'skating', 'alpinism'].includes(a.discipline));
    expect(fresh.length).toBeGreaterThanOrEqual(8);
    expect(fresh.length).toBeLessThanOrEqual(12);
    for (const d of ['vtt', 'speedriding', 'skating', 'alpinism'] as const) {
      expect(fresh.filter((a) => a.discipline === d).length, d).toBeGreaterThanOrEqual(2);
    }
    expect(new Set(fresh.map((a) => a.id)).size).toBe(fresh.length);
    for (const a of fresh) {
      expect(a.credits).toBeGreaterThan(0);
      expect(a.timeLimit).toBeGreaterThan(0);
      expect(Math.abs(a.site.x)).toBeLessThan(23500);
      expect(Math.abs(a.site.z)).toBeLessThan(23500);
      if (a.kind === 'gates') {
        expect(a.gates.length).toBeGreaterThanOrEqual(3);
        for (const g of a.gates) {
          expect(Math.abs(g.x)).toBeLessThan(24000);
          expect(Math.abs(g.z)).toBeLessThan(24000);
          expect(g.r).toBeGreaterThan(3);
        }
      }
      if (a.kind === 'landing' || a.kind === 'summit') expect(a.targetZone).toBeDefined();
      if (a.unlockItem) expect(EQUIPMENT.some((i) => i.id === a.unlockItem)).toBe(true);
    }
    const ids = fresh.map((a) => a.id);
    for (const want of ['vtt-descente', 'vtt-saut', 'sr-run', 'sr-atterrissage', 'pat-course', 'pat-pirouettes', 'alp-sommet', 'alp-voie']) {
      expect(ids, want).toContain(want);
    }
  });

  it('le runner valide un sommet d alpinisme dans la zone cible', () => {
    const def = activities.find((a) => a.id === 'alp-sommet')!;
    const runner = new ActivityRunner();
    const view = (x: number, z: number): RigState => ({
      pos: { x, y: hf.heightAt(x, z), z },
      yaw: 0, speed: 0, mode: 'ground', grounded: true, lean: 0, edge: 0, slip: 0, carve: 1, pitch: 0,
      slopeAngle: 0, snow: 'packed', crashTimer: 0, crashReason: '', lastImpact: 0, jumps: 0, landings: 0,
      crashes: 0, distance: 0, maxSpeed: 0, deploy: 0, climb: 0, agl: 0,
    });
    runner.start(def, view(def.site.x, def.site.z), 0);
    const tz = def.targetZone!;
    expect(runner.update(0.1, view(def.site.x, def.site.z), 0, null).some((e) => e.type === 'done')).toBe(false);
    const ev = runner.update(0.1, view(tz.x, tz.z), 0, null);
    expect(ev.some((e) => e.type === 'done')).toBe(true);
  });
});

describe('Lot 8 — VTT', () => {
  it('pedale, saute, se suspend, freine et marque des tricks', () => {
    const ctl = new VttPhysics(terrain);
    const area = features.areas.find((a) => a.kind === 'vtt-piste')!;
    ctl.place(area.x, area.z, 0, 0);
    const ctx = makeCtx({ snow: 'packed' });
    runCtl(ctl, { forward: true }, 1.5, ctx);
    const v1 = ctl.view();
    expect(v1.speed).toBeGreaterThan(1);
    // Saut.
    ctl.step(INP({ jump: true, forward: true }), DT, ctx);
    expect(ctl.state.mode).toBe('air');
    expect(ctl.state.jumps).toBe(1);
    runCtl(ctl, { forward: true }, 1.4, ctx);
    expect(ctl.state.landings).toBeGreaterThanOrEqual(1);
    expect(ctl.state.suspension).toBeGreaterThanOrEqual(0);
    expect(ctl.state.trickScore).toBeGreaterThan(0);
    // Frein : la vitesse baisse.
    const before = ctl.state.speed;
    runCtl(ctl, { brake: true }, 0.8, ctx);
    expect(ctl.state.speed).toBeLessThan(before);
  });

  it('chute sur un obstacle puis se releve', () => {
    const hit = { kind: 'tree' as const, label: 'Arbre', x: 0, z: 0, r: 1 };
    const ctl = new VttPhysics(terrain, () => hit);
    const area = features.areas.find((a) => a.kind === 'vtt-piste')!;
    ctl.place(area.x, area.z, 0, 4);
    const ctx = makeCtx({ probe: () => hit });
    ctl.step(INP({ forward: true }), DT, ctx);
    expect(ctl.state.mode).toBe('crashed');
    expect(ctl.state.crashReason).toBe('Arbre');
    runCtl(ctl, { recover: true }, 0.6, ctx);
    expect(ctl.state.mode).toBe('ground');
  });

  it('ne roule pas en poudreuse et chute sur une pente trop raide', () => {
    const ctl = new VttPhysics(terrain);
    const area = features.areas.find((a) => a.kind === 'vtt-piste')!;
    ctl.place(area.x, area.z, 0, 0);
    const ctx = makeCtx({ snow: 'powder' });
    runCtl(ctl, { forward: true }, 1, ctx);
    // En poudreuse, pas de pedalee : le VTT reste quasi a l arret.
    expect(ctl.state.speed).toBeLessThan(1.5);
    // Pente > 66 degres : chute.
    const steep = {
      heightAt: (x: number) => -x * 4,
      normalAt: (_x: number, _z: number, out: { x: number; y: number; z: number }) => {
        out.x = 0.970143;
        out.y = 0.242536;
        out.z = 0;
        return out;
      },
    };
    const c2 = new VttPhysics(steep as never);
    c2.place(0, 0, 0, 3);
    runCtl(c2, {}, 0.4, makeCtx({ terrain: steep as never, snow: 'packed' }));
    expect(c2.state.mode).toBe('crashed');
    expect(c2.state.crashReason).toMatch(/Pente trop raide/);
  });
});

describe('Lot 8 — speed riding', () => {
  it('prend son elan, ouvre la voile en l air puis se pose sur une pente', () => {
    const ctl = new SpeedRidingPhysics(terrain);
    const area = features.areas.find((a) => a.kind === 'speedriding')!;
    // Cap vers le bas de la pente pour accelerer.
    const n = hf.normalAt(area.x, area.z);
    const yaw = Math.atan2(n.x, n.z);
    ctl.place(area.x - Math.sin(yaw) * 30, area.z - Math.cos(yaw) * 30, yaw, 9);
    const ctx = makeCtx({ snow: 'packed' });
    runCtl(ctl, { forward: true }, 0.5, ctx);
    const v0 = ctl.view();
    expect(v0.mode).toBe('ground');
    ctl.step(INP({ jump: true, forward: true }), DT, ctx);
    expect(ctl.state.mode).toBe('air');
    runCtl(ctl, { forward: true }, 0.3, ctx);
    expect(ctl.state.deploy).toBeGreaterThan(0.3);
    expect(ctl.state.agl).toBeGreaterThan(0.5);
    // Laisse la voile voler puis se poser.
    let landed = false;
    for (let i = 0; i < 600 && !landed; i++) {
      ctl.step(INP({}), DT, ctx);
      if (ctl.state.mode === 'ground' && ctl.state.landings > 0) landed = true;
    }
    expect(landed || ctl.state.mode === 'ground' || ctl.state.mode === 'crashed').toBe(true);
    expect(ctl.state.landings + (ctl.state.mode === 'crashed' ? 1 : 0)).toBeGreaterThanOrEqual(1);
  });

  it('chute si on se pose sur du plat', () => {
    const ctl = new SpeedRidingPhysics(flatTerrain as never);
    ctl.place(0, 0, 0, 11);
    const ctx: StepContext = { terrain: flatTerrain as never, snow: 'packed', probe: null, airAt: () => false, landingRadiusAt: () => 0 };
    ctl.step(INP({ jump: true }), DT, ctx);
    expect(ctl.state.mode).toBe('air');
    let crashed = false;
    for (let i = 0; i < 400 && !crashed; i++) {
      ctl.step(INP({}), DT, ctx);
      if (ctl.state.mode === 'crashed') crashed = true;
    }
    expect(crashed).toBe(true);
    expect(ctl.state.crashReason).toMatch(/plat/);
  });
});

describe('Lot 8 — patinage', () => {
  it('glisse sur la glace, pirouette, saute et freine en derapage', () => {
    const ctl = new SkatingPhysics(flatTerrain as never, null, null);
    const ctx: StepContext = { terrain: flatTerrain as never, snow: 'ice', probe: null, airAt: () => false, landingRadiusAt: () => 0 };
    ctl.place(0, 0, 0, 0);
    runCtl(ctl, { forward: true }, 1.2, ctx);
    expect(ctl.state.speed).toBeGreaterThan(2);
    // Pirouette sur place : il faut ralentir d'abord.
    ctl.place(0, 0, 0, 0);
    runCtl(ctl, { steer: 1 }, 2.2, ctx);
    expect(ctl.state.trickScore).toBeGreaterThan(0);
    // Freinage en derapage.
    ctl.place(0, 0, 0, 8);
    const before = ctl.state.speed;
    runCtl(ctl, { brake: true }, 0.8, ctx);
    expect(ctl.state.speed).toBeLessThan(before);
    // Saut et rotation en l air.
    ctl.place(0, 0, 0, 6);
    ctl.step(INP({ jump: true }), DT, ctx);
    expect(ctl.state.mode).toBe('air');
    runCtl(ctl, { steer: 1 }, 0.5, ctx);
    expect(ctl.state.trickScore).toBeGreaterThan(0);
  });

  it('chute hors de la glace (poudreuse) et sur obstacle', () => {
    const ctl = new SkatingPhysics(flatTerrain as never, null, null);
    ctl.place(0, 0, 0, 5);
    const ctx: StepContext = { terrain: flatTerrain as never, snow: 'powder', probe: null, airAt: () => false, landingRadiusAt: () => 0 };
    ctl.step(INP({ forward: true }), DT, ctx);
    expect(ctl.state.mode).toBe('crashed');
    expect(ctl.state.crashReason).toMatch(/glace/);

    const rock = { kind: 'rock' as const, label: 'Rocher', x: 0, z: 0, r: 1 };
    const c2 = new SkatingPhysics(flatTerrain as never, () => rock, null);
    c2.place(0, 0, 0, 5);
    const ctx2: StepContext = { terrain: flatTerrain as never, snow: 'ice', probe: () => rock, airAt: () => false, landingRadiusAt: () => 0 };
    c2.step(INP({}), DT, ctx2);
    expect(c2.state.mode).toBe('crashed');
    expect(c2.state.crashReason).toBe('Rocher');
  });
});

describe('Lot 8 — alpinisme et escalade', () => {
  it('marche avec piolets, grimpe dans une voie, consomme l endurance et chute si epuise', () => {
    const route = { id: 'voie-test', kind: 'climbing' as const, name: 'Voie', x: 0, z: 0, r: 40 };
    const fakeFeatures = {
      areaAt: (_x: number, _z: number, kind?: string) => (kind === 'climbing' ? route : null),
    } as unknown as WorldFeatures;
    const ctl = new AlpinismPhysics(slopeTerrain as never, null, fakeFeatures);
    const ctx: StepContext = { terrain: slopeTerrain as never, snow: 'packed', probe: null, airAt: () => false, landingRadiusAt: () => 0 };
    ctl.place(0, 0, 0, 0);
    runCtl(ctl, { forward: true }, 1, ctx);
    expect(ctl.state.climbing).toBe(true);
    expect(ctl.state.stamina).toBeLessThan(100);
    expect(ctl.state.pos.z).toBeGreaterThan(0.3);
    // Endurance epuisee en grimpant : chute.
    ctl.state.stamina = 0.05;
    let fell = false;
    for (let i = 0; i < 40 && !fell; i++) {
      ctl.step(INP({ forward: true }), DT, ctx);
      if (ctl.state.mode === 'crashed') fell = true;
    }
    expect(fell).toBe(true);
    expect(ctl.state.crashReason).toMatch(/Chute/);
    runCtl(ctl, { recover: true }, 1, ctx);
    expect(ctl.state.mode).toBe('ground');
    expect(ctl.state.stamina).toBeGreaterThan(0);
  });

  it('hors voie, marche normalement sans grimper', () => {
    const ctl = new AlpinismPhysics(flatTerrain as never, null, null);
    const ctx: StepContext = { terrain: flatTerrain as never, snow: 'packed', probe: null, airAt: () => false, landingRadiusAt: () => 0 };
    ctl.place(0, 0, 0, 0);
    runCtl(ctl, { forward: true }, 1, ctx);
    expect(ctl.state.climbing).toBe(false);
    expect(ctl.state.distance).toBeGreaterThan(1.5);
    expect(ctl.state.stamina).toBeLessThan(100);
  });
});

describe('Lot 8 — changement de discipline et equipement', () => {
  it('regles de changement : zones dediees et refus explicites', () => {
    const dm = new DisciplineManager(terrain, null, features);
    const sr = features.areas.find((a) => a.kind === 'speedriding')!;
    dm.place('ski', sr.x, sr.z, 0, 0);
    expect(dm.canSwitch('speedriding').ok).toBe(true);
    const ice = features.areas.find((a) => a.kind === 'skating')!;
    dm.place('ski', ice.x, ice.z, 0, 0);
    expect(dm.canSwitch('skating').ok).toBe(true);
    // Au depart (pas de zone skating / speed riding) : refus avec raison.
    dm.place('ski', spawn.x, spawn.z, spawn.yaw, 0);
    const cSk = dm.canSwitch('skating');
    const cSr = dm.canSwitch('speedriding');
    expect(cSk.ok && cSk.reason).toBeFalsy();
    expect(cSr.ok && cSr.reason).toBeFalsy();
    expect(cSk.ok).toBe(false);
    expect(cSr.ok).toBe(false);
    expect(cSk.reason).toMatch(/Patinage/);
    expect(cSr.reason).toMatch(/Speed riding/);
    // Alpinisme : possible au sol.
    expect(dm.canSwitch('alpinism').ok).toBe(true);
    // Changement instantane (0,95 s) : la discipline change apres 0,5.
    dm.beginSwitch('alpinism');
    const ctx = makeCtx();
    for (let i = 0; i < 140; i++) dm.step(INP(), DT, ctx);
    expect(dm.current).toBe('alpinism');
    expect(dm.transition).toBeNull();
  });

  it('equipement : 3 objets par nouvelle discipline, touches par defaut 7/8/9/0', () => {
    for (const d of ['vtt', 'speedriding', 'skating', 'alpinism'] as const) {
      const items = EQUIPMENT.filter((i) => i.discipline === d);
      expect(items.length).toBe(3);
      expect(items.filter((i) => i.unlock.kind === 'default').length).toBe(1);
      expect(new Set(items.map((i) => i.rarity)).size).toBe(3);
      expect(DISCIPLINE_META[d].statLabels.length).toBe(3);
    }
    expect(DISCIPLINE_IDS).toContain('vtt');
    expect(DISCIPLINE_IDS).toContain('alpinism');
    expect(DEFAULT_DISCIPLINE_KEYS.vtt).toBe('Digit7');
    expect(DEFAULT_DISCIPLINE_KEYS.speedriding).toBe('Digit8');
    expect(DEFAULT_DISCIPLINE_KEYS.skating).toBe('Digit9');
    expect(DEFAULT_DISCIPLINE_KEYS.alpinism).toBe('Digit0');
    const b = defaultBindings();
    expect(b['disc:vtt']).toEqual(['Digit7']);
    expect(b['disc:alpinism']).toEqual(['Digit0']);
  });
});

describe('Lot 8 — sauvegardes et objectifs', () => {
  function memLS(init: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
    const map = new Map(Object.entries(init));
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
  }

  it('migre une sauvegarde existante sans perte et enregistre les nouvelles activites', () => {
    const old = emptySave();
    old.xp = 4200;
    old.credits = 780;
    old.unlockedItems = ['ski-carbone', 'sb-pro'];
    old.records = { 'ski-course': { bestTime: 61.2, completions: 4 } };
    old.trails = { 'piste-1': { bestSpeed: 22, runs: 5 } };
    old.lifts = ['ts-1', 'ts-2'];
    old.summits = ['lz-aigle'];
    old.activitiesDone = ['ski-course'];
    old.look.owned = ['tenue-azur'];
    const raw = JSON.stringify(old);
    const mig = migrateSave(JSON.parse(raw), null);
    expect(mig.xp).toBe(4200);
    expect(mig.credits).toBe(780);
    expect(mig.unlockedItems).toEqual(['ski-carbone', 'sb-pro']);
    expect(mig.records['ski-course'].bestTime).toBe(61.2);
    expect(mig.trails['piste-1'].runs).toBe(5);
    expect(mig.summits).toEqual(['lz-aigle']);
    // Meme chose via Progress : chargement, nouvelle activite, rechargement.
    const ls = memLS({ [SAVE_KEY]: raw });
    const p = new Progress(ls);
    expect(p.data.xp).toBe(4200);
    const beforeLevel = p.level();
    const res = p.finishActivity({ id: 'vtt-descente', credits: 180 }, 40, 0.8);
    expect(res.credits).toBeGreaterThan(0);
    expect(p.record('vtt-descente').completions).toBe(1);
    expect(p.record('ski-course').bestTime).toBe(61.2);
    expect(p.level()).toBeGreaterThanOrEqual(beforeLevel);
    // Relecture : la progression d origine et la nouvelle activite sont conservees.
    const p2 = new Progress(ls);
    expect(p2.data.xp).toBe(p.data.xp);
    expect(p2.record('vtt-descente').completions).toBe(1);
    expect(p2.data.records['ski-course'].completions).toBe(4);
    // L'inventaire relit l equipement des nouvelles disciplines sans erreur.
    const eq = new EquipmentStore(p, 'alpine.equip.test') as unknown as { equippedItem(d: string): { discipline: string } };
    expect(eq.equippedItem('vtt').discipline).toBe('vtt');
    expect(eq.equippedItem('alpinism').discipline).toBe('alpinism');
  });

  it('les objectifs acceptent les metriques des nouvelles disciplines', () => {
    const ls = memLS();
    const p = new Progress(ls);
    p.track('vtt', 1);
    p.track('glisse', 1);
    p.track('montagne', 1);
    // Aucune exception ; les objectifs actifs restent valides.
    const obj = p.objectives(new Date());
    expect(obj.daily.length).toBe(3);
    expect(obj.weekly.length).toBe(3);
  });
});
