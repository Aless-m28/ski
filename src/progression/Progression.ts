/**
 * Progression longue duree d'Alpine (pur, sans Three.js ni DOM) :
 * experience et niveaux (60 paliers), credits separes, deblocages par niveau,
 * collections, objectifs journaliers / hebdomadaires, records et sauvegarde
 * versionnee avec migration depuis l'ancien format `alpine.progress.v1`.
 */
import { LOOK_CATEGORIES, LOOK_ITEMS, defaultLookEquipped, lookItem, type LookCategory, type LookItem } from '../character/Look';

export const SAVE_KEY = 'alpine.save.v3';
export const SAVE_VERSION = 3;
export const LEGACY_PROGRESS_KEY = 'alpine.progress.v1';
export const MAX_LEVEL = 60;

/** XP necessaires pour passer du niveau `level` au niveau suivant. */
export function xpForLevel(level: number): number {
  const k = Math.max(0, level - 1);
  return Math.round(80 + 25 * k + 1.2 * k * k);
}

/** XP cumulees pour atteindre `level` (niveau 1 = 0 XP). */
export function totalXpForLevel(level: number): number {
  let s = 0;
  for (let i = 1; i < level; i++) s += xpForLevel(i);
  return s;
}

export interface LevelInfo {
  level: number;
  /** XP dans le niveau courant. */
  into: number;
  /** XP necessaires pour le niveau suivant (0 au niveau max). */
  need: number;
  /** Avancement 0..1 dans le niveau courant. */
  pct: number;
}

export function levelFromXp(xp: number): LevelInfo {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (level < MAX_LEVEL && rest >= xpForLevel(level)) {
    rest -= xpForLevel(level);
    level++;
  }
  if (level >= MAX_LEVEL) return { level: MAX_LEVEL, into: 0, need: 0, pct: 1 };
  const need = xpForLevel(level);
  return { level, into: rest, need, pct: Math.min(1, rest / need) };
}

// ------------------------------------------------------------------ deblocages

/** Niveau requis pour acheter certains equipements (en plus des credits). */
export const EQUIPMENT_LEVEL: Record<string, number> = {
  'ski-carving': 3,
  'sb-alpin': 4,
  'ws-swift': 5,
  'pg-cross': 6,
  'luge-course': 3,
  'moto-turbo': 4,
};

/** Niveau requis pour lancer chaque activite (absentes = des le niveau 1). */
export const ACTIVITY_LEVEL: Record<string, number> = {
  'ski-slalom': 2,
  'ski-vitesse': 3,
  'ski-freeride': 4,
  'sb-rails': 2,
  'sb-tricks': 4,
  'sb-halfpipe': 2,
  'sb-freeride': 5,
  'ws-course': 3,
  'ws-anneaux': 4,
  'ws-falaises': 5,
  'ws-proximite': 3,
  'ws-precision': 5,
  'pg-distance': 4,
  'pg-course': 5,
  'pg-altitude': 4,
  'pg-precision': 6,
  'sm-circuit': 2,
};

/** Zones du domaine verrouillees avant un certain niveau (sites de decollage, pose). */
export const ZONE_LEVEL: Record<string, number> = {
  'ws-falaise': 3,
  'pg-valmont': 4,
  'lz-aigle': 8,
};

export const ZONE_NAMES: Record<string, string> = {
  'ws-falaise': 'Belvédère — passerelle wingsuit',
  'pg-valmont': 'Décollage parapente du Valmont',
  'lz-aigle': 'Posé d’altitude — Pic de l’Aigle',
};

export type UnlockKind = 'activity' | 'zone' | 'look' | 'equipment' | 'lookItem';

export interface UnlockDef {
  id: string;
  kind: UnlockKind;
  level: number;
  name: string;
  desc: string;
}

/** Tous les deblocages par niveau, tries par palier. */
export const UNLOCKS: UnlockDef[] = (() => {
  const out: UnlockDef[] = [];
  for (const [id, level] of Object.entries(ACTIVITY_LEVEL)) {
    out.push({ id: `act:${id}`, kind: 'activity', level, name: `Activité « ${id} »`, desc: 'Nouvelle activité disponible dans l’onglet Activités.' });
  }
  for (const [id, level] of Object.entries(ZONE_LEVEL)) {
    out.push({ id: `zone:${id}`, kind: 'zone', level, name: ZONE_NAMES[id] ?? id, desc: 'Zone accessible en jeu (décollage ou posé).' });
  }
  for (const [id, level] of Object.entries(EQUIPMENT_LEVEL)) {
    out.push({ id: `equip:${id}`, kind: 'equipment', level, name: `Équipement « ${id} »`, desc: 'Achat possible dans l’onglet Équipement.' });
  }
  for (const it of LOOK_ITEMS) {
    if (it.unlock.kind === 'level') {
      out.push({ id: `look:${it.id}`, kind: 'lookItem', level: it.unlock.level, name: `Tenue « ${it.name} »`, desc: 'Disponible dans l’onglet Tenues.' });
    }
  }
  // Noms lisibles des activites (remplaces par le menu s'il connait le libelle).
  const actNames: Record<string, string> = {
    'ski-slalom': 'Slalom du Valmont',
    'ski-vitesse': 'Défi de vitesse',
    'ski-freeride': 'Freeride — Bois du Valmont',
    'sb-rails': 'Rails du Valmont',
    'sb-tricks': 'Compétition de tricks',
    'sb-halfpipe': 'Halfpipe du Valmont',
    'sb-freeride': 'Freeride snowboard — Couloir',
    'ws-course': 'Course aérienne du Belvédère',
    'ws-anneaux': 'Passage dans les anneaux',
    'ws-falaises': 'Vol des falaises',
    'ws-proximite': 'Vol rasant',
    'ws-precision': 'Précision wingsuit',
    'pg-distance': 'Distance parapente',
    'pg-course': 'Course parapente',
    'pg-altitude': 'Gain d’altitude',
    'pg-precision': 'Précision parapente',
    'sm-circuit': 'Circuit snowmobile',
  };
  const equipNames: Record<string, string> = {
    'ski-carving': 'Skis Carving Pro',
    'sb-alpin': 'Snowboard Alpin',
    'ws-swift': 'Wingsuit Swift',
    'pg-cross': 'Voile Cross',
    'luge-course': 'Luge de Course',
    'moto-turbo': 'Snowmobile Turbo',
  };
  for (const u of out) {
    if (u.kind === 'activity') u.name = `Activité « ${actNames[u.id.slice(4)] ?? u.id.slice(4)} »`;
    if (u.kind === 'equipment') u.name = `Équipement « ${equipNames[u.id.slice(7)] ?? u.id.slice(7)} »`;
  }
  return out.sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));
})();

// ------------------------------------------------------------- objectifs

export type ObjectiveMetric = 'credits' | 'activities' | 'trails' | 'lifts' | 'jumps' | 'distance' | 'summits' | 'vtt' | 'glisse' | 'montagne';

export interface ObjectiveDef {
  id: string;
  scope: 'daily' | 'weekly';
  name: string;
  metric: ObjectiveMetric;
  target: number;
  rewardCredits: number;
  rewardXp: number;
}

const DAILY_POOL: ObjectiveDef[] = [
  { id: 'd-trails', scope: 'daily', name: 'Descendre 3 pistes différentes', metric: 'trails', target: 3, rewardCredits: 60, rewardXp: 40 },
  { id: 'd-jumps', scope: 'daily', name: 'Réussir 5 sauts', metric: 'jumps', target: 5, rewardCredits: 50, rewardXp: 35 },
  { id: 'd-activity', scope: 'daily', name: 'Réussir 1 activité', metric: 'activities', target: 1, rewardCredits: 80, rewardXp: 50 },
  { id: 'd-lifts', scope: 'daily', name: 'Emprunter 2 remontées', metric: 'lifts', target: 2, rewardCredits: 40, rewardXp: 30 },
  { id: 'd-distance', scope: 'daily', name: 'Parcourir 2 000 m', metric: 'distance', target: 2000, rewardCredits: 60, rewardXp: 40 },
  { id: 'd-credits', scope: 'daily', name: 'Gagner 150 crédits', metric: 'credits', target: 150, rewardCredits: 50, rewardXp: 35 },
  { id: 'd-vtt', scope: 'daily', name: 'Réussir 1 activité VTT', metric: 'vtt', target: 1, rewardCredits: 70, rewardXp: 45 },
  { id: 'd-glisse', scope: 'daily', name: 'Réussir 1 activité de glisse (patinage ou speed riding)', metric: 'glisse', target: 1, rewardCredits: 70, rewardXp: 45 },
];

const WEEKLY_POOL: ObjectiveDef[] = [
  { id: 'w-trails', scope: 'weekly', name: 'Descendre 20 pistes', metric: 'trails', target: 20, rewardCredits: 300, rewardXp: 180 },
  { id: 'w-activities', scope: 'weekly', name: 'Réussir 5 activités', metric: 'activities', target: 5, rewardCredits: 350, rewardXp: 200 },
  { id: 'w-lifts', scope: 'weekly', name: 'Emprunter 8 remontées', metric: 'lifts', target: 8, rewardCredits: 150, rewardXp: 100 },
  { id: 'w-distance', scope: 'weekly', name: 'Parcourir 15 000 m', metric: 'distance', target: 15000, rewardCredits: 300, rewardXp: 180 },
  { id: 'w-jumps', scope: 'weekly', name: 'Réussir 25 sauts', metric: 'jumps', target: 25, rewardCredits: 200, rewardXp: 120 },
  { id: 'w-summits', scope: 'weekly', name: 'Se poser sur 1 sommet', metric: 'summits', target: 1, rewardCredits: 300, rewardXp: 200 },
  { id: 'w-montagne', scope: 'weekly', name: 'Réussir 3 activités VTT, glace ou montagne', metric: 'montagne', target: 3, rewardCredits: 300, rewardXp: 180 },
];

const OBJECTIVE_BY_ID: Record<string, ObjectiveDef> = Object.fromEntries([...DAILY_POOL, ...WEEKLY_POOL].map((o) => [o.id, o]));

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Selection deterministe de 3 objectifs dans un pool selon la cle (jour / semaine). */
export function pickObjectives(pool: ObjectiveDef[], key: string, scope: 'daily' | 'weekly'): ObjectiveDef[] {
  const out: ObjectiveDef[] = [];
  const used = new Set<number>();
  let n = 0;
  while (out.length < 3 && n < 64) {
    const idx = hashStr(`${key}#${scope}#${n}`) % pool.length;
    n++;
    if (used.has(idx)) continue;
    used.add(idx);
    out.push(pool[idx]);
  }
  return out;
}

/** Cle locale du jour (AAAA-MM-JJ). */
export function dayKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

/** Cle de semaine ISO (AAAA-Sxx). */
export function weekKey(date: Date): string {
  const t = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-S${String(week).padStart(2, '0')}`;
}

// ------------------------------------------------------------- sauvegarde

export interface TrailStat {
  bestSpeed: number;
  runs: number;
}

export interface ActivityRecord {
  /** Meilleur temps (s) ; 0 si jamais termine. */
  bestTime: number;
  completions: number;
}

export interface ObjState {
  id: string;
  progress: number;
  done: boolean;
}

export interface SaveData {
  version: number;
  xp: number;
  credits: number;
  /** Equipements debloques (achat, activite, sommet). */
  unlockedItems: string[];
  /** Zones de pose d'altitude visitees (id). */
  visited: string[];
  records: Record<string, ActivityRecord>;
  /** Pistes parcourues (id -> stat). */
  trails: Record<string, TrailStat>;
  lifts: string[];
  summits: string[];
  activitiesDone: string[];
  recordsBeaten: number;
  stats: { jumps: number; crashes: number; rides: number; trailRuns: number; distance: number };
  look: { owned: string[]; equipped: Record<string, string> };
  objectives: { day: string; week: string; daily: ObjState[]; weekly: ObjState[] };
  totals: { creditsEarned: number; xpEarned: number };
}

export function emptySave(): SaveData {
  return {
    version: SAVE_VERSION,
    xp: 0,
    credits: 0,
    unlockedItems: [],
    visited: [],
    records: {},
    trails: {},
    lifts: [],
    summits: [],
    activitiesDone: [],
    recordsBeaten: 0,
    stats: { jumps: 0, crashes: 0, rides: 0, trailRuns: 0, distance: 0 },
    look: { owned: [], equipped: defaultLookEquipped() },
    objectives: { day: '', week: '', daily: [], weekly: [] },
    totals: { creditsEarned: 0, xpEarned: 0 },
  };
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function num(v: unknown, def = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
}

export interface LegacyProgress {
  credits?: number;
  records?: Record<string, ActivityRecord>;
  unlockedItems?: string[];
  visited?: string[];
}

/** Construit une sauvegarde v3 valide a partir de donnees brutes (v3 ou ancien format v1). */
export function migrateSave(raw: unknown, legacy?: LegacyProgress | null): SaveData {
  const base = emptySave();
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const old = legacy && typeof legacy === 'object' ? legacy : null;
  if (src) {
    base.xp = Math.max(0, num(src.xp));
    base.credits = Math.max(0, num(src.credits));
    base.unlockedItems = strArray(src.unlockedItems);
    base.visited = strArray(src.visited);
    if (src.records && typeof src.records === 'object') {
      for (const [k, v] of Object.entries(src.records as Record<string, unknown>)) {
        const r = (v ?? {}) as Partial<ActivityRecord>;
        if (r && typeof r === 'object') base.records[k] = { bestTime: Math.max(0, num(r.bestTime)), completions: Math.max(0, Math.floor(num(r.completions))) };
      }
    }
    if (src.trails && typeof src.trails === 'object') {
      for (const [k, v] of Object.entries(src.trails as Record<string, unknown>)) {
        const r = (v ?? {}) as Partial<TrailStat>;
        base.trails[k] = { bestSpeed: Math.max(0, num(r.bestSpeed)), runs: Math.max(1, Math.floor(num(r.runs, 1))) };
      }
    }
    base.lifts = strArray(src.lifts);
    base.summits = strArray(src.summits);
    base.activitiesDone = strArray(src.activitiesDone);
    base.recordsBeaten = Math.max(0, Math.floor(num(src.recordsBeaten)));
    if (src.stats && typeof src.stats === 'object') {
      const s = src.stats as Record<string, unknown>;
      base.stats = {
        jumps: Math.max(0, Math.floor(num(s.jumps))),
        crashes: Math.max(0, Math.floor(num(s.crashes))),
        rides: Math.max(0, Math.floor(num(s.rides))),
        trailRuns: Math.max(0, Math.floor(num(s.trailRuns))),
        distance: Math.max(0, num(s.distance)),
      };
    }
    if (src.look && typeof src.look === 'object') {
      const l = src.look as Record<string, unknown>;
      base.look.owned = strArray(l.owned).filter((id) => !!lookItem(id));
      const eq = (l.equipped ?? {}) as Record<string, unknown>;
      for (const c of LOOK_CATEGORIES) {
        const id = eq[c.id];
        const it = typeof id === 'string' ? lookItem(id) : undefined;
        if (it && it.category === c.id) base.look.equipped[c.id] = it.id;
      }
    }
    if (src.objectives && typeof src.objectives === 'object') {
      const o = src.objectives as Record<string, unknown>;
      const read = (arr: unknown): ObjState[] =>
        Array.isArray(arr)
          ? arr
              .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).id === 'string' && !!OBJECTIVE_BY_ID[(x as Record<string, unknown>).id as string])
              .map((x) => ({ id: x.id as string, progress: Math.max(0, num(x.progress)), done: !!x.done }))
          : [];
      base.objectives = { day: typeof o.day === 'string' ? o.day : '', week: typeof o.week === 'string' ? o.week : '', daily: read(o.daily), weekly: read(o.weekly) };
    }
    if (src.totals && typeof src.totals === 'object') {
      const t = src.totals as Record<string, unknown>;
      base.totals = { creditsEarned: Math.max(0, num(t.creditsEarned)), xpEarned: Math.max(0, num(t.xpEarned)) };
    }
    base.version = SAVE_VERSION;
    return base;
  }
  // Migration depuis l'ancien format `alpine.progress.v1`.
  if (old) {
    base.credits = Math.max(0, num(old.credits));
    base.unlockedItems = strArray(old.unlockedItems);
    base.visited = strArray(old.visited);
    if (old.records && typeof old.records === 'object') {
      for (const [k, v] of Object.entries(old.records)) {
        base.records[k] = { bestTime: Math.max(0, num(v?.bestTime)), completions: Math.max(0, Math.floor(num(v?.completions))) };
        if (base.records[k].completions > 0) base.activitiesDone.push(k);
      }
    }
    base.recordsBeaten = Object.values(base.records).filter((r) => r.bestTime > 0).length;
    // Les anciens credits sont conserves ; un petit pécule d'XP compense les activites deja faites.
    const done = Object.values(base.records).reduce((a, r) => a + r.completions, 0);
    base.xp = done * 80;
    base.totals.creditsEarned = base.credits;
    base.totals.xpEarned = base.xp;
  }
  return base;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Totals {
  trails: number;
  lifts: number;
  summits: number;
  activities: number;
  records: number;
}

export interface CollectionLine {
  id: string;
  name: string;
  done: number;
  total: number;
  pct: number;
}

export interface FinishResult {
  credits: number;
  recordBonus: number;
  xp: number;
  isRecord: boolean;
  first: boolean;
}

export interface TrackResult {
  completed: ObjectiveDef[];
  credits: number;
  xp: number;
}

/** Sauvegarde locale de la progression (localStorage, aucun serveur). */
export class Progress {
  data: SaveData = emptySave();
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    if (storage !== undefined) this.storage = storage;
    else {
      try {
        this.storage = window.localStorage;
      } catch {
        this.storage = null;
      }
    }
    this.load();
  }

  load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        this.data = migrateSave(parsed, null);
        return;
      }
      const legacyRaw = this.storage.getItem(LEGACY_PROGRESS_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw) as LegacyProgress;
        this.data = migrateSave(null, legacy);
        this.save();
      }
    } catch {
      // stockage indisponible ou corrompu : progression vierge
    }
  }

  save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      // ignore
    }
  }

  // --------------------------------------------------------- niveau / credits

  levelInfo(): LevelInfo {
    return levelFromXp(this.data.xp);
  }

  level(): number {
    return levelFromXp(this.data.xp).level;
  }

  addXp(n: number): { from: number; to: number; xp: number } {
    const from = this.level();
    const gain = Math.max(0, Math.round(n));
    this.data.xp += gain;
    this.data.totals.xpEarned += gain;
    this.save();
    return { from, to: this.level(), xp: gain };
  }

  addCredits(n: number): void {
    this.data.credits = Math.max(0, Math.round(this.data.credits + n));
    if (n > 0) this.data.totals.creditsEarned += Math.round(n);
    this.save();
  }

  // ------------------------------------------------------------- activites

  record(activityId: string): ActivityRecord {
    return this.data.records[activityId] ?? { bestTime: 0, completions: 0 };
  }

  /** Enregistre un resultat brut (compatibilite) ; retourne vrai si record. */
  submit(activityId: string, time: number, credits: number): boolean {
    const rec = this.record(activityId);
    const isRecord = rec.bestTime <= 0 || time < rec.bestTime;
    this.data.records[activityId] = {
      bestTime: isRecord ? Math.round(time * 100) / 100 : rec.bestTime,
      completions: rec.completions + 1,
    };
    this.addCredits(credits);
    this.save();
    return isRecord;
  }

  /**
   * Activite reussie : credits selon la performance (0..1 : temps restant,
   * portes, tricks...), bonus de record, XP, collection et objectifs.
   */
  finishActivity(def: { id: string; credits: number }, time: number, perf: number): FinishResult {
    const rec = this.record(def.id);
    const first = rec.completions === 0 && rec.bestTime <= 0;
    const isRecord = first || time < rec.bestTime;
    const p = Math.min(1, Math.max(0, perf));
    const base = Math.round(def.credits * (0.7 + 0.6 * p));
    const recordBonus = !first && isRecord ? Math.round(base * 0.5) : 0;
    const credits = base + recordBonus;
    const xp = 60 + Math.round(credits * 0.6) + (isRecord ? 20 : 0);
    this.data.records[def.id] = {
      bestTime: isRecord ? Math.round(time * 100) / 100 : rec.bestTime,
      completions: rec.completions + 1,
    };
    if (isRecord) this.data.recordsBeaten++;
    if (!this.data.activitiesDone.includes(def.id)) this.data.activitiesDone.push(def.id);
    this.data.credits += credits;
    this.data.totals.creditsEarned += credits;
    this.data.xp += xp;
    this.data.totals.xpEarned += xp;
    this.save();
    return { credits, recordBonus, xp, isRecord, first };
  }

  // ---------------------------------------------------------- decouvertes

  /** Piste descente : XP a la premiere, record de vitesse conserve. */
  discoverTrail(trailId: string, speed: number): { first: boolean; xp: number } {
    const prev = this.data.trails[trailId];
    const first = !prev;
    this.data.trails[trailId] = { bestSpeed: Math.max(prev?.bestSpeed ?? 0, speed), runs: (prev?.runs ?? 0) + 1 };
    this.data.stats.trailRuns++;
    let xp = 0;
    if (first) {
      xp = 60;
      this.data.xp += xp;
      this.data.totals.xpEarned += xp;
    }
    this.save();
    return { first, xp };
  }

  /** Remontee empruntee : XP a la premiere. */
  rideLift(liftId: string): { first: boolean; xp: number } {
    this.data.stats.rides++;
    const first = !this.data.lifts.includes(liftId);
    let xp = 0;
    if (first) {
      this.data.lifts.push(liftId);
      xp = 25;
      this.data.xp += xp;
      this.data.totals.xpEarned += xp;
    }
    this.save();
    return { first, xp };
  }

  visit(zoneId: string): boolean {
    if (this.data.visited.includes(zoneId)) return false;
    this.data.visited.push(zoneId);
    this.save();
    return true;
  }

  /** Sommet atteint en vol : collection des sommets + XP. */
  summit(zoneId: string): { first: boolean; xp: number } {
    const first = !this.data.summits.includes(zoneId);
    let xp = 0;
    if (first) {
      this.data.summits.push(zoneId);
      xp = 80;
      this.data.xp += xp;
      this.data.totals.xpEarned += xp;
    }
    this.save();
    return { first, xp };
  }

  // ------------------------------------------------------------ objectifs

  /** Reinitialise les objectifs si le jour ou la semaine a change. */
  ensureObjectives(now: Date): void {
    const day = dayKey(now);
    const week = weekKey(now);
    let changed = false;
    if (this.data.objectives.day !== day) {
      this.data.objectives.day = day;
      this.data.objectives.daily = pickObjectives(DAILY_POOL, day, 'daily').map((o) => ({ id: o.id, progress: 0, done: false }));
      changed = true;
    }
    if (this.data.objectives.week !== week) {
      this.data.objectives.week = week;
      this.data.objectives.weekly = pickObjectives(WEEKLY_POOL, week, 'weekly').map((o) => ({ id: o.id, progress: 0, done: false }));
      changed = true;
    }
    if (changed) this.save();
  }

  objectives(now: Date = new Date()): { daily: Array<{ def: ObjectiveDef; state: ObjState }>; weekly: Array<{ def: ObjectiveDef; state: ObjState }> } {
    this.ensureObjectives(now);
    const map = (arr: ObjState[]) => arr.map((state) => ({ def: OBJECTIVE_BY_ID[state.id], state })).filter((x) => !!x.def);
    return { daily: map(this.data.objectives.daily), weekly: map(this.data.objectives.weekly) };
  }

  /** Avance les objectifs actifs ; les objectifs termines versent leur recompense. */
  track(metric: ObjectiveMetric, amount: number, now: Date = new Date()): TrackResult {
    this.ensureObjectives(now);
    const out: TrackResult = { completed: [], credits: 0, xp: 0 };
    if (amount <= 0) return out;
    for (const list of [this.data.objectives.daily, this.data.objectives.weekly]) {
      for (const st of list) {
        if (st.done) continue;
        const def = OBJECTIVE_BY_ID[st.id];
        if (!def || def.metric !== metric) continue;
        st.progress = Math.min(def.target, st.progress + amount);
        if (st.progress >= def.target) {
          st.done = true;
          this.data.credits += def.rewardCredits;
          this.data.totals.creditsEarned += def.rewardCredits;
          this.data.xp += def.rewardXp;
          this.data.totals.xpEarned += def.rewardXp;
          out.completed.push(def);
          out.credits += def.rewardCredits;
          out.xp += def.rewardXp;
        }
      }
    }
    if (out.completed.length > 0 || amount > 0) this.save();
    return out;
  }

  // ---------------------------------------------------------- collections

  collections(totals: Totals): CollectionLine[] {
    const line = (id: string, name: string, done: number, total: number): CollectionLine => ({
      id,
      name,
      done: Math.min(done, total),
      total,
      pct: total > 0 ? Math.round((Math.min(done, total) / total) * 100) : 0,
    });
    return [
      line('trails', 'Pistes parcourues', Object.keys(this.data.trails).length, totals.trails),
      line('lifts', 'Remontées empruntées', this.data.lifts.length, totals.lifts),
      line('summits', 'Sommets atteints en vol', this.data.summits.length, totals.summits),
      line('records', 'Records battus', this.data.recordsBeaten, totals.records),
      line('activities', 'Activités terminées', this.data.activitiesDone.length, totals.activities),
      line('look', 'Tenues obtenues', this.lookOwnedCount(), LOOK_ITEMS.length),
    ];
  }

  // --------------------------------------------------------------- tenues

  isLookOwned(id: string): boolean {
    const it = lookItem(id);
    if (!it) return false;
    if (it.unlock.kind === 'default') return true;
    if (it.unlock.kind === 'level') return this.level() >= it.unlock.level;
    return this.data.look.owned.includes(id);
  }

  lookOwnedCount(): number {
    return LOOK_ITEMS.filter((i) => this.isLookOwned(i.id)).length;
  }

  lookUnlockReason(it: LookItem): string | null {
    if (this.isLookOwned(it.id)) return null;
    if (it.unlock.kind === 'credits') return `À acheter : ${it.unlock.cost} crédits`;
    if (it.unlock.kind === 'level') return `Niveau ${it.unlock.level} requis`;
    return 'Verrouillé';
  }

  buyLook(id: string): { ok: boolean; reason?: string } {
    const it = lookItem(id);
    if (!it) return { ok: false, reason: 'Tenue inconnue' };
    if (this.isLookOwned(id)) return { ok: false, reason: 'Déjà possédée' };
    if (it.unlock.kind !== 'credits') return { ok: false, reason: this.lookUnlockReason(it) ?? 'Verrouillé' };
    if (this.data.credits < it.unlock.cost) return { ok: false, reason: `Crédits insuffisants (${it.unlock.cost} requis)` };
    this.data.credits -= it.unlock.cost;
    if (!this.data.look.owned.includes(id)) this.data.look.owned.push(id);
    this.save();
    return { ok: true };
  }

  equipLook(id: string): boolean {
    const it = lookItem(id);
    if (!it || !this.isLookOwned(id)) return false;
    this.data.look.equipped[it.category] = id;
    this.save();
    return true;
  }

  lookEquipped(): Record<LookCategory, string> {
    return { ...defaultLookEquipped(), ...(this.data.look.equipped as Record<LookCategory, string>) };
  }

  // ------------------------------------------------------- equipements

  unlockItem(id: string): boolean {
    if (this.data.unlockedItems.includes(id)) return false;
    this.data.unlockedItems.push(id);
    this.save();
    return true;
  }
}
