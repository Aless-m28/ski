import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { Biome, type SurfaceInfo } from '../src/world/Biome';
import { WorldProps, PROP_CELL, type BuildingDef } from '../src/world/WorldProps';
import { MASSIFS, WORLD } from '../src/world/WorldConfig';
import { getRockGeometries, getTreeGeometries, ROCK_SHAPES, TREE_SPECIES } from '../src/render/Vegetation';

const hf = new Heightfield();
const biome = new Biome(hf);

describe('Champ de hauteur alpin', () => {
  it('est deterministe (meme graine, memes hauteurs)', () => {
    const other = new Heightfield();
    for (const [x, z] of [
      [0, 0],
      [-1234, 5678],
      [9000, -9000],
      [23456, 23456],
      [-500, 3100],
    ]) {
      expect(other.heightAt(x, z)).toBe(hf.heightAt(x, z));
    }
  });

  it('le domaine fait plusieurs dizaines de km et reste borne', () => {
    expect(WORLD.size).toBeGreaterThanOrEqual(40000);
    let min = Infinity;
    let max = -Infinity;
    let lakes = 0;
    let total = 0;
    for (let z = -WORLD.half + 200; z <= WORLD.half - 200; z += 800) {
      for (let x = -WORLD.half + 200; x <= WORLD.half - 200; x += 800) {
        const s = hf.coreAt(x, z, { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 });
        min = Math.min(min, s.h);
        max = Math.max(max, s.h);
        if (s.lake) lakes++;
        total++;
      }
    }
    expect(min).toBeGreaterThan(380);
    expect(max).toBeGreaterThan(4000);
    expect(max).toBeLessThan(5400);
    expect(lakes).toBeGreaterThan(10);
    expect(lakes / total).toBeLessThan(0.35);
  });

  it('plusieurs massifs independants depassent 4000 m', () => {
    expect(MASSIFS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(MASSIFS.map((m) => m.name)).size).toBe(MASSIFS.length);
    expect(new Set(MASSIFS.map((m) => m.style)).size).toBeGreaterThanOrEqual(4);
    const summits = MASSIFS.map((m) => {
      let top = -Infinity;
      for (let dz = -500; dz <= 500; dz += 100) {
        for (let dx = -500; dx <= 500; dx += 100) {
          top = Math.max(top, hf.heightAt(m.x + dx, m.z + dz));
        }
      }
      return { name: m.name, top };
    });
    const above4000 = summits.filter((s) => s.top > 4000);
    expect(above4000.length).toBeGreaterThanOrEqual(4);
    // le plus haut depasse 4500 m
    expect(Math.max(...summits.map((s) => s.top))).toBeGreaterThan(4500);
    // les massifs ont des reliefs distincts (pas de collines identiques)
    const heights = summits.map((s) => Math.round(s.top / 100));
    expect(new Set(heights).size).toBeGreaterThanOrEqual(5);
  });

  it('le point de depart est jouable : pente skiable et descente alignee', () => {
    const sp = hf.findSpawn();
    expect(sp.altitude).toBeGreaterThan(1850);
    expect(sp.altitude).toBeLessThan(3100);
    const n = hf.normalAt(sp.x, sp.z);
    const slope = (Math.acos(n.y) * 180) / Math.PI;
    expect(slope).toBeGreaterThan(11);
    expect(slope).toBeLessThan(28);
    // la direction de visee pointe vers la descente
    const dh = Math.hypot(n.x, n.z);
    const align = (n.x * Math.sin(sp.yaw) + n.z * Math.cos(sp.yaw)) / dh;
    expect(align).toBeGreaterThan(0.95);
    expect(sp.massif).toBe(MASSIFS[0].name);
  });

  it('trouve des emplacements plats pour les refuges', () => {
    const sites = hf.findBuildingSites(4);
    expect(sites.length).toBeGreaterThanOrEqual(3);
    for (const s of sites) {
      const n = hf.normalAt(s.x, s.z);
      expect(n.y).toBeGreaterThan(0.98);
      const info = hf.coreAt(s.x, s.z, { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 });
      expect(info.lake).toBe(false);
      expect(s.y).toBeGreaterThan(WORLD.waterLevel + 300);
    }
  });
});

describe('Biomes et neige', () => {
  it('les lacs geles sont en glace, les sommets du Geant Blanc aussi', () => {
    let lake: SurfaceInfo | null = null;
    for (let z = -WORLD.half + 500; z < WORLD.half && !lake; z += 500) {
      for (let x = -WORLD.half + 500; x < WORLD.half; x += 500) {
        const c = hf.coreAt(x, z, { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 });
        if (c.lake) {
          const info = biome.sample(x, z);
          if (info.lake) {
            lake = { ...info };
            expect(info.snow).toBe('ice');
            break;
          }
        }
      }
    }
    expect(lake).not.toBeNull();

    const geant = MASSIFS.find((m) => m.style === 'glacier')!;
    let glacierSample: SurfaceInfo | null = null;
    for (let ring = 0; ring < 2500 && !glacierSample; ring += 250) {
      for (let a = 0; a < 12 && !glacierSample; a++) {
        const x = geant.x + Math.cos((a / 12) * Math.PI * 2) * ring;
        const z = geant.z + Math.sin((a / 12) * Math.PI * 2) * ring;
        const info = biome.sample(x, z);
        if (info.glacier > 0.5 && info.h > 3200 && info.ny > 0.9) glacierSample = { ...info };
      }
    }
    expect(glacierSample).not.toBeNull();
    expect(glacierSample!.snow).toBe('ice');
  });

  it('la neige depend du lieu (plusieurs qualites presentes autour du depart)', () => {
    const sp = hf.findSpawn();
    const seen = new Set<string>();
    for (let dz = -900; dz <= 900; dz += 150) {
      for (let dx = -900; dx <= 900; dx += 150) {
        seen.add(biome.snowAt(sp.x + dx, sp.z + dz));
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  it('la foret pousse sous la limite des arbres, pas sur les sommets ni sur la glace', () => {
    const sp = hf.findSpawn();
    let forested = 0;
    let samples = 0;
    for (let dz = -1500; dz <= 1500; dz += 100) {
      for (let dx = -1500; dx <= 1500; dx += 100) {
        const info = biome.sample(sp.x + dx, sp.z + dz);
        expect(info.forest).toBeGreaterThanOrEqual(0);
        expect(info.forest).toBeLessThanOrEqual(1);
        if (info.forest > 0) {
          expect(info.lake).toBe(false);
          expect(info.ny).toBeGreaterThan(0.72);
        }
        samples++;
        if (info.forest > 0.2) forested++;
      }
    }
    expect(samples).toBeGreaterThan(100);
    expect(forested).toBeGreaterThan(0);

    // sommet : pas d'arbres
    const top = MASSIFS[1];
    const high = biome.sample(top.x, top.z);
    expect(high.h).toBeGreaterThan(3800);
    expect(high.forest).toBe(0);
  });

  it('la couleur de surface reste dans [0, 1]', () => {
    const out = { r: 0, g: 0, b: 0 };
    const sp = hf.findSpawn();
    for (let dz = -1200; dz <= 1200; dz += 200) {
      for (let dx = -1200; dx <= 1200; dx += 200) {
        const info = biome.sample(sp.x + dx, sp.z + dz);
        biome.surfaceColor(sp.x + dx, sp.z + dz, info, out);
        expect(out.r).toBeGreaterThanOrEqual(0);
        expect(out.r).toBeLessThanOrEqual(1);
        expect(out.g).toBeGreaterThanOrEqual(0);
        expect(out.g).toBeLessThanOrEqual(1);
        expect(out.b).toBeGreaterThanOrEqual(0);
        expect(out.b).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('Props et collisions', () => {
  const props = new WorldProps(hf, biome);

  it('trouve un refuge et bloque le skieur dedans', () => {
    const sites = hf.findBuildingSites(4);
    const defs: BuildingDef[] = sites.map((s) => ({
      name: s.name,
      x: s.x,
      y: s.y,
      z: s.z,
      rot: s.rot,
      w: 7,
      d: 9,
      h: 5,
      r: 6,
      base: s.y - 3,
      top: s.y + 6,
    }));
    props.setBuildings(defs);
    const b = defs[0];
    const hit = props.probe(b.x + 1, b.z + 1, b.y + 1.7, 0.4);
    expect(hit).not.toBeNull();
    expect(hit!.kind).toBe('building');
    expect(hit!.label).toBe(b.name);
    expect(props.probe(b.x + 40, b.z + 40, b.y + 1.7, 0.4)).toBeNull();
    expect(props.nearestBuilding(b.x + 20, b.z, 40)?.name).toBe(b.name);
    expect(props.nearestBuilding(b.x + 500, b.z, 40)).toBeNull();
  });

  it('genere des sapins deterministes et coherents entre rendu et collision', () => {
    const sp = hf.findSpawn();
    let found = 0;
    let checked = 0;
    for (let cx = Math.floor((sp.x - 1500) / PROP_CELL); cx <= Math.floor((sp.x + 1500) / PROP_CELL); cx++) {
      for (let cz = Math.floor((sp.z - 1500) / PROP_CELL); cz <= Math.floor((sp.z + 1500) / PROP_CELL); cz++) {
        const trees = props.treesInCell(cx, cz);
        if (trees.length === 0) continue;
        found += trees.length;
        for (const t of trees) {
          checked++;
          const hit = props.probe(t.x, t.z, t.y + 0.7, 0.4);
          expect(hit).not.toBeNull();
          expect(hit!.kind).toBe('tree');
          // le tronc est bien pose sur le terrain
          expect(Math.abs(t.y - hf.heightAt(t.x, t.z))).toBeLessThan(0.01);
        }
        if (checked > 60) break;
      }
      if (checked > 60) break;
    }
    expect(found).toBeGreaterThan(10);
    // cache : meme appel, meme tableau
    const c0 = props.treesInCell(Math.floor(sp.x / PROP_CELL), Math.floor(sp.z / PROP_CELL));
    const c1 = props.treesInCell(Math.floor(sp.x / PROP_CELL), Math.floor(sp.z / PROP_CELL));
    expect(c0).toBe(c1);
  });

  it('aucun sapin sur un lac gele', () => {
    let lakeCell: [number, number] | null = null;
    for (let z = -WORLD.half + 500; z < WORLD.half && !lakeCell; z += 400) {
      for (let x = -WORLD.half + 500; x < WORLD.half; x += 400) {
        const c = hf.coreAt(x, z, { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 });
        if (c.lake) {
          lakeCell = [Math.floor(x / PROP_CELL), Math.floor(z / PROP_CELL)];
          break;
        }
      }
    }
    expect(lakeCell).not.toBeNull();
    const trees = props.treesInCell(lakeCell![0], lakeCell![1]);
    for (const t of trees) {
      expect(hf.coreAt(t.x, t.z, { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 }).lake).toBe(false);
    }
  });
});

describe('Vegetation et rochers (lot 3)', () => {
  const props = new WorldProps(hf, biome);

  it('plusieurs essences d arbres coexistent autour du depart', () => {
    const sp = hf.findSpawn();
    const species = new Set<number>();
    const variants = new Set<number>();
    let total = 0;
    for (let cx = Math.floor((sp.x - 2500) / PROP_CELL); cx <= Math.floor((sp.x + 2500) / PROP_CELL); cx++) {
      for (let cz = Math.floor((sp.z - 2500) / PROP_CELL); cz <= Math.floor((sp.z + 2500) / PROP_CELL); cz++) {
        for (const t of props.treesInCell(cx, cz)) {
          species.add(t.species);
          variants.add(t.variant);
          total++;
          expect(t.species).toBeGreaterThanOrEqual(0);
          expect(t.species).toBeLessThan(TREE_SPECIES.length);
        }
      }
    }
    expect(total).toBeGreaterThan(60);
    // au moins 3 essences differentes (epicea/sapin, meleze, pin ou arbre nu)
    expect(species.size).toBeGreaterThanOrEqual(3);
    expect(variants.size).toBeGreaterThanOrEqual(3);
  });

  it('des arbres sans feuilles existent pres des refuges', () => {
    const sites = hf.findBuildingSites(4);
    const defs: BuildingDef[] = sites.map((s) => ({
      name: s.name,
      x: s.x,
      y: s.y,
      z: s.z,
      rot: s.rot,
      w: 7,
      d: 9,
      h: 5,
      r: 6,
      base: s.y - 3,
      top: s.y + 6,
    }));
    props.setBuildings(defs);
    let bare = 0;
    for (const b of defs) {
      for (let cx = Math.floor((b.x - 110) / PROP_CELL); cx <= Math.floor((b.x + 110) / PROP_CELL); cx++) {
        for (let cz = Math.floor((b.z - 110) / PROP_CELL); cz <= Math.floor((b.z + 110) / PROP_CELL); cz++) {
          for (const t of props.treesInCell(cx, cz)) {
            if (Math.hypot(t.x - b.x, t.z - b.z) < 120 && t.species === 4) bare++;
          }
        }
      }
    }
    expect(bare).toBeGreaterThan(0);
  });

  it('rochers : plusieurs formes sculptees et donnees deterministes', () => {
    const sp = hf.findSpawn();
    const shapes = new Set<number>();
    let rocks = 0;
    for (let cx = Math.floor((sp.x - 2500) / PROP_CELL); cx <= Math.floor((sp.x + 2500) / PROP_CELL); cx++) {
      for (let cz = Math.floor((sp.z - 2500) / PROP_CELL); cz <= Math.floor((sp.z + 2500) / PROP_CELL); cz++) {
        for (const r of props.rocksInCell(cx, cz)) {
          shapes.add(r.shape);
          rocks++;
          expect(r.shape).toBeGreaterThanOrEqual(0);
          expect(r.shape).toBeLessThan(ROCK_SHAPES);
        }
      }
    }
    expect(rocks).toBeGreaterThan(5);
    expect(shapes.size).toBeGreaterThanOrEqual(2);
    const a = props.rocksInCell(0, 0);
    const b = props.rocksInCell(0, 0);
    expect(a).toBe(b);
  });

  it('geometries : 5 essences avec LOD proche plus detaille que le loin, 4 rochers', () => {
    const trees = getTreeGeometries();
    expect(trees.length).toBe(TREE_SPECIES.length);
    for (const lod of trees) {
      for (const g of [lod.near, lod.far]) {
        const pos = g.attributes.position;
        const col = g.attributes.color;
        expect(pos).toBeTruthy();
        expect(col).toBeTruthy();
        expect(pos.count).toBeGreaterThan(0);
        g.computeBoundingBox();
        const bb = g.boundingBox!;
        // arbre pose sur le sol, hauteur plausible (5 a 18 m)
        expect(bb.max.y - bb.min.y).toBeGreaterThan(5);
        expect(bb.max.y - bb.min.y).toBeLessThan(18);
        expect(bb.min.y).toBeGreaterThan(-1);
      }
      const nearTris = lod.near.attributes.position.count / 3;
      const farTris = lod.far.attributes.position.count / 3;
      expect(nearTris).toBeGreaterThanOrEqual(farTris);
      expect(nearTris).toBeGreaterThan(150);
      expect(farTris).toBeLessThan(nearTris + 1);
    }
    const rocks = getRockGeometries();
    expect(rocks.length).toBe(ROCK_SHAPES);
    for (const lod of rocks) {
      lod.near.computeVertexNormals();
      expect(lod.near.attributes.color).toBeTruthy();
      expect(lod.near.attributes.position.count / 3).toBeGreaterThanOrEqual(lod.far.attributes.position.count / 3);
    }
    // cache : memes objets
    expect(getTreeGeometries()).toBe(trees);
  });
});
