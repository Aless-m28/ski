import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildLifts } from '../src/world/Lifts';
import { buildTrails, DIFFICULTY_META, DIFFICULTY_ORDER, MAX_TRAIL_TAN, trailDest, TRAIL_TYPES } from '../src/world/Trails';
import { WORLD } from '../src/world/WorldConfig';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const lifts = buildLifts(hf, spawn);
const t0 = performance.now();
const net = buildTrails(hf, lifts, spawn);
const ms = performance.now() - t0;

describe('reseau de pistes', () => {
  it('contient au moins 250 pistes et se construit vite', () => {
    expect(net.trails.length).toBeGreaterThanOrEqual(250);
    expect(ms).toBeLessThan(4000);
  });

  it('numeros et noms uniques, metadonnees completes', () => {
    const nums = new Set<number>();
    const names = new Set<string>();
    for (const t of net.trails) {
      expect(nums.has(t.number)).toBe(false);
      expect(names.has(t.name)).toBe(false);
      nums.add(t.number);
      names.add(t.name);
      expect(t.name.length).toBeGreaterThan(3);
      expect(DIFFICULTY_ORDER).toContain(t.difficulty);
      expect(TRAIL_TYPES).toContain(t.type);
      expect(t.length).toBeGreaterThan(100);
      expect(t.drop).toBeGreaterThan(14);
      expect(t.maxSlope).toBeGreaterThan(0);
      expect(t.maxSlope + 0.01).toBeGreaterThanOrEqual(t.avgSlope);
      expect(t.avgSlope).toBeLessThan(31);
      expect(t.level).toBe(DIFFICULTY_META[t.difficulty].level);
      expect(t.width).toBeGreaterThan(0);
      expect(t.points.length).toBeGreaterThanOrEqual(6);
      expect(t.points.length).toBe(t.remainDrop.length);
      expect(t.massif.length).toBeGreaterThan(2);
      expect(t.startName.length).toBeGreaterThan(2);
      expect(t.endName.length).toBeGreaterThan(2);
    }
  });

  it('aucune piste ne traverse un lac, une falaise ou ne sort du domaine', () => {
    const info = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
    const limit = WORLD.half - 400;
    for (const t of net.trails) {
      for (let i = 0; i < t.points.length; i++) {
        const p = t.points[i];
        expect(Math.abs(p.x)).toBeLessThanOrEqual(limit);
        expect(Math.abs(p.z)).toBeLessThanOrEqual(limit);
        hf.coreAt(p.x, p.z, info);
        expect(info.lake).toBe(false);
        expect(Math.abs(p.y - info.h)).toBeLessThan(0.5);
        const tan = Math.tan(hf.slopeAngle(p.x, p.z));
        expect(tan).toBeLessThan(MAX_TRAIL_TAN + 0.08);
        if (i > 0) {
          const a = t.points[i - 1];
          const ds = Math.hypot(p.x - a.x, p.z - a.z);
          const segTan = Math.abs(p.y - a.y) / Math.max(1e-3, ds);
          expect(segTan).toBeLessThanOrEqual(MAX_TRAIL_TAN + 0.01);
        }
      }
    }
  });

  it('coherence des difficultes et des types', () => {
    const count: Record<string, number> = {};
    for (const t of net.trails) {
      count[t.difficulty] = (count[t.difficulty] ?? 0) + 1;
      if (t.difficulty === 'yellow') {
        expect(t.type).toBe('itinerary');
        expect(t.avgSlope).toBeGreaterThanOrEqual(10);
      } else {
        expect(t.type).not.toBe('itinerary');
      }
      if (t.difficulty === 'green') {
        expect(t.avgSlope).toBeLessThan(9.51);
        expect(t.maxSlope).toBeLessThan(22);
      }
      if (t.difficulty === 'blue') {
        expect(t.avgSlope >= 8).toBe(true);
        expect(t.avgSlope).toBeLessThan(15.5);
        expect(t.maxSlope).toBeLessThan(25);
        expect(t.avgSlope >= 9.5 || t.maxSlope >= 22).toBe(true);
      }
      if (t.difficulty === 'red') {
        expect(t.avgSlope >= 15.5 || t.maxSlope >= 25).toBe(true);
        expect(t.avgSlope).toBeLessThan(26);
        expect(t.maxSlope).toBeLessThan(33);
      }
      if (t.difficulty === 'black') expect(t.maxSlope >= 33 || t.avgSlope >= 26).toBe(true);
      expect(t.avgSlope).toBeLessThan(31);
    }
    // Chaque couleur et chaque type sont representes, avec une majorite de pistes damées.
    for (const d of DIFFICULTY_ORDER) expect(count[d] ?? 0).toBeGreaterThan(0);
    for (const ty of TRAIL_TYPES) expect(net.trails.some((t) => t.type === ty)).toBe(true);
    expect((count.green ?? 0) + (count.blue ?? 0) + (count.red ?? 0)).toBeGreaterThan(net.trails.length * 0.6);
  });

  it('reseau coherent : departs depuis les remontees, connexions, retours vers les gares aval', () => {
    const fromLift = net.trails.filter((t) => lifts.some((l) => Math.hypot(l.top.x - t.points[0].x, l.top.z - t.points[0].z) < 30));
    expect(fromLift.length).toBeGreaterThanOrEqual(20);
    // Chaque grande remontee a une piste qui part de sa gare amont (a moins de 160 m du sommet :
    // le depart peut etre decale de quelques metres si la gare est sur une arete).
    let served = 0;
    for (const l of lifts) {
      const ok = net.trails.some((t) => Math.hypot(l.top.x - t.points[0].x, l.top.z - t.points[0].z) < 160);
      if (ok) served++;
    }
    expect(served).toBeGreaterThanOrEqual(4);
    for (const id of ['tc-belvedere', 'tcb-pre-valmont', 'ts-cretes', 'ts-belvedere']) {
      const l = lifts.find((x) => x.id === id)!;
      expect(net.trails.some((t) => Math.hypot(l.top.x - t.points[0].x, l.top.z - t.points[0].z) < 160)).toBe(true);
    }
    // Connexions entre pistes : beaucoup de pistes se terminent sur une autre piste.
    const junctions = net.trails.filter((t) => t.junction !== null);
    expect(junctions.length).toBeGreaterThan(30);
    for (const t of junctions) {
      const j = t.junction!;
      expect(net.get(j.to)).not.toBeNull();
      expect(net.get(j.to)!.id).not.toBe(t.id);
    }
    // Retour station : plusieurs pistes rejoignent une gare aval.
    const bottoms = lifts.map((l) => l.bottom);
    const toStation = net.trails.filter((t) => bottoms.some((b) => Math.hypot(b.x - t.points[t.points.length - 1].x, b.z - t.points[t.points.length - 1].z) < 70));
    expect(toStation.length).toBeGreaterThanOrEqual(10);
  });

  it('trailAt retrouve la piste sous les points et donne le denivele restant', () => {
    for (let k = 0; k < 40; k++) {
      const t = net.trails[(k * 37) % net.trails.length];
      const p = t.points[Math.floor(t.points.length / 2)];
      const hit = net.trailAt(p.x, p.z);
      expect(hit).not.toBeNull();
      expect(hit!.trail.id).toBe(t.id);
      expect(hit!.dist).toBeLessThan(1);
      expect(net.remainDrop(hit!)).toBeGreaterThanOrEqual(0);
      expect(net.remainDrop(hit!)).toBeLessThanOrEqual(t.drop + 1);
    }
    expect(net.trailAt(0, 0, 0.5)).toBeNull();
  });

  it('destination de teleportation vers une piste valide', () => {
    for (let k = 0; k < 60; k++) {
      const t = net.trails[(k * 53) % net.trails.length];
      const dest = trailDest(t);
      expect(dest.id).toBe(`piste-${t.id}`);
      expect(dest.kind).toBe('piste');
      expect(dest.group).toContain(t.massif);
      expect(Number.isFinite(dest.x) && Number.isFinite(dest.z) && Number.isFinite(dest.yaw)).toBe(true);
      expect(Math.abs(dest.x)).toBeLessThan(WORLD.half);
      expect(Math.abs(dest.z)).toBeLessThan(WORLD.half);
      expect(dest.discipline).toBe('ski');
      expect(dest.hint).toContain(DIFFICULTY_META[t.difficulty].label);
      // En arrivant sur la destination, on est bien sur la piste.
      const hit = net.trailAt(dest.x, dest.z, 8);
      expect(hit).not.toBeNull();
    }
    expect(net.byMassif(net.trails[0].massifId).length).toBeGreaterThan(0);
  });
});
