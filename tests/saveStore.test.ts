import { describe, expect, it } from 'vitest';
import {
  PROFILES_KEY,
  SAVE_FORMAT,
  SAVE_FORMAT_VERSION,
  SaveStore,
  memoryKV,
  type KVBackend,
  type RawLS,
} from '../src/progression/SaveStore';
import { LEGACY_PROGRESS_KEY, Progress, SAVE_KEY, emptySave, migrateSave, type SaveData } from '../src/progression/Progression';

function fakeLS(init: Record<string, string> = {}): RawLS & { map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(init));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function sampleSave(): SaveData {
  const s = emptySave();
  s.xp = 125;
  s.credits = 60;
  s.unlockedItems = ['ski-pro'];
  s.lifts = ['ts-cretes'];
  s.trails = { 'piste-t161': { bestSpeed: 15.8, runs: 3 } };
  s.records = { 'act-1': { bestTime: 42.5, completions: 2 } };
  s.look = { owned: ['tenue-azur', 'veste-rouge'], equipped: { ...s.look.equipped, tenue: 'tenue-azur' } };
  s.stats.distance = 3200;
  s.totals = { creditsEarned: 200, xpEarned: 300 };
  return migrateSave(s, null);
}

function clock(start = 1000): () => number {
  let t = start;
  return () => (t += 10);
}

describe('SaveStore — migration et miroir IndexedDB', () => {
  it('migre la sauvegarde localStorage v3 vers IndexedDB sans perte', async () => {
    const save = sampleSave();
    const ls = fakeLS({
      [SAVE_KEY]: JSON.stringify(save),
      'alpine.equip.v1': JSON.stringify({ ski: 'ski-pro' }),
    });
    const kv = memoryKV();
    const store = new SaveStore({ kv, ls, now: clock() });
    await store.init();

    expect(await kv.get('save:p1')).toBe(JSON.stringify(save));
    expect(await kv.get('equip:p1')).toBe(JSON.stringify({ ski: 'ski-pro' }));
    expect(store.activeId()).toBe('p1');
    expect(store.activeProfile().name).toBe('Principal');
    expect(JSON.parse(ls.map.get(PROFILES_KEY) ?? '{}').active).toBe('p1');

    const bundle = store.exportBundle();
    expect(bundle.format).toBe(SAVE_FORMAT);
    expect(bundle.version).toBe(SAVE_FORMAT_VERSION);
    expect((bundle.save as SaveData).xp).toBe(125);
    expect((bundle.save as SaveData).credits).toBe(60);
    expect((bundle.save as SaveData).unlockedItems).toEqual(['ski-pro']);
    expect((bundle.save as SaveData).records['act-1']).toEqual({ bestTime: 42.5, completions: 2 });
    expect((bundle.save as SaveData).look.owned).toEqual(['tenue-azur', 'veste-rouge']);
    expect(bundle.equip).toEqual({ ski: 'ski-pro' });
    expect(store.storage().getItem(SAVE_KEY)).toBe(JSON.stringify(save));
  });

  it('migre aussi l’ancien format v1 (alpine.progress.v1)', async () => {
    const ls = fakeLS({ [LEGACY_PROGRESS_KEY]: JSON.stringify({ credits: 40, records: { a: { bestTime: 12, completions: 1 } } }) });
    const kv = memoryKV();
    const store = new SaveStore({ kv, ls, now: clock() });
    await store.init();
    expect(await kv.get(`legacy:p1`)).toContain('"credits":40');
    // Progress lit la cle historique et migre vers v3, puis ecrit via l'adaptateur.
    const progress = new Progress(store.storage());
    expect(progress.data.credits).toBe(40);
    expect(progress.data.xp).toBe(80);
    await store.flush();
    const mirrored = JSON.parse((await kv.get('save:p1')) ?? '{}') as SaveData;
    expect(mirrored.credits).toBe(40);
    expect(mirrored.version).toBe(3);
  });

  it('restaure localStorage depuis IndexedDB quand localStorage est vide', async () => {
    const kv = memoryKV();
    const ls1 = fakeLS();
    const s1 = new SaveStore({ kv, ls: ls1, now: clock() });
    await s1.init();
    const save = sampleSave();
    s1.storage().setItem(SAVE_KEY, JSON.stringify(save));
    s1.mirrorEquip(JSON.stringify({ ski: 'ski-pro' }));
    await s1.flush();
    expect(await kv.get('save:p1')).toBe(JSON.stringify(save));

    const ls2 = fakeLS();
    const s2 = new SaveStore({ kv, ls: ls2, now: clock() });
    await s2.init();
    expect(ls2.map.get(SAVE_KEY)).toBe(JSON.stringify(save));
    expect(ls2.map.get('alpine.equip.v1')).toBe(JSON.stringify({ ski: 'ski-pro' }));
    expect(s2.exportBundle().equip).toEqual({ ski: 'ski-pro' });
    await s2.flush();
    expect((await kv.get(PROFILES_KEY)) ?? '').toContain('Principal');
  });

  it('rien ne casse si IndexedDB est absent', async () => {
    const ls = fakeLS({ [SAVE_KEY]: JSON.stringify(sampleSave()) });
    const store = new SaveStore({ kv: null, ls, now: clock() });
    await store.init();
    const progress = new Progress(store.storage());
    progress.addCredits(10);
    expect(JSON.parse(ls.map.get(SAVE_KEY) ?? '{}').credits).toBe(70);
    expect(store.exportBundle().save).not.toBeNull();
    expect(await store.importBundle(JSON.stringify(store.exportBundle()))).toMatchObject({ ok: true });
  });

  it('reste operationnel si le backend IndexedDB echoue', async () => {
    const broken: KVBackend = {
      get: async () => {
        throw new Error('boom');
      },
      set: async () => {
        throw new Error('boom');
      },
      del: async () => {
        throw new Error('boom');
      },
    };
    const ls = fakeLS({ [SAVE_KEY]: JSON.stringify(sampleSave()) });
    const store = new SaveStore({ kv: broken, ls, now: clock() });
    await expect(store.init()).resolves.toBeUndefined();
    store.storage().setItem(SAVE_KEY, JSON.stringify(sampleSave()));
    await store.flush();
    expect(store.activeId()).toBe('p1');
  });
});

describe('SaveStore — profils', () => {
  it('cree, change et supprime des profils avec des cles separees', async () => {
    const ls = fakeLS({ [SAVE_KEY]: JSON.stringify(sampleSave()) });
    const kv = memoryKV();
    const store = new SaveStore({ kv, ls, now: clock() });
    await store.init();

    const p2 = await store.createProfile('Vacances');
    expect(p2.id).toBe('p2');
    expect(p2.name).toBe('Vacances');
    expect(store.profiles().map((p) => p.id)).toEqual(['p1', 'p2']);
    // Profil non actif : pas de donnees, pas de melange avec p1.
    expect(ls.map.has('alpine.p.p2.save.v3')).toBe(false);

    expect(await store.switchProfile('p2')).toEqual({ ok: true });
    expect(store.activeId()).toBe('p2');
    expect(store.exportBundle().save).toBeNull();
    const progress = new Progress(store.storage());
    progress.addXp(30);
    progress.addCredits(5);
    await store.flush();
    expect(ls.map.get('alpine.p.p2.save.v3')).toContain('"xp":30');
    expect(ls.map.get(SAVE_KEY)).toContain('"xp":125');

    // Le profil p2 survit a un rechargement (IndexedDB).
    const ls2 = fakeLS({ [PROFILES_KEY]: ls.map.get(PROFILES_KEY) ?? '' });
    const s2 = new SaveStore({ kv, ls: ls2, now: clock() });
    await s2.init();
    expect(s2.activeId()).toBe('p2');
    expect(s2.exportBundle().save).not.toBeNull();
    expect(ls2.map.get('alpine.p.p2.save.v3')).toContain('"xp":30');

    // Suppression : actif refuse, autre accepte.
    expect((await s2.deleteProfile('p2')).ok).toBe(false);
    expect((await s2.deleteProfile('p1')).ok).toBe(true);
    expect(s2.profiles().map((p) => p.id)).toEqual(['p2']);
    expect(ls2.map.has(SAVE_KEY)).toBe(false);
    expect(await kv.get('save:p1')).toBeNull();
    expect((await s2.switchProfile('p1')).ok).toBe(false);
    expect((await s2.deleteProfile('p2')).ok).toBe(false);
  });

  it('refuse de supprimer le dernier profil et nomme les profils sans nom', async () => {
    const store = new SaveStore({ kv: memoryKV(), ls: fakeLS(), now: clock() });
    await store.init();
    expect((await store.deleteProfile('p1')).ok).toBe(false);
    const p = await store.createProfile('   ');
    expect(p.name).toBe('Profil 2');
  });
});

describe('SaveStore — export / import', () => {
  it('export puis import dans un autre profil restitue la sauvegarde', async () => {
    const ls = fakeLS({ [SAVE_KEY]: JSON.stringify(sampleSave()), 'alpine.equip.v1': JSON.stringify({ ski: 'ski-pro' }) });
    const store = new SaveStore({ kv: memoryKV(), ls, now: clock() });
    await store.init();
    const text = JSON.stringify(store.exportBundle());
    expect(text).toContain('"format":"alpine-save"');

    await store.createProfile('Autre');
    await store.switchProfile('p2');
    const res = await store.importBundle(text);
    expect(res.ok).toBe(true);
    expect(store.exportBundle().equip).toEqual({ ski: 'ski-pro' });
    const progress = new Progress(store.storage());
    expect(progress.data.xp).toBe(125);
    expect(progress.data.credits).toBe(60);
    expect(progress.data.unlockedItems).toEqual(['ski-pro']);
    expect(progress.data.version).toBe(3);
    expect(ls.map.get('alpine.p.p2.save.v3')).toContain('"xp":125');
  });

  it('rejette un format ou une version incorrects sans toucher aux donnees', async () => {
    const ls = fakeLS({ [SAVE_KEY]: JSON.stringify(sampleSave()) });
    const store = new SaveStore({ kv: memoryKV(), ls, now: clock() });
    await store.init();
    const before = ls.map.get(SAVE_KEY);

    for (const bad of ['', 'pas du json', '{}', '[]', JSON.stringify({ format: 'autre', version: 1, save: {} })]) {
      const r = await store.importBundle(bad);
      expect(r.ok).toBe(false);
      expect(typeof r.error).toBe('string');
    }
    const future = JSON.stringify({ format: SAVE_FORMAT, version: SAVE_FORMAT_VERSION + 1, save: sampleSave() });
    expect(store.parseBundle(future)).toMatchObject({ ok: false, error: 'Version de sauvegarde non prise en charge.' });
    const noSave = JSON.stringify({ format: SAVE_FORMAT, version: 4, save: null });
    expect((await store.importBundle(noSave)).ok).toBe(false);
    expect(ls.map.get(SAVE_KEY)).toBe(before);
  });

  it('nettoie une sauvegarde importee (valeurs invalides ignorees)', async () => {
    const store = new SaveStore({ kv: memoryKV(), ls: fakeLS({ [SAVE_KEY]: JSON.stringify(sampleSave()) }), now: clock() });
    await store.init();
    const dirty = {
      format: SAVE_FORMAT,
      version: 3,
      save: { xp: -50, credits: 'beaucoup', unlockedItems: ['ok', 3], records: { a: { bestTime: -1, completions: 2 } }, look: { owned: ['tenue-azur', 'inconnu'], equipped: { tenue: 'inconnu' } } },
      equip: { ski: 'ski-pro', bad: 42 },
    };
    const res = await store.importBundle(JSON.stringify(dirty));
    expect(res.ok).toBe(true);
    const save = store.exportBundle().save as SaveData;
    expect(save.xp).toBe(0);
    expect(save.credits).toBe(0);
    expect(save.unlockedItems).toEqual(['ok']);
    expect(save.records.a.bestTime).toBe(0);
    expect(save.look.owned).toEqual(['tenue-azur']);
    expect(store.exportBundle().equip).toEqual({ ski: 'ski-pro' });
  });
});
