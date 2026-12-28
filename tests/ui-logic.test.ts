import { describe, expect, it } from 'vitest';
import { formatAltitude, formatDistanceShort, formatSpeed, formatTime } from '../src/game/format';
import { minimapInfo, minimapViewFor, worldToMinimap } from '../src/game/minimap';
import { computeResortLayout, pointSegmentDistance } from '../src/game/layout';
import { ColliderGrid } from '../src/game/colliders';
import { WORLD, trailCenterX, trailDistance, trailYaw } from '../src/game/terrain';

describe('Formatage du HUD', () => {
  it('formate le chrono en minutes, secondes et dixièmes', () => {
    expect(formatTime(0)).toBe('00:00.0');
    expect(formatTime(9.47)).toBe('00:09.4');
    expect(formatTime(61.29)).toBe('01:01.2');
    expect(formatTime(125.96)).toBe('02:05.9');
    expect(formatTime(-4)).toBe('00:00.0');
    expect(formatTime(Number.NaN)).toBe('00:00.0');
  });

  it('formate vitesse, altitude et distance', () => {
    expect(formatSpeed(0)).toBe('0');
    expect(formatSpeed(87.6)).toBe('88');
    expect(formatSpeed(Number.NaN)).toBe('0');
    expect(formatAltitude(634.2)).toBe('634 M');
    expect(formatDistanceShort(1284)).toBe('1,3 km');
  });
});

describe('Mini-carte', () => {
  it('centre le joueur et place la descente (+Z) vers le haut', () => {
    const view = minimapViewFor(10, 20, 100);
    const center = worldToMinimap(10, 20, view, 200);
    expect(center).toEqual({ x: 100, y: 100 });
    const ahead = worldToMinimap(10, 70, view, 200);
    expect(ahead.x).toBeCloseTo(100, 6);
    expect(ahead.y).toBeCloseTo(50, 6);
    const right = worldToMinimap(60, 20, view, 200);
    expect(right.x).toBeCloseTo(150, 6);
    expect(right.y).toBeCloseTo(100, 6);
    const behind = worldToMinimap(10, -30, view, 200);
    expect(behind.y).toBeCloseTo(150, 6);
  });

  it('calcule altitude et pente locales', () => {
    const info = minimapInfo(trailCenterX(WORLD.playerStartZ), WORLD.playerStartZ);
    expect(info.altitude).toBeGreaterThan(600);
    expect(info.gradientDeg).toBeGreaterThan(8);
    expect(info.gradientDeg).toBeLessThan(35);
    expect(Number.isFinite(info.heading)).toBe(true);
    expect(Math.abs(info.heading)).toBeLessThan(0.8);
    expect(Number.isFinite(trailYaw(WORLD.finishZ))).toBe(true);
  });
});

describe('Implantation du domaine', () => {
  it('place le refuge et les gares hors de la piste damée', () => {
    const layout = computeResortLayout();
    expect(trailDistance(layout.chalet.x, layout.chalet.z)).toBeGreaterThan(8);
    expect(trailDistance(layout.stationTop.x, layout.stationTop.z)).toBeGreaterThan(25);
    expect(trailDistance(layout.stationBottom.x, layout.stationBottom.z)).toBeGreaterThan(25);
    expect(trailDistance(layout.signStart.x, layout.signStart.z)).toBeGreaterThan(1.5);
    expect(trailDistance(layout.signMid.x, layout.signMid.z)).toBeGreaterThan(1.5);
    expect(layout.stationTop.z).toBeLessThan(layout.stationBottom.z);
    const d = Math.hypot(layout.stationTop.x - layout.chalet.x, layout.stationTop.z - layout.chalet.z);
    expect(d).toBeGreaterThan(20);
  });

  it('calcule la distance d’un point à un segment', () => {
    expect(pointSegmentDistance(5, 5, 0, 0, 10, 0)).toBeCloseTo(5, 5);
    expect(pointSegmentDistance(-3, 4, 0, 0, 10, 0)).toBeCloseTo(5, 5);
    expect(pointSegmentDistance(13, 4, 0, 0, 10, 0)).toBeCloseTo(5, 5);
  });
});

describe('Grille de collisions', () => {
  it('détecte les obstacles proches et ignore les autres', () => {
    const grid = new ColliderGrid(20);
    grid.addAll([
      { x: 0, z: 0, r: 0.5, kind: 'tree' },
      { x: 100, z: 100, r: 2, kind: 'rock' },
      { x: 100.5, z: 100.2, r: 2.5, kind: 'structure' },
    ]);
    expect(grid.hit(0.4, 0, 0.3)?.kind).toBe('tree');
    expect(grid.hit(2, 0, 0.3)).toBeNull();
    expect(grid.hit(98.5, 100, 0.4)?.kind).toBe('rock');
    expect(grid.hit(200, 200, 0.5)).toBeNull();
  });
});
