import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildWorldFeatures } from '../src/world/WorldFeatures';
import { buildActivities } from '../src/activities/Activities';
import { buildDestinations, type LiftLike } from '../src/ui/Destinations';
import { WORLD } from '../src/world/WorldConfig';
import { DISCIPLINE_IDS } from '../src/disciplines/types';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const features = buildWorldFeatures(hf, spawn);
const activities = buildActivities(hf, features, spawn);

// Remontees factices (independantes de src/world/Lifts.ts, ecrit en parallele).
const fakeLifts: LiftLike[] = [
  {
    id: 'test-gondola',
    name: 'Télécabine du Valmont',
    kind: 'gondola',
    bottom: { x: spawn.x - 90, y: hf.heightAt(spawn.x - 90, spawn.z), z: spawn.z, yaw: spawn.yaw },
    top: { x: spawn.x + 80, y: hf.heightAt(spawn.x + 80, spawn.z + 20), z: spawn.z + 20, yaw: spawn.yaw + Math.PI },
  },
  {
    id: 'test-chair',
    name: 'Télésiège du Park',
    kind: 'chairlift',
    bottom: { x: spawn.x + 120, y: hf.heightAt(spawn.x + 120, spawn.z - 60), z: spawn.z - 60, yaw: spawn.yaw },
    top: { x: spawn.x + 200, y: hf.heightAt(spawn.x + 200, spawn.z - 140), z: spawn.z - 140, yaw: spawn.yaw + Math.PI },
  },
];

const dests = buildDestinations(hf, features, { defs: fakeLifts }, spawn, activities);

describe('Destinations teleportables de la carte', () => {
  it('contient assez de destinations, avec des identifiants uniques', () => {
    expect(dests.length).toBeGreaterThan(25);
    const ids = dests.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of dests) {
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.hint.length).toBeGreaterThan(0);
      expect(d.group.length).toBeGreaterThan(0);
      expect(Number.isFinite(d.x)).toBe(true);
      expect(Number.isFinite(d.z)).toBe(true);
      expect(Number.isFinite(d.y)).toBe(true);
      expect(Number.isFinite(d.yaw)).toBe(true);
    }
  });

  it('toutes les destinations sont dans les bornes du domaine', () => {
    const lim = WORLD.half;
    for (const d of dests) {
      expect(Math.abs(d.x)).toBeLessThan(lim);
      expect(Math.abs(d.z)).toBeLessThan(lim);
      expect(d.y).toBeGreaterThan(0);
      expect(d.y).toBeLessThan(5200);
    }
  });

  it('l altitude correspond au terrain pour les destinations posees au sol', () => {
    for (const d of dests) {
      if (d.kind === 'sommet' || d.kind === 'refuge' || d.kind === 'depart') {
        expect(Math.abs(d.y - hf.heightAt(d.x, d.z)), d.id).toBeLessThan(1);
      }
    }
  });

  it('contient le depart, les refuges et les gares aval / amont de chaque remontee', () => {
    expect(dests.some((d) => d.kind === 'depart')).toBe(true);
    expect(dests.filter((d) => d.kind === 'refuge').length).toBeGreaterThanOrEqual(2);
    for (const l of fakeLifts) {
      const aval = dests.find((d) => d.id === `gare-${l.id}-aval`);
      const amont = dests.find((d) => d.id === `gare-${l.id}-amont`);
      expect(aval, `${l.id} aval`).toBeDefined();
      expect(amont, `${l.id} amont`).toBeDefined();
      expect(aval!.x).toBeCloseTo(l.bottom.x, 3);
      expect(aval!.z).toBeCloseTo(l.bottom.z, 3);
      expect(amont!.x).toBeCloseTo(l.top.x, 3);
      expect(amont!.z).toBeCloseTo(l.top.z, 3);
      expect(aval!.hint.toLowerCase()).toContain('gare aval');
      expect(amont!.hint.toLowerCase()).toContain('gare amont');
    }
  });

  it('contient les decollages wingsuit et parapente et les aires d atterrissage', () => {
    for (const s of features.launchSites) {
      const d = dests.find((x) => x.id === `vol-${s.id}`);
      expect(d, s.id).toBeDefined();
      expect(d!.discipline).toBe(s.discipline);
      expect(d!.x).toBeCloseTo(s.x, 3);
      expect(d!.z).toBeCloseTo(s.z, 3);
    }
    for (const l of features.landingZones) {
      const d = dests.find((x) => x.id === `pose-${l.id}`);
      expect(d, l.id).toBeDefined();
    }
  });

  it('contient des sommets, dont au moins un au-dessus de 2 500 m', () => {
    const sommets = dests.filter((d) => d.kind === 'sommet');
    expect(sommets.length).toBeGreaterThanOrEqual(8);
    expect(sommets.some((d) => d.y > 2500)).toBe(true);
  });

  it('chaque destination d activite reprend le site et la discipline de l activite', () => {
    for (const a of activities) {
      const d = dests.find((x) => x.id === `act-${a.id}`);
      expect(d, a.id).toBeDefined();
      expect(d!.discipline).toBe(a.discipline);
      expect(d!.x).toBeCloseTo(a.site.x, 3);
      expect(d!.z).toBeCloseTo(a.site.z, 3);
      expect(d!.yaw).toBeCloseTo(a.site.yaw, 5);
    }
  });

  it('couvre les six disciplines', () => {
    for (const disc of DISCIPLINE_IDS) {
      expect(dests.some((d) => d.discipline === disc), `discipline ${disc}`).toBe(true);
    }
  });

  it('les groupes sont ordonnes (depart, sommets, refuges, remontees, vol, park, activites)', () => {
    const order = ['Départ', 'Sommets', 'Refuges', 'Remontées', 'Zones de vol', 'Snowpark & freeride', 'VTT, glace & montagne', 'Départs d’activités'];
    let last = -1;
    for (const d of dests) {
      const idx = order.indexOf(d.group);
      expect(idx, d.group).toBeGreaterThanOrEqual(0);
      expect(idx).toBeGreaterThanOrEqual(last);
      last = idx;
    }
  });
});
