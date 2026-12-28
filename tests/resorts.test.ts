import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildLifts } from '../src/world/Lifts';
import { buildTrails } from '../src/world/Trails';
import { buildResorts, buildTrailRefuges, resortBuildingDefs, resortDest, resortAt } from '../src/world/Resorts';
import { WORLD } from '../src/world/WorldConfig';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const lifts = buildLifts(hf, spawn);
const trails = buildTrails(hf, lifts, spawn);
const resorts = buildResorts(hf, lifts);
const refuges = buildTrailRefuges(hf, trails);

describe('stations, villages et refuges', () => {
  it('trois stations distinctes et eloignees les unes des autres', () => {
    expect(resorts.length).toBe(3);
    expect(resorts.map((r) => r.name)).toEqual(['Valmont 1650', 'Belvédère', 'Les Crêtes']);
    for (let i = 0; i < resorts.length; i++) {
      const a = resorts[i];
      expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
      expect(Math.abs(a.x)).toBeLessThan(WORLD.half);
      expect(Math.abs(a.z)).toBeLessThan(WORLD.half);
      for (let j = i + 1; j < resorts.length; j++) {
        const b = resorts[j];
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(150);
      }
    }
    const info = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
    for (const r of resorts) {
      hf.coreAt(r.x, r.z, info);
      expect(info.lake).toBe(false);
    }
  });

  it('chaque station a les batiments types demandes', () => {
    const required = ['gare', 'office', 'hotel', 'chalet', 'restaurant', 'location', 'ecole', 'caisses', 'parking', 'sapin'];
    for (const r of resorts) {
      const types = new Set(r.buildings.map((b) => b.type));
      for (const ty of required) expect(types.has(ty as never), `${r.name} sans ${ty}`).toBe(true);
      expect(r.buildings.some((b) => b.type === 'terrasse')).toBe(true);
      const names = r.buildings.map((b) => b.name);
      expect(new Set(names).size).toBe(names.length);
      const info = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
      for (const b of r.buildings) {
        expect(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z)).toBe(true);
        hf.coreAt(b.x, b.z, info);
        expect(info.lake).toBe(false);
        expect(Math.abs(b.y - info.h)).toBeLessThan(0.5);
        expect(b.top).toBeGreaterThan(b.y);
        expect(b.base).toBeLessThan(b.y);
        if (b.collide) expect(b.r).toBeGreaterThan(2);
      }
    }
    const defs = resortBuildingDefs(resorts);
    expect(defs.length).toBeGreaterThanOrEqual(3 * 10);
    expect(defs.some((d) => d.name.startsWith('Hôtel'))).toBe(true);
    // Toutes les stations ont au moins un hotel avec plusieurs etages (h >= 8).
    for (const r of resorts) expect(r.buildings.some((b) => b.type === 'hotel' && b.h >= 8)).toBe(true);
  });

  it('destinations de station et recherche par proximite', () => {
    for (const r of resorts) {
      const d = resortDest(r);
      expect(d.id).toBe(`station-${r.id}`);
      expect(d.kind).toBe('station');
      expect(d.group).toBe('Stations & villages');
      expect(d.discipline).toBe('ski');
      expect(resortAt(resorts, r.x + 5, r.z + 5)?.id).toBe(r.id);
      expect(resortDest(r).hint).toContain('bâtiments');
      // Le point d'arrivee est degage : hors de tout batiment solide.
      for (const b of r.buildings) {
        if (!b.collide) continue;
        expect(Math.hypot(d.x - b.x, d.z - b.z)).toBeGreaterThan(b.r + 2);
      }
      expect(Math.hypot(d.x - r.x, d.z - r.z)).toBeLessThan(r.radius);
    }
    expect(resortAt(resorts, 0, 0)).toBeNull();
  });

  it('halle d’embarquement degagee de la gare aval (arrivee carte)', () => {
    for (const r of resorts) {
      const hall = r.buildings.find((b) => b.type === 'gare');
      expect(hall, `${r.name} sans halle`).toBeTruthy();
      for (const l of lifts) {
        if (!r.liftIds.includes(l.id)) continue;
        // La destination « gare aval » arrive sur le pied de la remontee :
        // elle ne doit pas se trouver dans le volume de la halle.
        expect(Math.hypot(l.bottom.x - hall!.x, l.bottom.z - hall!.z)).toBeGreaterThan(hall!.r + 2);
      }
    }
  });

  it('refuges de bord de piste : plusieurs, nommes, pres des pistes', () => {
    expect(refuges.length).toBeGreaterThanOrEqual(4);
    expect(refuges.length).toBeLessThanOrEqual(9);
    const names = new Set<string>();
    for (const r of refuges) {
      expect(r.name.startsWith('Refuge — ')).toBe(true);
      expect(names.has(r.name)).toBe(false);
      names.add(r.name);
      expect(t).toBeTruthy();
      const tr = trails.get(r.trailId)!;
      expect(tr).not.toBeNull();
      // Le refuge est en bord de piste : a moins de 30 m de la trace.
      let best = Infinity;
      for (const p of tr.points) best = Math.min(best, Math.hypot(p.x - r.x, p.z - r.z));
      expect(best).toBeLessThan(30);
      expect(r.def.name).toBe(r.name);
      expect(r.def.r).toBeGreaterThan(3);
      expect(r.def.top).toBeGreaterThan(r.def.y);
      expect(r.def.base).toBeLessThan(r.def.y);
    }
    for (let i = 0; i < refuges.length; i++)
      for (let j = i + 1; j < refuges.length; j++) expect(Math.hypot(refuges[i].x - refuges[j].x, refuges[i].z - refuges[j].z)).toBeGreaterThan(120);
  });
});
