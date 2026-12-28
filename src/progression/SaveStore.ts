import { LEGACY_PROGRESS_KEY, SAVE_KEY, migrateSave, type StorageLike } from './Progression';

/**
 * Sauvegarde locale : profils, miroir IndexedDB et export / import JSON.
 *
 * - localStorage reste la copie synchrone lue au demarrage (cle historique
 *   `alpine.save.v3` pour le profil « Principal »), donc la migration est sans
 *   perte : les donnees existantes deviennent le profil p1.
 * - IndexedDB (`alpine-db`, magasin `kv`) est le miroir durable : il recoit
 *   chaque ecriture et restaure localStorage s'il est vide.
 * - Les autres profils utilisent des cles prefixees `alpine.p.<id>.*` dans
 *   localStorage et sont copies dans IndexedDB des qu'ils sont actifs.
 * Aucune methode publique ne leve : en cas d'echec de stockage, elles
 * renvoient { ok: false, reason } ou gardent le comportement localStorage.
 */

export interface KVBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
}

export type RawLS = {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
};

export interface ProfileInfo {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface SaveBundle {
  format: typeof SAVE_FORMAT;
  version: typeof SAVE_FORMAT_VERSION;
  exportedAt: string;
  profileName: string;
  save: unknown;
  equip: Record<string, string>;
}

export const SAVE_FORMAT = 'alpine-save';
export const SAVE_FORMAT_VERSION = 4;
export const PROFILES_KEY = 'alpine.profiles.v2';

const DB_NAME = 'alpine-db';
const DB_STORE = 'kv';

interface ProfileMeta {
  active: string;
  profiles: ProfileInfo[];
}

/** Backend memoire (tests, ou repli si IndexedDB est indisponible). */
export function memoryKV(): KVBackend {
  const map = new Map<string, string>();
  return {
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => {
      map.set(key, value);
    },
    del: async (key) => {
      map.delete(key);
    },
  };
}

function openIDB(): Promise<KVBackend | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        resolve({
          get: (key) =>
            new Promise((res) => {
              try {
                const r = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(key);
                r.onsuccess = () => res(typeof r.result === 'string' ? r.result : null);
                r.onerror = () => res(null);
              } catch {
                res(null);
              }
            }),
          set: (key, value) =>
            new Promise((res) => {
              try {
                const tx = db.transaction(DB_STORE, 'readwrite');
                tx.objectStore(DB_STORE).put(value, key);
                tx.oncomplete = () => res();
                tx.onerror = () => res();
                tx.onabort = () => res();
              } catch {
                res();
              }
            }),
          del: (key) =>
            new Promise((res) => {
              try {
                const tx = db.transaction(DB_STORE, 'readwrite');
                tx.objectStore(DB_STORE).delete(key);
                tx.oncomplete = () => res();
                tx.onerror = () => res();
                tx.onabort = () => res();
              } catch {
                res();
              }
            }),
        });
      };
    } catch {
      resolve(null);
    }
  });
}

function defaultLS(): RawLS | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseMeta(raw: string | null): ProfileMeta | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<ProfileMeta>;
    if (!p || typeof p !== 'object' || !Array.isArray(p.profiles) || p.profiles.length === 0) return null;
    const profiles: ProfileInfo[] = [];
    const seen = new Set<string>();
    for (const x of p.profiles) {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || x.id.length === 0 || seen.has(x.id)) continue;
      seen.add(x.id);
      profiles.push({
        id: x.id,
        name: typeof x.name === 'string' && x.name.trim().length > 0 ? x.name : 'Profil',
        createdAt: typeof x.createdAt === 'number' ? x.createdAt : 0,
        updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : 0,
      });
    }
    if (profiles.length === 0) return null;
    const active = typeof p.active === 'string' && profiles.some((x) => x.id === p.active) ? p.active : profiles[0].id;
    return { active, profiles };
  } catch {
    return null;
  }
}

export class SaveStore {
  private readonly kv: KVBackend | null;
  private readonly ls: RawLS | null;
  private readonly now: () => number;
  private meta: ProfileMeta = { active: 'p1', profiles: [{ id: 'p1', name: 'Principal', createdAt: 0, updatedAt: 0 }] };
  /** Cache hydrate depuis IndexedDB (cle kv -> valeur). */
  private readonly cache = new Map<string, string>();
  private pending: Promise<void> = Promise.resolve();
  private inited = false;

  constructor(opts?: { kv?: KVBackend | null; ls?: RawLS | null; now?: () => number }) {
    this.kv = opts?.kv ?? null;
    this.ls = opts?.ls ?? defaultLS();
    this.now = opts?.now ?? (() => Date.now());
  }

  /** Ouvre IndexedDB (repli silencieux : localStorage seul) puis initialise. */
  static async open(): Promise<SaveStore> {
    const kv = await openIDB();
    const store = new SaveStore({ kv, ls: defaultLS() });
    await store.init();
    return store;
  }

  // ------------------------------------------------------------ acces bruts

  private lsGet(key: string): string | null {
    if (!this.ls) return null;
    try {
      return this.ls.getItem(key);
    } catch {
      return null;
    }
  }

  private lsSet(key: string, value: string): void {
    if (!this.ls) return;
    try {
      this.ls.setItem(key, value);
    } catch {
      // quota / stockage indisponible : le miroir IndexedDB prend le relais
    }
  }

  private lsDel(key: string): void {
    if (!this.ls) return;
    try {
      this.ls.removeItem(key);
    } catch {
      // ignore
    }
  }

  private async kvGet(key: string): Promise<string | null> {
    if (!this.kv) return null;
    try {
      return await this.kv.get(key);
    } catch {
      return null;
    }
  }

  private enqueue(fn: () => Promise<void>): void {
    this.pending = this.pending.then(fn).catch(() => undefined);
  }

  private kvSet(key: string, value: string): void {
    this.cache.set(key, value);
    if (!this.kv) return;
    const kv = this.kv;
    this.enqueue(() => kv.set(key, value));
  }

  private kvDel(key: string): void {
    this.cache.delete(key);
    if (!this.kv) return;
    const kv = this.kv;
    this.enqueue(() => kv.del(key));
  }

  private persistMeta(): void {
    const raw = JSON.stringify(this.meta);
    this.lsSet(PROFILES_KEY, raw);
    if (this.kv) {
      const kv = this.kv;
      this.enqueue(() => kv.set(PROFILES_KEY, raw));
    }
  }

  private touch(id: string): void {
    const p = this.meta.profiles.find((x) => x.id === id);
    if (!p) return;
    p.updatedAt = this.now();
    this.persistMeta();
  }

  // ---------------------------------------------------------------- init

  async init(): Promise<void> {
    if (this.inited) return;
    try {
      const rawMeta = (await this.kvGet(PROFILES_KEY)) ?? this.lsGet(PROFILES_KEY);
      let meta = parseMeta(rawMeta);
      const t = this.now();
      if (!meta) {
        meta = { active: 'p1', profiles: [{ id: 'p1', name: 'Principal', createdAt: t, updatedAt: t }] };
      }
      this.meta = meta;
      // Hydrate le cache depuis IndexedDB pour tous les profils.
      for (const p of meta.profiles) {
        for (const kind of ['save', 'legacy', 'equip'] as const) {
          const v = await this.kvGet(`${kind}:${p.id}`);
          if (v !== null) this.cache.set(`${kind}:${p.id}`, v);
        }
      }
      // Reconcilie le profil actif entre localStorage et IndexedDB.
      const id = this.meta.active;
      const k = this.keysFor(id);
      const pairs: Array<[string, string]> = [
        [`save:${id}`, k.saveKey],
        [`legacy:${id}`, k.legacyKey],
        [`equip:${id}`, k.equipKey],
      ];
      let changed = false;
      for (const [ck, lk] of pairs) {
        const lsVal = this.lsGet(lk);
        const kvVal = this.cache.get(ck) ?? null;
        if (lsVal === null && kvVal !== null) {
          // localStorage vide : IndexedDB restaure la copie de travail.
          this.lsSet(lk, kvVal);
        } else if (lsVal !== null && lsVal !== kvVal) {
          // Donnees locales plus recentes (ou premiere migration) : copie vers IndexedDB.
          changed = true;
          this.cache.set(ck, lsVal);
          if (this.kv) {
            const kv = this.kv;
            const ckName = ck;
            this.enqueue(() => kv.set(ckName, lsVal));
          }
        }
      }
      if (changed) {
        const p = this.meta.profiles.find((x) => x.id === id);
        if (p) p.updatedAt = this.now();
      }
      this.inited = true;
      this.persistMeta();
      await this.flush();
    } catch {
      // Stockage defaillant : on garde le profil par defaut et localStorage.
      this.inited = true;
    }
  }

  // ------------------------------------------------------------- profils

  profiles(): ProfileInfo[] {
    return this.meta.profiles.map((p) => ({ ...p }));
  }

  activeId(): string {
    return this.meta.active;
  }

  activeProfile(): ProfileInfo {
    const p = this.meta.profiles.find((x) => x.id === this.meta.active) ?? this.meta.profiles[0];
    return { ...p };
  }

  keysFor(id: string): { saveKey: string; equipKey: string; legacyKey: string } {
    if (id === 'p1') return { saveKey: SAVE_KEY, equipKey: 'alpine.equip.v1', legacyKey: LEGACY_PROGRESS_KEY };
    return {
      saveKey: `alpine.p.${id}.save.v3`,
      equipKey: `alpine.p.${id}.equip.v1`,
      legacyKey: `alpine.p.${id}.progress.v1`,
    };
  }

  equipKey(): string {
    return this.keysFor(this.meta.active).equipKey;
  }

  legacyKey(): string {
    return this.keysFor(this.meta.active).legacyKey;
  }

  async createProfile(name: string): Promise<ProfileInfo> {
    const clean = typeof name === 'string' ? name.trim().slice(0, 32) : '';
    let max = 0;
    for (const p of this.meta.profiles) {
      const m = /^p(\d+)$/.exec(p.id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    const t = this.now();
    let n = max + 1;
    while (this.meta.profiles.some((p) => p.id === `p${n}`)) n++;
    const info: ProfileInfo = { id: `p${n}`, name: clean.length > 0 ? clean : `Profil ${n}`, createdAt: t, updatedAt: t };
    this.meta.profiles.push(info);
    this.persistMeta();
    await this.flush();
    return { ...info };
  }

  async switchProfile(id: string): Promise<{ ok: boolean; reason?: string }> {
    if (!this.meta.profiles.some((p) => p.id === id)) return { ok: false, reason: 'Profil introuvable' };
    this.meta.active = id;
    this.persistMeta();
    await this.flush();
    return { ok: true };
  }

  async deleteProfile(id: string): Promise<{ ok: boolean; reason?: string }> {
    if (id === this.meta.active) return { ok: false, reason: 'Impossible de supprimer le profil actif' };
    if (!this.meta.profiles.some((p) => p.id === id)) return { ok: false, reason: 'Profil introuvable' };
    if (this.meta.profiles.length <= 1) return { ok: false, reason: 'Au moins un profil doit rester' };
    const k = this.keysFor(id);
    this.lsDel(k.saveKey);
    this.lsDel(k.equipKey);
    this.lsDel(k.legacyKey);
    this.kvDel(`save:${id}`);
    this.kvDel(`legacy:${id}`);
    this.kvDel(`equip:${id}`);
    this.meta.profiles = this.meta.profiles.filter((p) => p.id !== id);
    this.persistMeta();
    await this.flush();
    return { ok: true };
  }

  // -------------------------------------------------- stockage de Progress

  /** Adaptateur StorageLike pour Progress : lit/ecrit le profil actif + miroir IndexedDB. */
  storage(): StorageLike {
    const mapKey = (key: string): string | null => {
      const k = this.keysFor(this.meta.active);
      if (key === SAVE_KEY) return k.saveKey;
      if (key === LEGACY_PROGRESS_KEY) return k.legacyKey;
      return null;
    };
    const kvName = (key: string, id: string): string | null => {
      if (key === SAVE_KEY) return `save:${id}`;
      if (key === LEGACY_PROGRESS_KEY) return `legacy:${id}`;
      return null;
    };
    return {
      getItem: (key: string): string | null => {
        const id = this.meta.active;
        const lk = mapKey(key);
        const lsVal = lk ? this.lsGet(lk) : null;
        if (lsVal !== null) return lsVal;
        const ck = kvName(key, id);
        return ck ? this.cache.get(ck) ?? null : null;
      },
      setItem: (key: string, value: string): void => {
        const id = this.meta.active;
        const lk = mapKey(key);
        if (lk) this.lsSet(lk, value);
        const ck = kvName(key, id);
        if (ck) this.kvSet(ck, value);
        this.touch(id);
      },
    };
  }

  /** Miroir de l'equipement equipe (cle `alpine.equip.v1` du profil actif). */
  mirrorEquip(json: string): void {
    const id = this.meta.active;
    this.lsSet(this.keysFor(id).equipKey, json);
    this.kvSet(`equip:${id}`, json);
    this.touch(id);
  }

  // ------------------------------------------------------ export / import

  exportBundle(): SaveBundle {
    const id = this.meta.active;
    const k = this.keysFor(id);
    const saveRaw = this.lsGet(k.saveKey) ?? this.cache.get(`save:${id}`) ?? null;
    let save: unknown = null;
    if (saveRaw) {
      try {
        save = JSON.parse(saveRaw);
      } catch {
        save = null;
      }
    }
    const equipRaw = this.lsGet(k.equipKey) ?? this.cache.get(`equip:${id}`) ?? null;
    let equip: Record<string, string> = {};
    if (equipRaw) {
      try {
        const p = JSON.parse(equipRaw) as unknown;
        if (p && typeof p === 'object' && !Array.isArray(p)) {
          for (const [key, val] of Object.entries(p as Record<string, unknown>)) {
            if (typeof val === 'string') equip[key] = val;
          }
        }
      } catch {
        equip = {};
      }
    }
    return {
      format: SAVE_FORMAT,
      version: SAVE_FORMAT_VERSION,
      exportedAt: new Date(this.now()).toISOString(),
      profileName: this.activeProfile().name,
      save,
      equip,
    };
  }

  parseBundle(text: string): { ok: boolean; error?: string; bundle?: SaveBundle } {
    if (typeof text !== 'string' || text.trim().length === 0) return { ok: false, error: 'Fichier vide.' };
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Fichier illisible : JSON invalide.' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Format de sauvegarde non reconnu.' };
    const p = raw as Record<string, unknown>;
    if (p.format !== SAVE_FORMAT) return { ok: false, error: 'Format de sauvegarde non reconnu.' };
    if (typeof p.version !== 'number' || !Number.isInteger(p.version) || p.version < 1 || p.version > SAVE_FORMAT_VERSION) {
      return { ok: false, error: 'Version de sauvegarde non prise en charge.' };
    }
    if (!p.save || typeof p.save !== 'object' || Array.isArray(p.save)) return { ok: false, error: 'Sauvegarde absente ou corrompue.' };
    const equip: Record<string, string> = {};
    if (p.equip && typeof p.equip === 'object' && !Array.isArray(p.equip)) {
      for (const [key, val] of Object.entries(p.equip as Record<string, unknown>)) {
        if (typeof val === 'string') equip[key] = val;
      }
    }
    const bundle: SaveBundle = {
      format: SAVE_FORMAT,
      version: SAVE_FORMAT_VERSION,
      exportedAt: typeof p.exportedAt === 'string' ? p.exportedAt : '',
      profileName: typeof p.profileName === 'string' ? p.profileName : '',
      save: p.save,
      equip,
    };
    return { ok: true, bundle };
  }

  async importBundle(text: string): Promise<{ ok: boolean; error?: string; bundle?: SaveBundle }> {
    const parsed = this.parseBundle(text);
    if (!parsed.ok || !parsed.bundle) return parsed;
    try {
      const clean = migrateSave(parsed.bundle.save, null);
      const id = this.meta.active;
      const k = this.keysFor(id);
      const saveJson = JSON.stringify(clean);
      const equipJson = JSON.stringify(parsed.bundle.equip ?? {});
      this.lsSet(k.saveKey, saveJson);
      this.lsSet(k.equipKey, equipJson);
      this.kvSet(`save:${id}`, saveJson);
      this.kvSet(`equip:${id}`, equipJson);
      this.touch(id);
      await this.flush();
      return { ok: true, bundle: { ...parsed.bundle, save: clean } };
    } catch {
      return { ok: false, error: 'Impossible d’écrire la sauvegarde importée.' };
    }
  }

  async flush(): Promise<void> {
    try {
      await this.pending;
    } catch {
      // ignore
    }
  }
}
