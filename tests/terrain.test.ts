import { describe, expect, it } from 'vitest';
import {
  WORLD,
  TRAIL,
  heightAt,
  isOnTrail,
  makeRng,
  sampleTerrain,
  trailBaseY,
  trailCenterX,
  trailDistance,
  trailLength,
  trailPointAt,
  trailProgress,
  trailYaw,
} from '../src/game/terrain';

describe('Terrain — Dent de Valmont', () => {
  it('fixe une altitude de départ et d’arrivée cohérentes', () => {
    const start = heightAt(trailCenterX(WORLD.playerStartZ), WORLD.playerStartZ);
    const end = heightAt(trailCenterX(WORLD.finishZ), WORLD.finishZ);
    expect(start).toBeGreaterThan(600);
    expect(end).toBeLessThan(280);
    expect(start - end).toBeGreaterThan(320);
    expect(trailBaseY(WORLD.startZ)).toBe(WORLD.startY);
    expect(trailBaseY(WORLD.finishZ)).toBe(WORLD.endY);
  });

  it('descend de façon régulière le long de la piste', () => {
    let previous = heightAt(trailCenterX(WORLD.playerStartZ), WORLD.playerStartZ);
    for (let z = WORLD.playerStartZ + 10; z <= WORLD.finishZ; z += 10) {
      const h = heightAt(trailCenterX(z), z);
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeLessThan(previous);
      expect(previous - h).toBeLessThan(8);
      previous = h;
    }
  });

  it('laisse la piste damée plate au centre et relève les versants hors-piste', () => {
    for (const z of [-500, -200, 100, 400]) {
      const cx = trailCenterX(z);
      const center = heightAt(cx, z);
      const edge = heightAt(cx + WORLD.trailHalfWidth - 0.5, z);
      const slope = heightAt(cx + 150, z);
      expect(Math.abs(edge - center)).toBeLessThan(1.2);
      expect(slope).toBeGreaterThan(center + 5);
      expect(trailDistance(cx, z)).toBeLessThan(0);
      expect(isOnTrail(cx, z)).toBe(true);
      expect(isOnTrail(cx + WORLD.trailHalfWidth + 2, z)).toBe(false);
    }
  });

  it('est déterministe et sans trou ni valeur non finie', () => {
    const rng = makeRng(123);
    for (let i = 0; i < 250; i++) {
      const x = (rng() - 0.5) * 1400;
      const z = -780 + rng() * 1980;
      const a = heightAt(x, z);
      const b = heightAt(x, z);
      expect(a).toBe(b);
      expect(Number.isFinite(a)).toBe(true);
      const s = sampleTerrain(x, z, 1);
      expect(s.ny).toBeGreaterThan(0.05);
      expect(s.ny).toBeLessThanOrEqual(1.0001);
      expect(s.slopeDeg).toBeGreaterThanOrEqual(0);
      expect(s.slopeDeg).toBeLessThan(90);
    }
  });

  it('mesure une piste de plus d’un kilomètre, orientée vers la descente', () => {
    const length = trailLength();
    expect(length).toBeGreaterThan(1100);
    expect(length).toBeLessThan(1450);
    expect(trailProgress(WORLD.playerStartZ)).toBe(0);
    expect(trailProgress(WORLD.finishZ)).toBe(1);
    expect(trailProgress(WORLD.finishZ + 80)).toBe(1);
    const yaw = trailYaw(WORLD.playerStartZ);
    expect(Math.abs(yaw)).toBeLessThan(0.6);
    const p = trailPointAt(0.5);
    expect(p.x).toBeCloseTo(trailCenterX(p.z), 5);
    expect(p.z).toBeGreaterThan(WORLD.playerStartZ);
    expect(p.z).toBeLessThan(WORLD.finishZ);
  });

  it('conserve l’identité de la piste signature', () => {
    expect(TRAIL.name).toBe('Combe du Chamois');
    expect(TRAIL.difficulty).toBe('Bleue');
    expect(TRAIL.massif).toBe('Dent de Valmont');
    expect(trailCenterX(WORLD.startZ)).toBeCloseTo(0, 6);
  });
});
