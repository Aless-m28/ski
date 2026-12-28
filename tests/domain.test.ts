import { describe, expect, it } from 'vitest';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  buildDomain,
  domainPois,
  getDomain,
  gpsBearing,
  gpsDistance,
  gpsFromPoi,
  liftPointAt,
  makeTrailClearance,
  nearestLiftBase,
  nearestTrail,
  progressOnTrail,
  searchPois,
  trailAt,
  trailHalfWidth,
  trailPointAt,
  type Difficulty,
  type LiftType,
} from '../src/game/domain';
import { WORLD, heightAt } from '../src/game/terrain';

const domain = getDomain();

describe('Domaine skiable', () => {
  it('expose un domaine mis en cache et déterministe', () => {
    expect(getDomain()).toBe(domain);
    const other = buildDomain();
    expect(other.trails.length).toBe(domain.trails.length);
    expect(other.trailById['combe-du-chamois'].name).toBe(domain.trailById['combe-du-chamois'].name);
    expect(other.lifts.map((l) => l.id)).toEqual(domain.lifts.map((l) => l.id));
  });

  it('compte au moins 250 pistes nommées et uniques', () => {
    expect(domain.trails.length).toBeGreaterThanOrEqual(250);
    expect(domain.trails.length).toBe(260);
    const ids = new Set(domain.trails.map((t) => t.id));
    const names = new Set(domain.trails.map((t) => t.name));
    expect(ids.size).toBe(domain.trails.length);
    expect(names.size).toBe(domain.trails.length);
    for (const trail of domain.trails) {
      expect(trail.name.length).toBeGreaterThan(3);
      expect(trail.name).not.toMatch(/undefined|NaN/);
      expect(trail.startName.length).toBeGreaterThan(2);
      expect(trail.endName.length).toBeGreaterThan(2);
    }
  });

  it('répartit les cinq difficultés et respecte les totaux annoncés', () => {
    const counts: Record<Difficulty, number> = { green: 0, blue: 0, red: 0, black: 0, yellow: 0 };
    for (const trail of domain.trails) counts[trail.difficulty]++;
    expect(DIFFICULTY_ORDER).toEqual(['green', 'blue', 'red', 'black', 'yellow']);
    for (const diff of DIFFICULTY_ORDER) {
      expect(DIFFICULTIES[diff].label.length).toBeGreaterThan(3);
      expect(counts[diff]).toBeGreaterThan(10);
      expect(counts[diff]).toBe(domain.counts[diff]);
    }
    expect(counts).toEqual({ green: 58, blue: 84, red: 68, black: 34, yellow: 16 });
    expect(domain.trailById['combe-du-chamois'].difficulty).toBe('blue');
  });

  it('chaque piste est cohérente, descend et reste dans les limites', () => {
    const bounds = domain.bounds;
    for (const trail of domain.trails) {
      expect(trail.points.length).toBeGreaterThanOrEqual(3);
      expect(trail.length).toBeGreaterThan(70);
      expect(trail.drop).toBeGreaterThan(0);
      expect(trail.avgSlope).toBeGreaterThan(0);
      expect(trail.avgSlope).toBeLessThan(70);
      expect(trail.groomed).toBe(trail.difficulty !== 'yellow');
      const first = trail.points[0];
      const last = trail.points[trail.points.length - 1];
      expect(first.y).toBeGreaterThan(last.y);
      for (const p of trail.points) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.z)).toBe(true);
        expect(p.x).toBeGreaterThanOrEqual(bounds.minX - 1);
        expect(p.x).toBeLessThanOrEqual(bounds.maxX + 1);
        expect(p.z).toBeGreaterThanOrEqual(bounds.minZ - 1);
        expect(p.z).toBeLessThanOrEqual(bounds.maxZ + 1);
        expect(Math.abs(p.y - heightAt(p.x, p.z))).toBeLessThan(1.5);
      }
      for (let i = 1; i < trail.points.length; i++) {
        expect(trail.points[i].d).toBeGreaterThan(trail.points[i - 1].d);
      }
    }
  });

  it('relie chaque piste à une remontée existante et chaque remontée à des pistes', () => {
    const served = new Set<string>();
    for (const trail of domain.trails) {
      const lift = domain.liftById[trail.liftId];
      expect(lift, `remontée de ${trail.name}`).toBeDefined();
      expect(lift.trailIds).toContain(trail.id);
      served.add(lift.id);
      // Le départ de la piste est au sommet (ou à la gare) de sa remontée.
      const start = trail.points[0];
      const toTop = Math.hypot(start.x - lift.top.x, start.z - lift.top.z);
      const toBase = Math.hypot(start.x - lift.base.x, start.z - lift.base.z);
      expect(Math.min(toTop, toBase)).toBeLessThan(190);
    }
    for (const lift of domain.lifts) {
      expect(lift.trailIds.length).toBeGreaterThan(0);
      expect(served.has(lift.id)).toBe(true);
    }
  });

  it('contient 3 stations, 4 sommets et 13 remontées des quatre types', () => {
    expect(domain.stations.length).toBe(3);
    expect(domain.stations.map((s) => s.id).sort()).toEqual(['arolles', 'cristaux', 'valmont']);
    for (const s of domain.stations) {
      expect(s.villageName).toMatch(/Village/);
      expect(s.altitude).toBeGreaterThan(100);
    }
    expect(domain.sectors.length).toBe(3);
    expect(domain.summits.length).toBe(4);
    for (const summit of domain.summits) {
      expect(domain.liftById[summit.liftId]).toBeDefined();
      expect(summit.altitude).toBeGreaterThan(500);
    }
    expect(domain.lifts.length).toBe(13);
    const typeCounts: Record<LiftType, number> = { gondola: 0, chairlift: 0, cablecar: 0, surface: 0 };
    for (const lift of domain.lifts) {
      typeCounts[lift.type]++;
      expect(lift.length).toBeGreaterThan(80);
      expect(lift.duration).toBeGreaterThan(15);
      expect(lift.duration).toBeLessThan(260);
      expect(lift.carrierCount).toBeGreaterThanOrEqual(2);
      expect(lift.baseName.length).toBeGreaterThan(2);
      expect(lift.topName.length).toBeGreaterThan(2);
    }
    expect(typeCounts).toEqual({ gondola: 2, chairlift: 4, cablecar: 2, surface: 5 });
    expect(domain.lifts.map((l) => l.typeLabel)).toEqual(
      expect.arrayContaining(['Télécabine', 'Télésiège', 'Téléphérique', 'Téléski']),
    );
  });

  it('fournit des requêtes de piste et de remontée fiables', () => {
    const combe = domain.trailById['combe-du-chamois'];
    const mid = trailPointAt(combe, 0.5);
    expect(mid.progress).toBe(0.5);
    expect(progressOnTrail(combe, mid.x, mid.z)).toBeGreaterThan(0.45);
    expect(progressOnTrail(combe, mid.x, mid.z)).toBeLessThan(0.55);
    const start = trailPointAt(combe, 0);
    const near = nearestTrail(domain, start.x, start.z, (t) => t.id === combe.id);
    expect(near).not.toBeNull();
    expect(near!.distance).toBeLessThan(0.5);
    const hit = trailAt(domain, start.x, start.z, 20);
    expect(hit).not.toBeNull();
    expect(trailHalfWidth(combe)).toBe(WORLD.trailHalfWidth);
    const black = domain.trails.find((t) => t.difficulty === 'black')!;
    expect(trailHalfWidth(black)).toBe(6.5);

    for (const lift of domain.lifts) {
      const base = nearestLiftBase(domain, lift.base.x, lift.base.z, 3);
      expect(base?.lift.id).toBe(lift.id);
      const p0 = liftPointAt(lift, 0);
      const p1 = liftPointAt(lift, 0.5);
      const p2 = liftPointAt(lift, 1);
      expect(p0.x).toBeCloseTo(lift.base.x, 4);
      expect(p2.z).toBeCloseTo(lift.top.z, 4);
      if (lift.type === 'surface') expect(p1.y).toBeCloseTo(heightAt(p1.x, p1.z), 3);
      else expect(p1.y).toBeGreaterThan(heightAt(p1.x, p1.z) + 5);
      expect(Number.isFinite(p0.yaw)).toBe(true);
    }
    expect(nearestLiftBase(domain, 9000, 9000, 10)).toBeNull();
  });

  it('dégage les arbres autour des pistes', () => {
    const clearance = makeTrailClearance(domain, 4);
    const p = trailPointAt(domain.trailById['combe-du-chamois'], 0.3);
    expect(clearance(p.x, p.z)).toBe(true);
    expect(clearance(-640, 1100)).toBe(false);
  });

  it('alimente la carte : POI, recherche et GPS', () => {
    const pois = domainPois(domain);
    expect(pois.length).toBe(domain.trails.length + domain.lifts.length + domain.stations.length + domain.summits.length);
    const combeResults = searchPois(pois, 'combe chamois');
    expect(combeResults[0].id).toBe('combe-du-chamois');
    const accentless = searchPois(pois, 'telecabine');
    expect(accentless.length).toBeGreaterThan(0);
    expect(accentless[0].kind).toBe('lift');
    const station = searchPois(pois, 'cristaux').find((p) => p.kind === 'station');
    expect(station).toBeDefined();
    expect(searchPois(pois, 'zzzz-inexistant')).toEqual([]);

    const combe = domain.trailById['combe-du-chamois'];
    const trailPoi = pois.find((p) => p.kind === 'trail' && p.id === 'combe-du-chamois')!;
    const gps = gpsFromPoi(trailPoi);
    const end = combe.points[combe.points.length - 1];
    expect(gps.x).toBeCloseTo(end.x, 3);
    expect(gps.z).toBeCloseTo(end.z, 3);
    expect(gpsDistance(gps, end.x, end.z)).toBe(0);
    expect(gpsDistance(gps, end.x, end.z - 30)).toBeCloseTo(30, 3);
    expect(gpsBearing(gps, end.x, end.z - 30)).toBeCloseTo(0, 3);
    expect(gpsBearing(gps, end.x - 30, end.z)).toBeCloseTo(Math.PI / 2, 3);

    const liftPoi = pois.find((p) => p.kind === 'lift')!;
    const liftGps = gpsFromPoi(liftPoi);
    expect(liftGps.x).toBe(liftPoi.lift.base.x);
  });
});
