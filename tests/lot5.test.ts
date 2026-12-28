import { describe, expect, it } from 'vitest';
import htmlSource from '../index.html?raw';
import { CameraRig } from '../src/render/CameraRig';
import { EQUIPMENT, EquipmentStore } from '../src/equipment/Equipment';
import {
  ACTIVITY_LEVEL,
  EQUIPMENT_LEVEL,
  MAX_LEVEL,
  Progress,
  SAVE_KEY,
  SAVE_VERSION,
  UNLOCKS,
  ZONE_LEVEL,
  dayKey,
  emptySave,
  levelFromXp,
  migrateSave,
  pickObjectives,
  totalXpForLevel,
  weekKey,
  xpForLevel,
  type StorageLike,
} from '../src/progression/Progression';
import {
  LOOK_CATEGORIES,
  LOOK_ITEMS,
  defaultLookEquipped,
  lookItem,
  resolveLook,
} from '../src/character/Look';
import type { RigState } from '../src/disciplines/types';
import type { TerrainLike, Vec3 } from '../src/physics/Terrain';

function flatTerrain(y = 0): TerrainLike {
  return {
    heightAt: () => y,
    normalAt(_x, _z, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return out;
    },
  };
}

function rigState(over: Partial<RigState> = {}): RigState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    speed: 10,
    mode: 'ground',
    grounded: true,
    lean: 0,
    edge: 0,
    slip: 0,
    carve: 0,
    pitch: 0,
    slopeAngle: 0.2,
    snow: 'packed',
    crashTimer: 0,
    crashReason: '',
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    distance: 0,
    maxSpeed: 10,
    agl: 0,
    climb: 0,
    deploy: 0,
    ...over,
  } as RigState;
}

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

// ============================================================ Camera

describe('Caméra 3e personne — collision avec le décor', () => {
  it('reste à distance tant qu’aucun obstacle n’est présent', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    rig.blocker = () => false;
    for (let i = 0; i < 40; i++) rig.update(rigState(), 0.05, i * 0.05);
    expect(rig.clearance).toBe(1);
    // Camera derriere le joueur (yaw 0 => -z).
    expect(rig.camera.position.z).toBeLessThan(-4);
  });

  it('se rapproche du joueur quand un obstacle est entre eux', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    // Mur situe a 3 m derriere le joueur (z negatif).
    rig.blocker = (_x, _y, z) => z < -3;
    for (let i = 0; i < 60; i++) rig.update(rigState(), 0.05, i * 0.05);
    expect(rig.clearance).toBeLessThan(1);
    expect(rig.camera.position.z).toBeGreaterThan(-3);
    // Plancher : la camera ne colle pas au dos.
    const d = Math.hypot(rig.camera.position.x - 0, rig.camera.position.z - 0);
    expect(d).toBeGreaterThan(1.2);
  });

  it('applique le plancher quand l’obstacle est juste derriere le joueur', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    rig.blocker = (_x, _y, z) => z < -0.4;
    for (let i = 0; i < 80; i++) rig.update(rigState(), 0.05, i * 0.05);
    const p = rig.camera.position;
    const d = Math.hypot(p.x, p.y - 1.35, p.z);
    expect(d).toBeGreaterThan(1.45);
    expect(d).toBeLessThan(3.0);
    expect(p.y).toBeGreaterThan(0.3);
  });

  it('s’éloigne progressivement quand l’obstacle disparaît', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    let wall = true;
    rig.blocker = (_x, _y, z) => wall && z < -3;
    for (let i = 0; i < 60; i++) rig.update(rigState(), 0.05, i * 0.05);
    const close = rig.clearance;
    wall = false;
    rig.update(rigState(), 0.05, 4);
    const step1 = rig.clearance;
    expect(step1).toBeGreaterThan(close);
    expect(step1).toBeLessThan(1);
    for (let i = 0; i < 200; i++) rig.update(rigState(), 0.05, 4 + i * 0.05);
    expect(rig.clearance).toBe(1);
  });

  it('ne s’applique pas en 1re personne', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('fp');
    rig.blocker = () => true;
    for (let i = 0; i < 20; i++) rig.update(rigState(), 0.05, i * 0.05);
    expect(rig.clearance).toBe(1);
  });

  it('ne rentre pas dans une zone bloquée (simulation de bâtiment)', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    const inBuilding = (x: number, y: number, z: number) => Math.hypot(x - 0, z + 8.5) < 3 && y < 6;
    rig.blocker = inBuilding;
    for (let i = 0; i < 80; i++) rig.update(rigState(), 0.05, i * 0.05);
    const p = rig.camera.position;
    expect(inBuilding(p.x, p.y, p.z)).toBe(false);
  });
});

// ============================================================ XP / niveaux

describe('Courbe d’expérience et niveaux (≥ 50 paliers)', () => {
  it('propose au moins 50 niveaux avec une courbe croissante', () => {
    expect(MAX_LEVEL).toBeGreaterThanOrEqual(50);
    for (let l = 1; l < MAX_LEVEL - 1; l++) {
      expect(xpForLevel(l + 1)).toBeGreaterThan(xpForLevel(l));
    }
  });

  it('totalXpForLevel et levelFromXp sont cohérents', () => {
    expect(totalXpForLevel(1)).toBe(0);
    for (const l of [2, 3, 10, 25, 50, MAX_LEVEL]) {
      const xp = totalXpForLevel(l);
      expect(levelFromXp(xp).level).toBe(l);
      if (l > 1) expect(levelFromXp(xp - 1).level).toBe(l - 1);
    }
  });

  it('plafonne au niveau maximum', () => {
    const info = levelFromXp(totalXpForLevel(MAX_LEVEL) + 999999);
    expect(info.level).toBe(MAX_LEVEL);
    expect(info.need).toBe(0);
    expect(info.pct).toBe(1);
  });

  it('déblocages : identifiants valides et paliers cohérents', () => {
    const ids = new Set(EQUIPMENT.map((e) => e.id));
    for (const id of Object.keys(EQUIPMENT_LEVEL)) expect(ids.has(id)).toBe(true);
    const all = [...Object.values(EQUIPMENT_LEVEL), ...Object.values(ACTIVITY_LEVEL), ...Object.values(ZONE_LEVEL)];
    for (const l of all) {
      expect(l).toBeGreaterThanOrEqual(2);
      expect(l).toBeLessThanOrEqual(MAX_LEVEL);
    }
    expect(UNLOCKS.length).toBeGreaterThan(10);
    expect(new Set(UNLOCKS.map((u) => u.id)).size).toBe(UNLOCKS.length);
    for (const u of UNLOCKS) expect(u.level).toBeLessThanOrEqual(MAX_LEVEL);
    expect(UNLOCKS.some((u) => u.kind === 'zone')).toBe(true);
    expect(UNLOCKS.some((u) => u.kind === 'lookItem')).toBe(true);
    expect(UNLOCKS.some((u) => u.kind === 'activity')).toBe(true);
    expect(UNLOCKS.some((u) => u.kind === 'equipment')).toBe(true);
  });

  it('les déblocages par niveau changent réellement l’accès (équipement, tenue, activité, zone)', () => {
    const store = new MemStorage();
    const p = new Progress(store);
    p.addCredits(5000);
    // Équipement rare verrouillé par niveau malgré les crédits.
    const eq = new EquipmentStore(p);
    expect(eq.buy('ski-carving').ok).toBe(false);
    expect(eq.lockReason({ ...EQUIPMENT.find((e) => e.id === 'ski-carving')! })).toContain('Niveau 3');
    // Tenue de niveau verrouillée.
    expect(p.isLookOwned('tenue-nuit')).toBe(false);
    expect(p.buyLook('tenue-nuit').ok).toBe(false);
    // Objectifs : niveau atteint.
    p.addXp(totalXpForLevel(5));
    expect(p.level()).toBe(5);
    expect(eq.buy('ski-carving').ok).toBe(true);
    expect(p.isLookOwned('tenue-nuit')).toBe(true);
    expect(p.equipLook('tenue-nuit')).toBe(true);
    expect(p.lookEquipped().tenue).toBe('tenue-nuit');
  });
});

// ============================================================ Activités / records

describe('Activités : crédits selon performance, bonus de record, XP séparée', () => {
  it('récompense mieux une activité rapide et sépare XP et crédits', () => {
    const p = new Progress(new MemStorage());
    const slow = p.finishActivity({ id: 'ski-course', credits: 150 }, 90, 0.1);
    expect(slow.credits).toBeGreaterThan(0);
    expect(slow.xp).toBeGreaterThan(0);
    expect(slow.isRecord).toBe(true);
    expect(slow.recordBonus).toBe(0); // premier temps = pas de bonus de record
    expect(p.data.xp).toBeGreaterThan(0);
    expect(p.data.credits).toBe(slow.credits);
    const fast = p.finishActivity({ id: 'ski-course', credits: 150 }, 40, 1);
    expect(fast.credits).toBeGreaterThan(slow.credits);
    expect(fast.recordBonus).toBeGreaterThan(0);
    expect(fast.isRecord).toBe(true);
    expect(p.record('ski-course').bestTime).toBe(40);
    expect(p.record('ski-course').completions).toBe(2);
    expect(p.data.recordsBeaten).toBe(2);
    expect(p.data.xp).not.toBe(p.data.credits);
    expect(p.data.activitiesDone).toContain('ski-course');
    // Un temps moins bon ne bat pas le record.
    const worse = p.finishActivity({ id: 'ski-course', credits: 150 }, 80, 0.2);
    expect(worse.isRecord).toBe(false);
    expect(worse.recordBonus).toBe(0);
    expect(p.record('ski-course').bestTime).toBe(40);
  });

  it('compte les pistes, remontées et sommets dans les collections', () => {
    const p = new Progress(new MemStorage());
    const first = p.discoverTrail('t1', 20);
    expect(first).toEqual({ first: true, xp: 60 });
    expect(p.discoverTrail('t1', 28).first).toBe(false);
    expect(p.data.trails['t1'].bestSpeed).toBe(28);
    p.rideLift('l1');
    p.rideLift('l1');
    p.summit('lz-aigle');
    p.addCredits(300);
    p.finishActivity({ id: 'a1', credits: 100 }, 30, 0.5);
    const cols = p.collections({ trails: 268, lifts: 6, summits: 2, activities: 18, records: 18 });
    const byId = Object.fromEntries(cols.map((c) => [c.id, c]));
    expect(byId.trails.done).toBe(1);
    expect(byId.trails.total).toBe(268);
    expect(byId.trails.pct).toBe(Math.round((1 / 268) * 100));
    expect(byId.lifts.done).toBe(1);
    expect(byId.summits.done).toBe(1);
    expect(byId.activities.done).toBe(1);
    expect(byId.recordsBeaten).toBeUndefined();
    expect(byId.records.done).toBe(1);
    expect(byId.look.total).toBe(LOOK_ITEMS.length);
  });
});

// ============================================================ Objectifs

describe('Objectifs journaliers et défi hebdomadaire', () => {
  it('tire 3 objectifs distincts et déterministes par jour', () => {
    const a = pickObjectives([...Array(6)].map((_, i) => ({ id: `o${i}` }) as never), '2026-12-28', 'daily');
    const b = pickObjectives([...Array(6)].map((_, i) => ({ id: `o${i}` }) as never), '2026-12-28', 'daily');
    expect(a.length).toBe(3);
    expect(new Set(a.map((x) => x.id)).size).toBe(3);
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id));
  });

  it('suit la progression, verse les récompenses et se réinitialise au changement de jour', () => {
    const p = new Progress(new MemStorage());
    const now = new Date(2026, 11, 28, 10, 0, 0);
    const { daily, weekly } = p.objectives(now);
    expect(daily.length).toBe(3);
    expect(weekly.length).toBe(3);
    for (const o of [...daily, ...weekly]) expect(o.state.progress).toBe(0);
    // On termine un objectif "pistes" ou "distance" ou "sauts" ou "remontées" ou "activités" ou "crédits".
    let gained = { credits: 0, xp: 0 };
    const defs = [...daily.map((o) => o.def), ...weekly.map((o) => o.def)];
    const target = defs.find((d) => d.metric === 'jumps') ?? defs[0];
    const amount = target.metric === 'credits' ? target.target : target.target;
    const res = p.track(target.metric, amount, now);
    expect(res.completed.some((c) => c.id === target.id)).toBe(true);
    gained = { credits: res.credits, xp: res.xp };
    expect(gained.credits).toBeGreaterThanOrEqual(target.rewardCredits);
    expect(p.data.credits).toBe(gained.credits);
    const st = p.objectives(now);
    const done = [...st.daily, ...st.weekly].find((o) => o.def.id === target.id)!;
    expect(done.state.done).toBe(true);
    // Lendemain : nouveaux objectifs à zéro.
    const tomorrow = new Date(2026, 11, 29, 8, 0, 0);
    const next = p.objectives(tomorrow);
    expect(p.data.objectives.day).toBe(dayKey(tomorrow));
    if (dayKey(tomorrow) !== dayKey(now)) {
      for (const o of next.daily) expect(o.state.progress).toBe(0);
    }
  });

  it('clés de jour et de semaine stables', () => {
    const d = new Date(2026, 11, 28);
    expect(dayKey(d)).toBe('2026-12-28');
    expect(weekKey(d)).toMatch(/^2026-S\d\d$/);
    expect(weekKey(new Date(2026, 11, 28))).toBe(weekKey(new Date(2026, 11, 31)));
  });
});

// ============================================================ Sauvegarde

describe('Sauvegarde localStorage versionnée et migration', () => {
  it('conserve XP, crédits, collections, records, apparence et objectifs après rechargement', () => {
    const store = new MemStorage();
    const p1 = new Progress(store);
    p1.addCredits(1000);
    p1.addXp(totalXpForLevel(4) + 10);
    p1.discoverTrail('piste-7', 25);
    p1.rideLift('ts-cretes');
    p1.summit('lz-aigle');
    p1.finishActivity({ id: 'ski-course', credits: 150 }, 55, 0.4);
    expect(p1.buyLook('veste-rouge').ok).toBe(true);
    expect(p1.equipLook('veste-rouge')).toBe(true);
    const now = new Date(2026, 11, 28, 12);
    p1.track('distance', 120, now);
    const saved = JSON.parse(store.getItem(SAVE_KEY)!);
    expect(saved.version).toBe(SAVE_VERSION);

    const p2 = new Progress(store);
    expect(p2.data.xp).toBe(p1.data.xp);
    expect(p2.data.credits).toBe(p1.data.credits);
    expect(p2.data.trails).toEqual(p1.data.trails);
    expect(p2.data.lifts).toEqual(['ts-cretes']);
    expect(p2.data.summits).toEqual(['lz-aigle']);
    expect(p2.record('ski-course').bestTime).toBe(55);
    expect(p2.lookEquipped().veste).toBe('veste-rouge');
    expect(p2.isLookOwned('veste-rouge')).toBe(true);
    expect(p2.data.objectives.day).toBe(dayKey(now));
    expect(p2.objectives(now).daily.map((o) => o.state.progress)).toEqual(p1.objectives(now).daily.map((o) => o.state.progress));
  });

  it('migre l’ancien format alpine.progress.v1 (crédits, records, équipements, zones)', () => {
    const store = new MemStorage();
    store.setItem(
      'alpine.progress.v1',
      JSON.stringify({
        credits: 320,
        records: { 'ski-course': { bestTime: 62.5, completions: 2 }, 'sb-tricks': { bestTime: 44, completions: 1 } },
        unlockedItems: ['ski-carbone'],
        visited: ['lz-aigle'],
      }),
    );
    const p = new Progress(store);
    expect(p.data.credits).toBe(320);
    expect(p.record('ski-course')).toEqual({ bestTime: 62.5, completions: 2 });
    expect(p.data.unlockedItems).toEqual(['ski-carbone']);
    expect(p.data.visited).toEqual(['lz-aigle']);
    expect(p.data.activitiesDone.sort()).toEqual(['sb-tricks', 'ski-course']);
    expect(p.data.recordsBeaten).toBe(2);
    expect(p.data.xp).toBe(240);
    // La migration est persistée au nouveau format.
    expect(store.getItem(SAVE_KEY)).toBeTruthy();
    const p2 = new Progress(store);
    expect(p2.data.credits).toBe(320);
    expect(p2.data.xp).toBe(240);
  });

  it('tolère un stockage corrompu ou des données invalides', () => {
    const store = new MemStorage();
    store.setItem(SAVE_KEY, '{pas du json');
    expect(new Progress(store).data).toEqual(emptySave());
    const s = new MemStorage();
    s.setItem(SAVE_KEY, JSON.stringify({ version: 99, xp: 'abc', credits: -50, trails: { a: { bestSpeed: 'x', runs: 0 } } }));
    const p = new Progress(s);
    expect(p.data.version).toBe(SAVE_VERSION);
    expect(p.data.xp).toBe(0);
    expect(p.data.credits).toBe(0);
    expect(p.data.trails['a'].runs).toBe(1);
    expect(migrateSave(null, null)).toEqual(emptySave());
  });

  it('fonctionne sans stockage (mode privé)', () => {
    const p = new Progress(null);
    p.addXp(100);
    expect(p.data.xp).toBe(100);
  });
});

// ============================================================ Tenues

describe('Apparence du personnage', () => {
  it('chaque catégorie a un défaut valide et tous les objets sont cohérents', () => {
    const def = defaultLookEquipped();
    for (const c of LOOK_CATEGORIES) {
      const it = lookItem(def[c.id]);
      expect(it, `défaut ${c.id}`).toBeTruthy();
      expect(it!.category).toBe(c.id);
      expect(it!.unlock.kind).toBe('default');
    }
    for (const it of LOOK_ITEMS) {
      expect(lookItem(it.id)).toBe(it);
      expect(LOOK_CATEGORIES.some((c) => c.id === it.category)).toBe(true);
      expect(it.name.length).toBeGreaterThan(2);
      if (it.unlock.kind === 'credits') expect(it.unlock.cost).toBeGreaterThan(0);
      if (it.unlock.kind === 'level') {
        expect(it.unlock.level).toBeGreaterThanOrEqual(2);
        expect(it.unlock.level).toBeLessThanOrEqual(MAX_LEVEL);
      }
    }
    expect(new Set(LOOK_ITEMS.map((i) => i.id)).size).toBe(LOOK_ITEMS.length);
  });

  it('résout un style complet et respecte les remplacements (veste, pantalon, accessoires)', () => {
    const base = resolveLook(defaultLookEquipped());
    expect(base.helmetOn).toBe(true);
    expect(base.gogglesOn).toBe(true);
    expect(base.scarfOn).toBe(true);
    expect(base.packOn).toBe(true);
    const tenue = lookItem('tenue-braise')!;
    const custom = resolveLook({
      ...defaultLookEquipped(),
      tenue: 'tenue-braise',
      veste: 'veste-jaune',
      pantalon: 'pantalon-blanc',
      gants: 'gants-rouge',
      casque: 'casque-aucun',
      bonnet: 'bonnet-rouge',
      masque: 'masque-aucun',
      lunettes: 'lunettes-or',
      sac: 'sac-aucun',
      echarpe: 'echarpe-aucune',
    });
    expect(custom.pattern).toBe(tenue.pattern);
    expect(custom.jacket).toBe(lookItem('veste-jaune')!.color);
    expect(custom.pants).toBe(lookItem('pantalon-blanc')!.color);
    expect(custom.gloves).toBe(lookItem('gants-rouge')!.color);
    expect(custom.helmetOn).toBe(false);
    expect(custom.hatOn).toBe(true);
    expect(custom.headColor).toBe(lookItem('bonnet-rouge')!.color);
    expect(custom.gogglesOn).toBe(true);
    expect(custom.gogglesColor).toBe(lookItem('lunettes-or')!.color);
    expect(custom.packOn).toBe(false);
    expect(custom.scarfOn).toBe(false);
    // Sans casque ni bonnet : tête nue.
    const bare = resolveLook({ ...defaultLookEquipped(), casque: 'casque-aucun' });
    expect(bare.headColor).toBe(0xe9bb98);
  });

  it('achat avec crédits puis équipement, et refus si crédits insuffisants', () => {
    const p = new Progress(new MemStorage());
    expect(p.buyLook('veste-rouge').ok).toBe(false);
    p.addCredits(160);
    expect(p.isLookOwned('veste-rouge')).toBe(false);
    expect(p.buyLook('veste-rouge').ok).toBe(true);
    expect(p.data.credits).toBe(10);
    expect(p.isLookOwned('veste-rouge')).toBe(true);
    expect(p.equipLook('veste-rouge')).toBe(true);
    expect(p.lookEquipped().veste).toBe('veste-rouge');
    expect(p.buyLook('veste-rouge').ok).toBe(false);
    expect(p.equipLook('veste-nulle')).toBe(false);
  });
});

// ============================================================ Menu

describe('Menu : onglets Tenues et Progression', () => {
  it('contient les onglets, l’aperçu 3D et les sections de progression', () => {
    for (const id of ['tab-looks', 'look-preview', 'look-cats', 'look-items', 'look-disc', 'tab-progress', 'prog-head', 'prog-unlocks', 'prog-collections', 'prog-objectives', 'prog-records']) {
      expect(htmlSource, id).toContain(`id="${id}"`);
    }
    expect(htmlSource).toContain('data-tab="looks"');
    expect(htmlSource).toContain('data-tab="progress"');
    expect(htmlSource).toContain('data-tab="trails"');
  });
});
