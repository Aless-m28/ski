import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildWorldFeatures, downhillAt } from '../src/world/WorldFeatures';
import { buildActivities } from '../src/activities/Activities';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const features = buildWorldFeatures(hf, spawn);
const activities = buildActivities(hf, features, spawn);

const slopeDeg = (x: number, z: number): number => (downhillAt(hf, x, z).slope * 180) / Math.PI;

describe('Lot 8 — zones jouables (placement sur le terrain reel)', () => {
  it('les zones VTT sont carrossables (pas de paroi qui fait chuter a la teleportation)', () => {
    const vtt = features.areas.filter((a) => a.kind === 'vtt-piste' || a.kind === 'vtt-foret');
    expect(vtt.length).toBeGreaterThanOrEqual(3);
    for (const a of vtt) {
      expect(slopeDeg(a.x, a.z), a.id).toBeLessThan(30);
      const yaw = downhillAt(hf, a.x, a.z).yaw;
      for (let dist = 30; dist <= 150; dist += 30) {
        const s = slopeDeg(a.x + Math.sin(yaw) * dist, a.z + Math.cos(yaw) * dist);
        expect(s, `${a.id} +${dist} m`).toBeLessThan(33);
      }
    }
  });

  it('le lac gele est un vrai lac (et non une pente de neige) avec une piste sur la glace', () => {
    const ice = features.areas.find((a) => a.kind === 'skating')!;
    const sc = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
    hf.coreAt(ice.x, ice.z, sc);
    expect(sc.lake).toBe(true);
    expect(slopeDeg(ice.x, ice.z)).toBeLessThan(25);
    const track = features.tracks.find((t) => t.discipline === 'skating')!;
    for (const p of track.points) {
      hf.coreAt(p.x, p.z, sc);
      expect(sc.lake, track.id).toBe(true);
      expect(slopeDeg(p.x, p.z), track.id).toBeLessThan(32);
    }
  });

  it('departs et portes des activites VTT / speed riding / patinage sur terrain jouable', () => {
    const fresh = activities.filter((a) => ['vtt', 'speedriding', 'skating'].includes(a.discipline));
    expect(fresh.length).toBeGreaterThanOrEqual(8);
    for (const a of fresh) {
      expect(slopeDeg(a.site.x, a.site.z), a.id).toBeLessThan(42);
      for (const g of a.gates) expect(slopeDeg(g.x, g.z), a.id).toBeLessThan(42);
    }
  });
});
