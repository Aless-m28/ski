import { describe, expect, it } from 'vitest';
import {
  CHALLENGES,
  LEGACY_BEST_KEY,
  SAVE_KEY,
  UNLOCKS,
  Progression,
  levelFromXp,
  levelInfo,
  xpForLevel,
  type StorageLike,
} from '../src/game/progression';
import { getDomain } from '../src/game/domain';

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
    expect(progress.data.settings).toEqual({ quality: 'auto', sensitivity: 1, joystickRight: false, cameraShake: true, showHints: true });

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
});
