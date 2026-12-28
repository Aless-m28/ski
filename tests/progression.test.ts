import { describe, expect, it } from 'vitest';
import {
  CHALLENGES,
  LEGACY_BEST_KEY,
  SAVE_KEY,
  UNLOCKS,
  Progression,
  defaultSettings,
  levelFromXp,
  levelInfo,
  xpForLevel,
  type StorageLike,
} from '../src/game/progression';
import { getDomain } from '../src/game/domain';
import { ACTIVITIES, ACTIVITY_BY_ID, ZONES, localLeaderboard, medalFor, seriesDone } from '../src/game/activities';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function fresh(storage = new MemoryStorage()): { progress: Progression; storage: MemoryStorage } {
  return { progress: new Progression(storage), storage };
}

const COMBE = getDomain().trailById['combe-du-chamois'];
const OTHER = getDomain().trails.find((t) => t.id !== 'combe-du-chamois' && t.difficulty === 'red')!;

function runInput(trailId: string, difficulty: 'green' | 'blue' | 'red' | 'black' | 'yellow', time: number, crashes = 0) {
  return {
    trailId,
    trailName: trailId,
    difficulty,
    time,
    maxSpeed: 72,
    crashes,
  };
}

describe('Progression et sauvegarde', () => {
  it('part d’une sauvegarde saine et persiste après rechargement', () => {
    const { progress, storage } = fresh();
    expect(progress.data.xp).toBe(0);
    expect(progress.data.credits).toBe(0);
    expect(progress.level).toBe(1);
    expect(progress.data.settings).toEqual(defaultSettings());
    expect(progress.data.settings.audioMaster).toBeGreaterThan(0);
    expect(progress.data.settings.musicVolume).toBeGreaterThan(0);
    expect(progress.data.settings.ambienceVolume).toBeGreaterThan(0);
    expect(progress.data.settings.sfxVolume).toBeGreaterThan(0);

    progress.addXp(120);
    progress.addCredits(85);
    progress.updateSettings({ quality: 'low', sensitivity: 1.2 });
    progress.discoverTrail('combe-du-chamois');
    expect(storage.getItem(SAVE_KEY)).not.toBeNull();

    const reloaded = new Progression(storage);
    expect(reloaded.data.xp).toBe(150);
    expect(reloaded.data.credits).toBe(95);
    expect(reloaded.data.settings.quality).toBe('low');
    expect(reloaded.data.settings.sensitivity).toBeCloseTo(1.2, 5);
    expect(reloaded.data.collection.trails).toContain('combe-du-chamois');
  });

  it('tolère une sauvegarde corrompue ou un stockage bloqué', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '{ceci n’est pas du JSON');
    const progress = new Progression(storage);
    expect(progress.data.xp).toBe(0);
    expect(progress.data.collection.trails).toEqual([]);
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('bloqué');
      },
      setItem: () => {
        throw new Error('bloqué');
      },
      removeItem: () => {},
    };
    const p2 = new Progression(broken);
    expect(() => p2.addLiftRide(getDomain().lifts[0])).not.toThrow();
    const noStorage = new Progression(null);
    expect(noStorage.level).toBe(1);
  });

  it('calcule les niveaux et l’expérience', () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(240);
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(239)).toBe(1);
    expect(levelFromXp(240)).toBe(2);
    expect(levelFromXp(5000)).toBeGreaterThanOrEqual(4);
    const info = levelInfo(240 + 60);
    expect(info.level).toBe(2);
    expect(info.intoLevel).toBe(60);
    expect(info.needed).toBe(xpForLevel(3) - xpForLevel(2));
    expect(info.ratio).toBeCloseTo(60 / info.needed, 5);
  });

  it('découvre pistes, stations et sommets avec XP et crédits', () => {
    const { progress } = fresh();
    const trailReport = progress.discoverTrail(COMBE.id);
    expect(trailReport.newTrail).toBe(true);
    expect(trailReport.xpGained).toBe(30);
    expect(trailReport.creditsGained).toBe(10);
    const again = progress.discoverTrail(COMBE.id);
    expect(again.newTrail).toBe(false);
    expect(again.xpGained).toBe(0);

    const summit = progress.discoverSummit('dent');
    expect(summit.xpGained).toBeGreaterThanOrEqual(80);
    expect(progress.data.collection.summits).toContain('dent');

    progress.discoverStation('valmont');
    progress.discoverStation('arolles');
    expect(progress.data.collection.stations.length).toBe(2);
    const last = progress.discoverStation('cristaux');
    expect(last.completed.map((c) => c.id)).toContain('three-stations');
    expect(progress.data.challenges['three-stations']).toBe(true);
  });

  it('enregistre les records par piste et les améliore', () => {
    const { progress, storage } = fresh();
    const first = progress.recordRun(runInput(OTHER.id, 'red', 88), { night: false, storm: false, now: 1000 });
    expect(first.isRecord).toBe(true);
    expect(first.previousBest).toBeNull();
    expect(first.newTrail).toBe(true);
    expect(progress.bestTime(OTHER.id)).toBe(88);
    expect(progress.data.records[OTHER.id].at).toBe(1000);
    // 38 XP (rouge) + 10 (sans chute) + 30 (nouvelle piste) + 80 (défi première trace) + 25 (2e station? non) + ...
    expect(first.xpGained).toBeGreaterThanOrEqual(38 + 10 + 30);
    expect(first.completed.map((c) => c.id)).toContain('first-descent');

    const slower = progress.recordRun(runInput(OTHER.id, 'red', 95), { night: false, storm: false });
    expect(slower.isRecord).toBe(false);
    expect(slower.previousBest).toBe(88);
    expect(progress.bestTime(OTHER.id)).toBe(88);

    const faster = progress.recordRun(runInput(OTHER.id, 'red', 70, 1), { night: false, storm: false });
    expect(faster.isRecord).toBe(true);
    expect(faster.previousBest).toBe(88);
    expect(progress.bestTime(OTHER.id)).toBe(70);
    expect(progress.data.records[OTHER.id].crashes).toBe(1);
    expect(progress.data.stats.runs).toBe(3);
    expect(progress.data.stats.crashes).toBe(1);
    expect(storage.getItem(SAVE_KEY)).not.toBeNull();
  });

  it('gère les défis de la Combe, de nuit et de tempête', () => {
    const { progress, storage } = fresh();
    const quick = progress.recordRun(runInput(COMBE.id, 'blue', 62), { night: true, storm: true, now: 5000 });
    const ids = quick.completed.map((c) => c.id);
    expect(ids).toContain('first-descent');
    expect(ids).toContain('chamois-express');
    expect(ids).toContain('night-owl');
    expect(ids).toContain('storm-rider');
    expect(progress.data.stats.nightRuns).toBe(1);
    expect(progress.data.stats.stormRuns).toBe(1);
    expect(progress.data.stats.bestChamois).toBe(62);
    expect(Number(storage.getItem(LEGACY_BEST_KEY))).toBeCloseTo(62, 1);
    const slow = progress.recordRun(runInput(COMBE.id, 'blue', 80), { night: false, storm: false });
    expect(slow.completed.map((c) => c.id)).not.toContain('chamois-express');
    expect(progress.data.challenges['chamois-express']).toBe(true);
    expect(progress.data.stats.runs).toBe(2);
  });

  it('migre le record du Lot 1', () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_BEST_KEY, '61.25');
    const progress = new Progression(storage);
    expect(progress.bestTime('combe-du-chamois')).toBeCloseTo(61.25, 2);
    expect(progress.data.stats.bestChamois).toBeCloseTo(61.25, 2);
  });

  it('valide les figures, remontées, disciplines et distance', () => {
    const { progress } = fresh();
    const trick = progress.addTrick();
    expect(trick.xpGained).toBe(20);
    expect(trick.completed.map((c) => c.id)).toContain('first-360');
    expect(progress.data.stats.tricks).toBe(1);

    const lifts = getDomain().lifts;
    progress.addLiftRide(lifts[0]);
    progress.addLiftRide(lifts[1]);
    const third = progress.addLiftRide(lifts[2]);
    expect(third.completed.map((c) => c.id)).toContain('lift-3');
    expect(progress.data.stats.liftsRidden).toBe(3);
    expect(progress.data.collection.lifts.length).toBe(3);

    const d1 = progress.addDistance(450);
    expect(d1.xpGained).toBe(8);
    expect(progress.data.stats.distance).toBe(450);
    const d2 = progress.addDistance(150);
    expect(d2.xpGained).toBe(4);
    expect(progress.addDistance(-20).xpGained).toBe(0);

    progress.tryDiscipline('alpine');
    progress.tryDiscipline('snowboard');
    const thirdDisc = progress.tryDiscipline('sled');
    expect(thirdDisc.completed.map((c) => c.id)).toContain('three-disciplines');
    expect(progress.data.lastDiscipline).toBe('sled');
    expect(progress.data.disciplinesTried).toEqual(['alpine', 'snowboard', 'sled']);
  });

  it('débloque les cosmétiques avec niveau et crédits', () => {
    const { progress, storage } = fresh();
    progress.addXp(240);
    progress.addCredits(1000);
    expect(progress.level).toBe(2);
    expect(progress.canBuy('outfit-gold').ok).toBe(true);
    expect(progress.canBuy('inconnu').ok).toBe(false);
    expect(progress.buyUnlock('outfit-gold')).toBe(true);
    expect(progress.owns('outfit-gold')).toBe(true);
    expect(progress.data.credits).toBe(700);
    expect(progress.cosmeticState().outfit).toBe('gold');
    expect(progress.buyUnlock('outfit-gold')).toBe(false);
    expect(progress.canBuy('outfit-night').ok).toBe(false);

    expect(progress.buyUnlock('board-freeride')).toBe(true);
    expect(progress.cosmeticState().board).toBe('freeride');

    progress.addXp(500);
    progress.addCredits(1000);
    expect(progress.level).toBeGreaterThanOrEqual(3);
    expect(progress.buyUnlock('outfit-night')).toBe(true);
    expect(progress.buyUnlock('sled-carbon')).toBe(true);
    expect(progress.cosmeticState()).toEqual({ outfit: 'night', board: 'freeride', sled: 'carbon' });
    expect(UNLOCKS.every((u) => progress.owns(u.id))).toBe(true);

    const reloaded = new Progression(storage);
    expect(reloaded.cosmeticState()).toEqual({ outfit: 'night', board: 'freeride', sled: 'carbon' });
  });

  it('borne les réglages et les conserve lors d’une réinitialisation', () => {
    const { progress, storage } = fresh();
    progress.updateSettings({ sensitivity: 99, quality: 'low', joystickRight: true, cameraShake: false, showHints: false });
    expect(progress.data.settings.sensitivity).toBe(1.5);
    expect(progress.data.settings.quality).toBe('low');
    expect(progress.data.settings.joystickRight).toBe(true);
    expect(progress.data.settings.cameraShake).toBe(false);
    progress.updateSettings({ sensitivity: 0.1 });
    expect(progress.data.settings.sensitivity).toBe(0.5);
    progress.updateSettings({ quality: 'bad' as never });
    expect(progress.data.settings.quality).toBe('auto');

    progress.updateSettings({ quality: 'medium' });
    progress.addXp(600);
    progress.addCredits(400);
    progress.discoverTrail(COMBE.id);
    progress.recordRun(runInput(COMBE.id, 'blue', 70), { night: false, storm: false });
    progress.resetProgress();
    expect(progress.data.xp).toBe(0);
    expect(progress.data.credits).toBe(0);
    expect(progress.data.records).toEqual({});
    expect(progress.data.collection.trails).toEqual([]);
    expect(progress.data.lastDiscipline).toBe('alpine');
    expect(progress.data.settings.quality).toBe('medium');
    expect(progress.data.settings.joystickRight).toBe(true);
    expect(new Progression(storage).data.xp).toBe(0);
  });

  it('expose 12 défis et 4 déblocages cohérents', () => {
    expect(CHALLENGES.length).toBe(12);
    expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(12);
    for (const c of CHALLENGES) {
      expect(c.title.length).toBeGreaterThan(3);
      expect(c.target).toBeGreaterThan(0);
      expect(c.rewardXp).toBeGreaterThan(0);
      expect(c.rewardCredits).toBeGreaterThan(0);
    }
    expect(UNLOCKS.length).toBe(4);
    for (const u of UNLOCKS) {
      expect(u.cost).toBeGreaterThan(100);
      expect(u.minLevel).toBeGreaterThanOrEqual(2);
    }
  });

  it('enregistre activités, médailles, séries, zones et récompenses de collection', () => {
    const { progress, storage } = fresh();
    const slalom = ACTIVITY_BY_ID['alpine-slalom'];
    expect(ACTIVITIES.length).toBe(21);
    expect(ZONES.length).toBe(7);
    // Échec : rien n'est enregistré.
    const fail = progress.completeActivity(slalom, { time: 20, score: 0, completed: false });
    expect(fail.medal).toBeNull();
    expect(progress.activityRecord('alpine-slalom')).toBeNull();
    // Première réussite avec médaille d'argent (seuils 48/36/27).
    const xp0 = progress.data.xp;
    const r1 = progress.completeActivity(slalom, { time: 34, score: 0, completed: true });
    expect(r1.medal).toBe('silver');
    expect(r1.isRecord).toBe(true);
    expect(r1.firstCompletion).toBe(true);
    expect(r1.xpGained).toBeGreaterThan(0);
    expect(progress.data.xp).toBe(xp0 + r1.xpGained);
    expect(progress.activityRecord('alpine-slalom')?.medal).toBe('silver');
    expect(progress.data.seriesDone).toContain('alpine-serie-1');
    expect(progress.data.seriesDone).toContain('alpine-serie-2');
    expect(r1.seriesCompleted.map((s) => s.id)).toEqual(['alpine-serie-1', 'alpine-serie-2']);
    // Rejouer moins bien ne remplace pas le record.
    const r2 = progress.completeActivity(slalom, { time: 44, score: 0, completed: true });
    expect(r2.isRecord).toBe(false);
    expect(r2.medal).toBe('bronze');
    expect(progress.activityRecord('alpine-slalom')?.time).toBeCloseTo(34, 1);
    // Faire mieux : médaille d'or et nouveau record.
    const r3 = progress.completeActivity(slalom, { time: 25, score: 0, completed: true });
    expect(r3.medal).toBe('gold');
    expect(r3.isRecord).toBe(true);
    expect(r3.newMedal).toBe(true);
    expect(progress.data.seriesDone).toContain('alpine-serie-3');
    expect(progress.medalCount()).toBe(1);

    // Activité de score (précision d'atterrissage).
    const landing = ACTIVITY_BY_ID['wingsuit-landing'];
    const rl = progress.completeActivity(landing, { time: 80, score: 0.92, completed: true });
    expect(rl.medal).toBe('gold');
    expect(progress.activityRecord('wingsuit-landing')?.score).toBeCloseTo(0.92, 3);

    // Zone découverte.
    const zone = progress.discoverZone('lac-glace');
    expect(zone.xpGained).toBe(40);
    expect(progress.data.collection.zones).toEqual(['lac-glace']);
    expect(progress.discoverZone('lac-glace').xpGained).toBe(0);

    // Jalons de collection.
    const ms = progress.checkCollectionRewards({ trails: 25, lifts: 0, summits: 0, stations: 0, zones: 1, medals: 2 });
    expect(ms.milestones.map((m) => m.id)).toEqual(['trails-25']);
    expect(progress.data.collectionRewards).toContain('trails-25');
    expect(progress.checkCollectionRewards({ trails: 25, lifts: 0, summits: 0, stations: 0, zones: 1, medals: 2 }).milestones.length).toBe(0);

    // Persistance après rechargement.
    const reloaded = new Progression(storage);
    expect(reloaded.activityRecord('alpine-slalom')?.medal).toBe('gold');
    expect(reloaded.data.seriesDone).toContain('alpine-serie-3');
    expect(reloaded.data.collection.zones).toContain('lac-glace');
    expect(reloaded.data.collectionRewards).toContain('trails-25');
  });

  it('passe à la sauvegarde enrichie sans casser les anciennes données ni les volumes', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        v: 2,
        xp: 500,
        credits: 200,
        collection: { trails: ['combe-du-chamois'], lifts: [], summits: [], stations: [] },
        records: {},
        challenges: {},
        settings: { quality: 'low', sensitivity: 1.1, joystickRight: true, cameraShake: false, showHints: true },
      }),
    );
    const p = new Progression(storage);
    expect(p.data.xp).toBe(500);
    expect(p.data.collection.trails).toEqual(['combe-du-chamois']);
    expect(p.data.collection.zones).toEqual([]);
    expect(p.data.settings.quality).toBe('low');
    expect(p.data.settings.audioMaster).toBeCloseTo(0.8, 5);
    p.updateSettings({ audioMaster: 2, musicVolume: -1, ambienceVolume: 0.3, sfxVolume: 0.4 });
    expect(p.data.settings.audioMaster).toBe(1);
    expect(p.data.settings.musicVolume).toBe(0);
    expect(p.data.settings.ambienceVolume).toBeCloseTo(0.3, 5);
    const reloaded = new Progression(storage);
    expect(reloaded.data.settings.sfxVolume).toBeCloseTo(0.4, 5);
  });

  it('cohérence des seuils de médailles, séries et classements locaux', () => {
    for (const def of ACTIVITIES) {
      expect(def.rewardXp).toBeGreaterThan(0);
      expect(def.timeLimit).toBeGreaterThanOrEqual(0);
      const t = def.thresholds;
      if (def.lowerIsBetter) {
        expect(t.gold).toBeLessThan(t.silver);
        expect(t.silver).toBeLessThan(t.bronze);
      } else {
        expect(t.gold).toBeGreaterThan(t.silver);
        expect(t.silver).toBeGreaterThan(t.bronze);
      }
      expect(medalFor(def, { time: t.bronze, score: t.bronze, completed: false })).toBeNull();
      expect(medalFor(def, { time: t.silver, score: t.silver, completed: true })).toBe('silver');
      const worse = def.lowerIsBetter ? t.bronze + 0.01 : t.bronze - 0.01;
      expect(medalFor(def, { time: worse, score: worse, completed: true })).toBeNull();
      expect(medalFor(def, { time: t.gold, score: t.gold, completed: true })).toBe('gold');
      const lb = localLeaderboard(def, { time: t.gold, score: t.gold, completed: true });
      expect(lb.entries.filter((e) => e.isPlayer)).toHaveLength(1);
      expect(lb.rank).toBeGreaterThanOrEqual(1);
      expect(lb.rank).toBeLessThanOrEqual(6);
      for (let i = 1; i < lb.entries.length; i++) {
        const ok = def.lowerIsBetter ? lb.entries[i - 1].value <= lb.entries[i].value : lb.entries[i - 1].value >= lb.entries[i].value;
        expect(ok).toBe(true);
      }
      const lbNone = localLeaderboard(def, null);
      expect(lbNone.rank).toBeNull();
      expect(lbNone.entries).toHaveLength(5);
    }
    const stats = { completed: 1, total: 2, bestMedal: 'bronze' as const };
    expect(seriesDone({ id: 's', discipline: 'alpine', tier: 1, title: '', description: '', need: 'complete-one', rewardXp: 0, rewardCredits: 0 }, stats)).toBe(true);
    expect(seriesDone({ id: 's', discipline: 'alpine', tier: 2, title: '', description: '', need: 'silver-one', rewardXp: 0, rewardCredits: 0 }, stats)).toBe(false);
    expect(seriesDone({ id: 's', discipline: 'alpine', tier: 3, title: '', description: '', need: 'complete-all', rewardXp: 0, rewardCredits: 0 }, { completed: 2, total: 2, bestMedal: 'bronze' })).toBe(true);
  });
});
