/**
 * Progression, collection, défis, records, déblocages, réglages et sauvegarde locale.
 * Logique pure, testable avec un stockage en mémoire.
 */
import type { Difficulty, Lift } from './domain';
import { isDisciplineId, type DisciplineId } from './disciplines';
import {
  ACTIVITIES,
  COLLECTION_MILESTONES,
  MEDAL_ORDER,
  SERIES,
  betterMedal,
  medalFor,
  milestoneDone,
  seriesDone,
  type ActivityDef,
  type ActivityResult,
  type CollectionMilestone,
  type Medal,
  type MilestoneCounts,
  type SeriesObjective,
} from './activities';

export const SAVE_KEY = 'alpine.valmont.save.v2';
export const LEGACY_BEST_KEY = 'alpine.valmont.best';
export const SAVE_VERSION = 2;

export type GraphicsPreset = 'auto' | 'low' | 'medium' | 'high';
export type QualityTier = 'low' | 'medium' | 'high';

export interface SettingsData {
  quality: GraphicsPreset;
  /** Multiplicateur de sensibilité de direction (0.5 à 1.5). */
  sensitivity: number;
  /** Place le joystick tactile à droite. */
  joystickRight: boolean;
  /** Secousses de caméra. */
  cameraShake: boolean;
  /** Affiche les aides clavier à l'écran. */
  showHints: boolean;
  /** Mixage audio (0..1). */
  audioMaster: number;
  musicVolume: number;
  ambienceVolume: number;
  sfxVolume: number;
}

export interface ActivitySave {
  time: number;
  score: number;
  medal: Medal | null;
  completed: boolean;
  at: number;
}

export interface ActivityReport extends ProgressReport {
  activityId: string;
  medal: Medal | null;
  newMedal: boolean;
  bestTime: number;
  bestScore: number;
  firstCompletion: boolean;
  seriesCompleted: SeriesObjective[];
}

export interface MilestoneReport {
  milestones: CollectionMilestone[];
  xpGained: number;
  creditsGained: number;
  levelBefore: number;
  levelAfter: number;
}

export interface RecordEntry {
  time: number;
  maxSpeed: number;
  crashes: number;
  at: number;
}

export interface StatsData {
  runs: number;
  liftsRidden: number;
  tricks: number;
  crashes: number;
  distance: number;
  stormRuns: number;
  nightRuns: number;
  maxSpeed: number;
  bestChamois: number | null;
  xpDistanceAwarded: number;
}

export interface UnlockDef {
  id: string;
  name: string;
  description: string;
  kind: 'outfit' | 'board' | 'sled';
  cost: number;
  minLevel: number;
  accent: string;
}

export const UNLOCKS: readonly UnlockDef[] = [
  { id: 'outfit-gold', name: 'Tenue Or', description: 'Veste orange et or pour briller sur la piste.', kind: 'outfit', cost: 300, minLevel: 2, accent: '#f5c451' },
  { id: 'board-freeride', name: 'Planche Freeride', description: 'Planche cyan et blanche au style freeride.', kind: 'board', cost: 380, minLevel: 2, accent: '#38bdf8' },
  { id: 'outfit-night', name: 'Tenue Nuit', description: 'Combinaison bleu nuit et liserés cyan.', kind: 'outfit', cost: 520, minLevel: 3, accent: '#2f7cf6' },
  { id: 'sled-carbon', name: 'Luge Carbone', description: 'Luge carbone rouge et noire au look racing.', kind: 'sled', cost: 460, minLevel: 3, accent: '#ef4444' },
];

export type ChallengeMetric =
  | 'runs'
  | 'chamois'
  | 'tricks'
  | 'liftsRidden'
  | 'disciplines'
  | 'stations'
  | 'trails'
  | 'summits'
  | 'stormRuns'
  | 'nightRuns'
  | 'collector';

export interface ChallengeDef {
  id: string;
  title: string;
  description: string;
  metric: ChallengeMetric;
  target: number;
  rewardXp: number;
  rewardCredits: number;
  icon: string;
}

export const CHALLENGES: readonly ChallengeDef[] = [
  { id: 'first-descent', title: 'Première trace', description: 'Terminer une descente.', metric: 'runs', target: 1, rewardXp: 80, rewardCredits: 60, icon: '⛷' },
  { id: 'chamois-express', title: 'Chamois express', description: 'Terminer la Combe du Chamois en moins de 75 s.', metric: 'chamois', target: 1, rewardXp: 220, rewardCredits: 180, icon: '⏱' },
  { id: 'first-360', title: 'Figure aérienne', description: 'Réussir un 360 en saut.', metric: 'tricks', target: 1, rewardXp: 100, rewardCredits: 80, icon: '🌀' },
  { id: 'lift-3', title: 'J’ai la cote', description: 'Emprunter 3 remontées.', metric: 'liftsRidden', target: 3, rewardXp: 150, rewardCredits: 110, icon: '🚡' },
  { id: 'three-disciplines', title: 'Touche-à-tout', description: 'Essayer le ski alpin, le snowboard et la luge.', metric: 'disciplines', target: 3, rewardXp: 180, rewardCredits: 140, icon: '🏂' },
  { id: 'three-stations', title: 'Tour des stations', description: 'Visiter Valmont, Les Arolles et Les Cristaux.', metric: 'stations', target: 3, rewardXp: 200, rewardCredits: 160, icon: '🏘' },
  { id: 'explorer-10', title: 'Curieux de la carte', description: 'Parcourir 10 pistes différentes.', metric: 'trails', target: 10, rewardXp: 160, rewardCredits: 110, icon: '🗺' },
  { id: 'explorer-60', title: 'Grand explorateur', description: 'Parcourir 60 pistes différentes.', metric: 'trails', target: 60, rewardXp: 420, rewardCredits: 320, icon: '🧭' },
  { id: 'summit-1', title: 'Sur les cimes', description: 'Atteindre 1 sommet du domaine.', metric: 'summits', target: 1, rewardXp: 130, rewardCredits: 100, icon: '⛰' },
  { id: 'storm-rider', title: 'Force de la tempête', description: 'Terminer une descente pendant la tempête.', metric: 'stormRuns', target: 1, rewardXp: 150, rewardCredits: 120, icon: '🌪' },
  { id: 'night-owl', title: 'Oiseau de nuit', description: 'Terminer une descente de nuit.', metric: 'nightRuns', target: 1, rewardXp: 150, rewardCredits: 120, icon: '🌙' },
  { id: 'collector', title: 'Collectionneur', description: 'Cumuler 37 découvertes : pistes + remontées + sommets.', metric: 'collector', target: 37, rewardXp: 320, rewardCredits: 260, icon: '🏆' },
];

export const CHALLENGE_BY_ID: Record<string, ChallengeDef> = Object.fromEntries(CHALLENGES.map((c) => [c.id, c]));

export interface SaveData {
  version: number;
  xp: number;
  credits: number;
  disciplinesTried: DisciplineId[];
  collection: {
    trails: string[];
    lifts: string[];
    summits: string[];
    stations: string[];
    zones: string[];
  };
  records: Record<string, RecordEntry>;
  activities: Record<string, ActivitySave>;
  seriesDone: string[];
  collectionRewards: string[];
  challenges: Record<string, boolean>;
  unlocks: string[];
  stats: StatsData;
  settings: SettingsData;
  lastDiscipline: DisciplineId;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function defaultSettings(): SettingsData {
  return {
    quality: 'auto',
    sensitivity: 1,
    joystickRight: false,
    cameraShake: true,
    showHints: true,
    audioMaster: 0.8,
    musicVolume: 0.55,
    ambienceVolume: 0.65,
    sfxVolume: 0.85,
  };
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    xp: 0,
    credits: 0,
    disciplinesTried: [],
    collection: { trails: [], lifts: [], summits: [], stations: [], zones: [] },
    records: {},
    activities: {},
    seriesDone: [],
    collectionRewards: [],
    challenges: {},
    unlocks: [],
    stats: {
      runs: 0,
      liftsRidden: 0,
      tricks: 0,
      crashes: 0,
      distance: 0,
      stormRuns: 0,
      nightRuns: 0,
      maxSpeed: 0,
      bestChamois: null,
      xpDistanceAwarded: 0,
    },
    settings: defaultSettings(),
    lastDiscipline: 'alpine',
  };
}

export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  return Math.round(240 * Math.pow(level - 1, 1.55));
}

export function levelFromXp(xp: number): number {
  let level = 1;
  while (level < 60 && xp >= xpForLevel(level + 1)) level++;
  return level;
}

export interface LevelInfo {
  level: number;
  xp: number;
  levelFloor: number;
  nextLevelAt: number;
  intoLevel: number;
  needed: number;
  ratio: number;
}

export function levelInfo(xp: number): LevelInfo {
  const level = levelFromXp(xp);
  const levelFloor = xpForLevel(level);
  const nextLevelAt = xpForLevel(level + 1);
  const needed = Math.max(1, nextLevelAt - levelFloor);
  return { level, xp, levelFloor, nextLevelAt, intoLevel: xp - levelFloor, needed, ratio: Math.max(0, Math.min(1, (xp - levelFloor) / needed)) };
}

const DIFFICULTY_XP: Record<Difficulty, number> = { green: 14, blue: 24, red: 38, black: 58, yellow: 46 };
const DIFFICULTY_CREDITS: Record<Difficulty, number> = { green: 14, blue: 24, red: 38, black: 58, yellow: 46 };

export interface RunInput {
  trailId: string;
  trailName: string;
  difficulty: Difficulty;
  time: number;
  maxSpeed: number;
  crashes: number;
}

export interface ProgressReport {
  xpGained: number;
  creditsGained: number;
  levelBefore: number;
  levelAfter: number;
  completed: ChallengeDef[];
  isRecord: boolean;
  previousBest: number | null;
  newTrail: boolean;
}

function emptyReport(save: SaveData): ProgressReport {
  return {
    xpGained: 0,
    creditsGained: 0,
    levelBefore: levelFromXp(save.xp),
    levelAfter: levelFromXp(save.xp),
    completed: [],
    isRecord: false,
    previousBest: null,
    newTrail: false,
  };
}

function finishReport<T extends ProgressReport>(save: SaveData, report: T): T {
  report.levelAfter = levelFromXp(save.xp);
  return report;
}

function safeStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* stockage bloqué */
  }
  return null;
}

export class Progression {
  private readonly storage: StorageLike | null;
  data: SaveData = defaultSave();

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? safeStorage() : storage;
    this.load();
  }

  // ── Persistance ───────────────────────────────────────────────────────────

  load(): SaveData {
    const base = defaultSave();
    try {
      const raw = this.storage?.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SaveData>;
        if (parsed && typeof parsed === 'object') {
          base.xp = Number.isFinite(parsed.xp) ? Math.max(0, Math.floor(parsed.xp as number)) : 0;
          base.credits = Number.isFinite(parsed.credits) ? Math.max(0, Math.floor(parsed.credits as number)) : 0;
          base.disciplinesTried = Array.isArray(parsed.disciplinesTried) ? parsed.disciplinesTried.filter(isDisciplineId) : [];
          const col = parsed.collection;
          if (col && typeof col === 'object') {
            const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
            base.collection = { trails: arr(col.trails), lifts: arr(col.lifts), summits: arr(col.summits), stations: arr(col.stations), zones: arr(col.zones) };
          }
          base.collectionRewards = Array.isArray(parsed.collectionRewards) ? parsed.collectionRewards.filter((x): x is string => typeof x === 'string') : [];
          base.seriesDone = Array.isArray(parsed.seriesDone) ? parsed.seriesDone.filter((x): x is string => typeof x === 'string') : [];
          if (parsed.activities && typeof parsed.activities === 'object') {
            for (const [id, raw] of Object.entries(parsed.activities)) {
              if (!raw || typeof raw !== 'object') continue;
              const a = raw as Partial<ActivitySave>;
              if (!Number.isFinite(a.time) || !Number.isFinite(a.score)) continue;
              const m = a.medal === 'bronze' || a.medal === 'silver' || a.medal === 'gold' ? a.medal : null;
              base.activities[id] = {
                time: Math.max(0.01, Number(a.time)),
                score: Number(a.score),
                medal: m,
                completed: a.completed === true,
                at: Number.isFinite(a.at) ? Number(a.at) : Date.now(),
              };
            }
          }
          if (parsed.records && typeof parsed.records === 'object') {
            for (const [id, rec] of Object.entries(parsed.records)) {
              if (rec && typeof rec === 'object' && Number.isFinite((rec as RecordEntry).time)) {
                const r = rec as RecordEntry;
                base.records[id] = {
                  time: Math.max(0.1, Number(r.time)),
                  maxSpeed: Number.isFinite(r.maxSpeed) ? Number(r.maxSpeed) : 0,
                  crashes: Number.isFinite(r.crashes) ? Math.floor(r.crashes) : 0,
                  at: Number.isFinite(r.at) ? Number(r.at) : Date.now(),
                };
              }
            }
          }
          if (parsed.challenges && typeof parsed.challenges === 'object') {
            for (const [id, v] of Object.entries(parsed.challenges)) if (v) base.challenges[id] = true;
          }
          base.unlocks = Array.isArray(parsed.unlocks) ? parsed.unlocks.filter((x): x is string => typeof x === 'string' && UNLOCKS.some((u) => u.id === x)) : [];
          if (parsed.stats && typeof parsed.stats === 'object') {
            const s = parsed.stats as Partial<StatsData>;
            base.stats = {
              runs: Number.isFinite(s.runs) ? Math.max(0, Math.floor(s.runs as number)) : 0,
              liftsRidden: Number.isFinite(s.liftsRidden) ? Math.max(0, Math.floor(s.liftsRidden as number)) : 0,
              tricks: Number.isFinite(s.tricks) ? Math.max(0, Math.floor(s.tricks as number)) : 0,
              crashes: Number.isFinite(s.crashes) ? Math.max(0, Math.floor(s.crashes as number)) : 0,
              distance: Number.isFinite(s.distance) ? Math.max(0, Number(s.distance)) : 0,
              stormRuns: Number.isFinite(s.stormRuns) ? Math.max(0, Math.floor(s.stormRuns as number)) : 0,
              nightRuns: Number.isFinite(s.nightRuns) ? Math.max(0, Math.floor(s.nightRuns as number)) : 0,
              maxSpeed: Number.isFinite(s.maxSpeed) ? Math.max(0, Number(s.maxSpeed)) : 0,
              bestChamois: Number.isFinite(s.bestChamois) ? Number(s.bestChamois) : null,
              xpDistanceAwarded: Number.isFinite(s.xpDistanceAwarded) ? Math.max(0, Math.floor(s.xpDistanceAwarded as number)) : 0,
            };
          }
          if (parsed.settings && typeof parsed.settings === 'object') {
            const st = parsed.settings as Partial<SettingsData>;
            base.settings = {
              quality: st.quality === 'low' || st.quality === 'medium' || st.quality === 'high' || st.quality === 'auto' ? st.quality : 'auto',
              sensitivity: Number.isFinite(st.sensitivity) ? Math.max(0.5, Math.min(1.5, Number(st.sensitivity))) : 1,
              joystickRight: st.joystickRight === true,
              cameraShake: st.cameraShake !== false,
              showHints: st.showHints !== false,
              audioMaster: Number.isFinite(st.audioMaster) ? Math.max(0, Math.min(1, Number(st.audioMaster))) : 0.8,
              musicVolume: Number.isFinite(st.musicVolume) ? Math.max(0, Math.min(1, Number(st.musicVolume))) : 0.55,
              ambienceVolume: Number.isFinite(st.ambienceVolume) ? Math.max(0, Math.min(1, Number(st.ambienceVolume))) : 0.65,
              sfxVolume: Number.isFinite(st.sfxVolume) ? Math.max(0, Math.min(1, Number(st.sfxVolume))) : 0.85,
            };
          }
          if (isDisciplineId(parsed.lastDiscipline)) base.lastDiscipline = parsed.lastDiscipline;
        }
      }
      // Migration du record Lot 1.
      if (!base.records['combe-du-chamois']) {
        const legacy = this.storage?.getItem(LEGACY_BEST_KEY);
        const best = legacy !== null && legacy !== undefined ? Number(legacy) : NaN;
        if (Number.isFinite(best) && best > 5) {
          base.records['combe-du-chamois'] = { time: best, maxSpeed: 0, crashes: 0, at: Date.now() };
          base.stats.bestChamois = best;
        }
      }
    } catch {
      /* sauvegarde illisible : on repart d'une sauvegarde saine */
    }
    this.data = base;
    return this.data;
  }

  save(): void {
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      /* quota ou navigation privée : le jeu continue en mémoire */
    }
  }

  resetProgress(): void {
    const settings = this.data.settings;
    this.data = defaultSave();
    this.data.settings = settings;
    this.save();
  }

  // ── Niveau, XP, crédits ───────────────────────────────────────────────────

  get level(): number {
    return levelFromXp(this.data.xp);
  }

  get levelInfo(): LevelInfo {
    return levelInfo(this.data.xp);
  }

  addXp(amount: number): void {
    if (amount > 0) this.data.xp += Math.round(amount);
  }

  addCredits(amount: number): void {
    if (amount > 0) this.data.credits += Math.round(amount);
  }

  // ── Défis ─────────────────────────────────────────────────────────────────

  challengeProgress(def: ChallengeDef): { value: number; target: number; done: boolean; claimed: boolean } {
    const d = this.data;
    let value = 0;
    switch (def.metric) {
      case 'runs':
        value = d.stats.runs;
        break;
      case 'chamois':
        value = d.stats.bestChamois !== null && d.stats.bestChamois <= 75 ? 1 : 0;
        break;
      case 'tricks':
        value = d.stats.tricks;
        break;
      case 'liftsRidden':
        value = d.stats.liftsRidden;
        break;
      case 'disciplines':
        value = d.disciplinesTried.length;
        break;
      case 'stations':
        value = d.collection.stations.length;
        break;
      case 'trails':
        value = d.collection.trails.length;
        break;
      case 'summits':
        value = d.collection.summits.length;
        break;
      case 'stormRuns':
        value = d.stats.stormRuns;
        break;
      case 'nightRuns':
        value = d.stats.nightRuns;
        break;
      case 'collector':
        value = d.collection.trails.length + d.collection.lifts.length + d.collection.summits.length;
        break;
    }
    const done = value >= def.target;
    return { value: Math.min(value, def.target), target: def.target, done, claimed: d.challenges[def.id] === true };
  }

  /** Attribue les récompenses des défis nouvellement terminés. */
  checkChallenges(): ChallengeDef[] {
    const newly: ChallengeDef[] = [];
    for (const def of CHALLENGES) {
      if (this.data.challenges[def.id]) continue;
      if (this.challengeProgress(def).done) {
        this.data.challenges[def.id] = true;
        this.addXp(def.rewardXp);
        this.addCredits(def.rewardCredits);
        newly.push(def);
      }
    }
    if (newly.length > 0) this.save();
    return newly;
  }

  // ── Collection ────────────────────────────────────────────────────────────

  discoverTrail(id: string): ProgressReport {
    const report = emptyReport(this.data);
    if (!this.data.collection.trails.includes(id)) {
      this.data.collection.trails.push(id);
      report.newTrail = true;
      report.xpGained += 30;
      report.creditsGained += 10;
      this.addXp(30);
      this.addCredits(10);
    }
    const completed = this.checkChallenges();
    report.completed = completed;
    this.save();
    return finishReport(this.data, report);
  }

  discoverLift(lift: Lift): ProgressReport {
    const report = emptyReport(this.data);
    if (!this.data.collection.lifts.includes(lift.id)) {
      this.data.collection.lifts.push(lift.id);
      report.xpGained += 30;
      report.creditsGained += 15;
      this.addXp(30);
      this.addCredits(15);
    }
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  discoverSummit(id: string): ProgressReport {
    const report = emptyReport(this.data);
    if (!this.data.collection.summits.includes(id)) {
      this.data.collection.summits.push(id);
      report.xpGained += 80;
      report.creditsGained += 50;
      this.addXp(80);
      this.addCredits(50);
    }
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  discoverStation(id: string): ProgressReport {
    const report = emptyReport(this.data);
    if (!this.data.collection.stations.includes(id)) {
      this.data.collection.stations.push(id);
      report.xpGained += 50;
      report.creditsGained += 30;
      this.addXp(50);
      this.addCredits(30);
    }
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  // ── Actions de jeu ────────────────────────────────────────────────────────

  tryDiscipline(id: DisciplineId): ProgressReport {
    const report = emptyReport(this.data);
    if (!this.data.disciplinesTried.includes(id)) {
      this.data.disciplinesTried.push(id);
      report.xpGained += 25;
      report.creditsGained += 15;
      this.addXp(25);
      this.addCredits(15);
    }
    this.data.lastDiscipline = id;
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  addTrick(): ProgressReport {
    const report = emptyReport(this.data);
    this.data.stats.tricks += 1;
    report.xpGained += 20;
    report.creditsGained += 10;
    this.addXp(20);
    this.addCredits(10);
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  addLiftRide(lift: Lift): ProgressReport {
    const report = emptyReport(this.data);
    this.data.stats.liftsRidden += 1;
    report.xpGained += 12;
    report.creditsGained += 8;
    this.addXp(12);
    this.addCredits(8);
    if (!this.data.collection.lifts.includes(lift.id)) {
      this.data.collection.lifts.push(lift.id);
      report.xpGained += 30;
      report.creditsGained += 15;
      this.addXp(30);
      this.addCredits(15);
    }
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  addDistance(meters: number): ProgressReport {
    const report = emptyReport(this.data);
    if (!(meters > 0)) return report;
    this.data.stats.distance += meters;
    const due = Math.floor(this.data.stats.distance / 200);
    const delta = due - this.data.stats.xpDistanceAwarded;
    if (delta > 0) {
      this.data.stats.xpDistanceAwarded = due;
      report.xpGained += delta * 4;
      this.addXp(delta * 4);
    }
    this.save();
    return finishReport(this.data, report);
  }

  recordRun(input: RunInput, context: { night: boolean; storm: boolean; now?: number }): ProgressReport {
    const d = this.data;
    const report = emptyReport(d);
    const isNewTrail = !d.collection.trails.includes(input.trailId);
    if (isNewTrail) {
      d.collection.trails.push(input.trailId);
      report.newTrail = true;
      report.xpGained += 30;
      report.creditsGained += 10;
    }
    const previous = d.records[input.trailId];
    const isRecord = !previous || input.time < previous.time - 0.05;
    report.isRecord = isRecord;
    report.previousBest = previous ? previous.time : null;
    if (isRecord) {
      d.records[input.trailId] = {
        time: Math.round(input.time * 100) / 100,
        maxSpeed: Math.round(input.maxSpeed * 10) / 10,
        crashes: input.crashes,
        at: context.now ?? Date.now(),
      };
      report.creditsGained += 20;
      this.addCredits(20);
    }
    const diffXp = DIFFICULTY_XP[input.difficulty];
    const diffCredits = DIFFICULTY_CREDITS[input.difficulty];
    const cleanBonus = input.crashes === 0 ? 10 : 0;
    report.xpGained += diffXp + cleanBonus;
    report.creditsGained += diffCredits;
    this.addXp(diffXp + cleanBonus);
    this.addCredits(diffCredits);

    d.stats.runs += 1;
    d.stats.crashes += input.crashes;
    d.stats.maxSpeed = Math.max(d.stats.maxSpeed, input.maxSpeed);
    if (input.trailId === 'combe-du-chamois') {
      d.stats.bestChamois = d.stats.bestChamois === null ? input.time : Math.min(d.stats.bestChamois, input.time);
      try {
        this.storage?.setItem(LEGACY_BEST_KEY, Math.min(d.stats.bestChamois, d.records[input.trailId]?.time ?? input.time).toFixed(2));
      } catch {
        /* ignore */
      }
    }
    if (context.night) d.stats.nightRuns += 1;
    if (context.storm) d.stats.stormRuns += 1;
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(d, report);
  }

  bestTime(trailId: string): number | null {
    return this.data.records[trailId]?.time ?? null;
  }

  // ── Activités, médailles, séries, classements locaux ─────────────────────

  activityRecord(id: string): ActivitySave | null {
    return this.data.activities[id] ?? null;
  }

  disciplineStats(id: DisciplineId): { completed: number; total: number; bestMedal: Medal | null } {
    const defs = ACTIVITIES.filter((a) => a.discipline === id);
    let completed = 0;
    let bestMedal: Medal | null = null;
    for (const def of defs) {
      const rec = this.data.activities[def.id];
      if (rec?.completed) completed += 1;
      if (rec?.medal) bestMedal = betterMedal(bestMedal, rec.medal);
    }
    return { completed, total: defs.length, bestMedal };
  }

  medalCount(): number {
    return Object.values(this.data.activities).filter((a) => a.medal !== null && a.completed).length;
  }

  /** Enregistre un résultat d'activité : record, médaille, récompense, séries. */
  completeActivity(def: ActivityDef, result: ActivityResult, now: number = Date.now()): ActivityReport {
    const d = this.data;
    const report: ActivityReport = {
      ...emptyReport(d),
      activityId: def.id,
      medal: null,
      newMedal: false,
      bestTime: 0,
      bestScore: 0,
      firstCompletion: false,
      seriesCompleted: [],
    };
    const prev = d.activities[def.id];
    const first = !prev?.completed;
    const medal = medalFor(def, result);
    report.previousBest = prev && prev.completed ? (def.lowerIsBetter ? prev.time : prev.score) : null;

    if (result.completed) {
      const previousMedal = prev?.medal ?? null;
      const time = prev?.completed ? Math.min(prev.time, result.time) : result.time;
      const score = prev?.completed ? Math.max(prev.score, result.score) : result.score;
      const isRecord = !prev?.completed || (def.lowerIsBetter ? result.time < prev.time - 0.01 : result.score > prev.score + 0.0001);
      d.activities[def.id] = {
        time: Math.round(time * 100) / 100,
        score: Math.round(score * 1000) / 1000,
        medal: betterMedal(previousMedal, medal),
        completed: true,
        at: now,
      };
      report.isRecord = isRecord;
      report.medal = medal;
      report.bestTime = d.activities[def.id].time;
      report.bestScore = d.activities[def.id].score;
      report.firstCompletion = first;
      report.newMedal = medal !== null && MEDAL_ORDER[medal] > (previousMedal ? MEDAL_ORDER[previousMedal] : 0);
      if (first) {
        report.xpGained += def.rewardXp;
        report.creditsGained += def.rewardCredits;
        this.addXp(def.rewardXp);
        this.addCredits(def.rewardCredits);
      } else if (report.newMedal) {
        const xp = Math.max(20, Math.round(def.rewardXp * 0.2));
        const cr = Math.max(10, Math.round(def.rewardCredits * 0.2));
        report.xpGained += xp;
        report.creditsGained += cr;
        this.addXp(xp);
        this.addCredits(cr);
      } else if (isRecord) {
        report.xpGained += 20;
        report.creditsGained += 10;
        this.addXp(20);
        this.addCredits(10);
      }
    }

    // Séries d'objectifs par discipline.
    for (const s of SERIES) {
      if (d.seriesDone.includes(s.id)) continue;
      if (seriesDone(s, this.disciplineStats(s.discipline))) {
        d.seriesDone.push(s.id);
        report.seriesCompleted.push(s);
        report.xpGained += s.rewardXp;
        report.creditsGained += s.rewardCredits;
        this.addXp(s.rewardXp);
        this.addCredits(s.rewardCredits);
      }
    }
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(d, report);
  }

  discoverZone(id: string): ProgressReport {
    const report = emptyReport(this.data);
    if (!this.data.collection.zones.includes(id)) {
      this.data.collection.zones.push(id);
      report.xpGained += 40;
      report.creditsGained += 20;
      this.addXp(40);
      this.addCredits(20);
    }
    report.completed = this.checkChallenges();
    this.save();
    return finishReport(this.data, report);
  }

  /** Récompenses de collection (pistes, remontées, sommets, zones, médailles). */
  checkCollectionRewards(counts: MilestoneCounts): MilestoneReport {
    const d = this.data;
    const levelBefore = this.level;
    const milestones: CollectionMilestone[] = [];
    let xp = 0;
    let credits = 0;
    for (const m of COLLECTION_MILESTONES) {
      if (d.collectionRewards.includes(m.id)) continue;
      if (!milestoneDone(m, counts)) continue;
      d.collectionRewards.push(m.id);
      milestones.push(m);
      xp += m.rewardXp;
      credits += m.rewardCredits;
    }
    if (milestones.length > 0) {
      this.addXp(xp);
      this.addCredits(credits);
      this.save();
    }
    return { milestones, xpGained: xp, creditsGained: credits, levelBefore, levelAfter: this.level };
  }

  // ── Déblocages ────────────────────────────────────────────────────────────

  owns(id: string): boolean {
    return this.data.unlocks.includes(id);
  }

  canBuy(id: string): { ok: boolean; reason: string } {
    const def = UNLOCKS.find((u) => u.id === id);
    if (!def) return { ok: false, reason: 'Inconnu' };
    if (this.owns(id)) return { ok: false, reason: 'Déjà débloqué' };
    if (this.level < def.minLevel) return { ok: false, reason: `Niveau ${def.minLevel} requis` };
    if (this.data.credits < def.cost) return { ok: false, reason: `Crédits insuffisants (${def.cost})` };
    return { ok: true, reason: '' };
  }

  buyUnlock(id: string): boolean {
    const check = this.canBuy(id);
    if (!check.ok) return false;
    const def = UNLOCKS.find((u) => u.id === id) as UnlockDef;
    this.data.credits -= def.cost;
    this.data.unlocks.push(id);
    this.save();
    return true;
  }

  cosmeticState(): { outfit: 'default' | 'gold' | 'night'; board: 'default' | 'freeride'; sled: 'default' | 'carbon' } {
    return {
      outfit: this.owns('outfit-night') ? 'night' : this.owns('outfit-gold') ? 'gold' : 'default',
      board: this.owns('board-freeride') ? 'freeride' : 'default',
      sled: this.owns('sled-carbon') ? 'carbon' : 'default',
    };
  }

  // ── Réglages ──────────────────────────────────────────────────────────────

  updateSettings(partial: Partial<SettingsData>): void {
    const next = { ...this.data.settings, ...partial };
    next.sensitivity = Math.max(0.5, Math.min(1.5, Number.isFinite(next.sensitivity) ? next.sensitivity : 1));
    next.quality = next.quality === 'low' || next.quality === 'medium' || next.quality === 'high' || next.quality === 'auto' ? next.quality : 'auto';
    const vol = (v: unknown, fb: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, Number(v))) : fb);
    next.audioMaster = vol(next.audioMaster, 0.8);
    next.musicVolume = vol(next.musicVolume, 0.55);
    next.ambienceVolume = vol(next.ambienceVolume, 0.65);
    next.sfxVolume = vol(next.sfxVolume, 0.85);
    this.data.settings = next;
    this.save();
  }
}
