import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { Biome } from '../src/world/Biome';
import { buildWorldFeatures } from '../src/world/WorldFeatures';
import { RampField } from '../src/world/RampField';
import { FeatureTerrain } from '../src/world/FeatureTerrain';
import { buildActivities } from '../src/activities/Activities';
import { DisciplineManager } from '../src/disciplines/DisciplineManager';
import { DISCIPLINE_IDS, NEUTRAL_INPUT, type PlayerInput, type StepContext } from '../src/disciplines/types';
import { EQUIPMENT, DISCIPLINE_META } from '../src/equipment/Equipment';
import { PHYS } from '../src/physics/SkiPhysics';

const hf = new Heightfield();
const biome = new Biome(hf);
const spawn = hf.findSpawn();
const features = buildWorldFeatures(hf, spawn);
const ramps = new RampField(features.ramps);
const terrain = new FeatureTerrain(hf, ramps);
const activities = buildActivities(hf, features, spawn);

function makeCtx(): StepContext {
  return {
    terrain,
    snow: 'packed',
    probe: null,
    airAt: (x, y, z, out) => {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      return features.currentAt(x, y, z, out);
    },
    landingRadiusAt: (x, z) => features.landingAt(x, z)?.r ?? 0,
  };
}

const DT = PHYS.fixedDt;

function run(dm: DisciplineManager, input: Partial<PlayerInput>, seconds: number): void {
  const full: PlayerInput = { ...NEUTRAL_INPUT, ...input };
  const ctx = makeCtx();
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    ctx.snow = biome.snowAt(dm.view().pos.x, dm.view().pos.z);
    dm.step(full, DT, ctx);
  }
}

describe('Monde adapte (sites, modules, courants)', () => {
  it('contient tous les sites et modules attendus', () => {
    expect(features.launchSites.some((s) => s.discipline === 'wingsuit')).toBe(true);
    expect(features.launchSites.some((s) => s.discipline === 'paraglider')).toBe(true);
    expect(features.landingZones.length).toBeGreaterThanOrEqual(2);
    expect(features.landingZones.some((l) => l.summit)).toBe(true);
    expect(features.airCurrents.some((c) => c.strength > 0)).toBe(true);
    expect(features.airCurrents.some((c) => c.strength < 0)).toBe(true);
    const kinds = new Set(features.ramps.map((r) => r.kind));
    for (const k of ['kicker', 'rail', 'deck', 'halfpipe']) expect(kinds.has(k as never)).toBe(true);
    expect(features.tracks.some((t) => t.discipline === 'sled')).toBe(true);
    expect(features.tracks.some((t) => t.discipline === 'snowmobile')).toBe(true);
    for (const a of ['snowpark', 'halfpipe', 'rails', 'freeride', 'sled-track', 'snowmobile-circuit']) {
      expect(features.areas.some((z) => z.kind === (a as never))).toBe(true);
    }
  });

  it('la zone de pose du sommet est escarpee tout autour (accessible seulement en vol)', () => {
    const z = features.landingZones.find((l) => l.summit)!;
    expect(z).toBeDefined();
    let steep = 0;
    for (let k = 0; k < 8; k++) {
      const b = (k / 8) * Math.PI * 2;
      const n = hf.normalAt(z.x + Math.cos(b) * 70, z.z + Math.sin(b) * 70);
      if (n.y < 0.75) steep++;
    }
    expect(steep).toBeGreaterThanOrEqual(6);
    expect(z.y).toBeGreaterThan(2900);
  });

  it('les modules sont physiques : tremplin, passerelle, halfpipe modifient le terrain', () => {
    const k = features.ramps.find((r) => r.kind === 'kicker')!;
    const fx = Math.sin(k.rot);
    const fz = Math.cos(k.rot);
    const endX = k.x + fx * (k.length / 2 - 0.2);
    const endZ = k.z + fz * (k.length / 2 - 0.2);
    expect(ramps.extraAt(endX, endZ)).toBeGreaterThan(k.height * 0.85);
    expect(terrain.heightAt(endX, endZ)).toBeGreaterThan(hf.heightAt(endX, endZ) + k.height * 0.8);

    const d = features.ramps.find((r) => r.kind === 'deck')!;
    expect(ramps.deckAt(d.x, d.z)).toBeCloseTo(d.height, 5);
    expect(terrain.heightAt(d.x, d.z)).toBeCloseTo(d.height, 5);

    const hp = features.ramps.find((r) => r.kind === 'halfpipe')!;
    const cx = Math.cos(hp.rot);
    const cz = -Math.sin(hp.rot);
    const lat = hp.width / 2 - 0.3;
    expect(ramps.extraAt(hp.x + cx * lat, hp.z + cz * lat)).toBeGreaterThan(hp.height * 0.6);
    expect(ramps.extraAt(hp.x, hp.z)).toBe(0);
  });

  it('les courants aeriens sont localises et de signe correct', () => {
    const up = features.airCurrents.find((c) => c.strength > 0)!;
    const out = { x: 0, y: 0, z: 0 };
    expect(features.currentAt(up.x, up.y0 + 50, up.z, out)).toBe(true);
    expect(out.y).toBeCloseTo(up.strength, 3);
    out.x = 0;
    out.y = 0;
    out.z = 0;
    expect(features.currentAt(up.x + up.r + 50, up.y0 + 50, up.z, out)).toBe(false);
    expect(out.y).toBe(0);
  });
});

describe('Changement de discipline (regles de compatibilite)', () => {
  it('ski -> snowboard possible a l arret, avec transition animee', () => {
    const dm = new DisciplineManager(terrain, null, features);
    dm.place('ski', spawn.x, spawn.z, spawn.yaw);
    const chk = dm.canSwitch('snowboard');
    expect(chk.ok).toBe(true);
    expect(dm.beginSwitch('snowboard', null)).toBe(true);
    const ctx = makeCtx();
    dm.step(NEUTRAL_INPUT, DT, ctx);
    expect(dm.current).toBe('ski'); // l'ancienne discipline reste pendant la premiere moitie
    expect(dm.transition).not.toBeNull();
    run(dm, {}, 1.1);
    expect(dm.current).toBe('snowboard');
    expect(dm.transition).toBeNull();
    expect(dm.view().mode).toBe('ground');
  });

  it('refuse le wingsuit et le parapente au milieu d une piste', () => {
    const dm = new DisciplineManager(terrain, null, features);
    // Milieu de piste : 500 m en aval du depart, loin des decollages balises.
    const px = spawn.x + Math.sin(spawn.yaw) * 500;
    const pz = spawn.z + Math.cos(spawn.yaw) * 500;
    dm.place('ski', px, pz, spawn.yaw);
    const ws = dm.canSwitch('wingsuit');
    expect(ws.ok).toBe(false);
    expect(ws.reason).toMatch(/wingsuit/i);
    const par = dm.canSwitch('paraglider');
    expect(par.ok).toBe(false);
    expect(par.reason).toMatch(/parapente/i);
  });

  it('refuse les changements en l air et a trop grande vitesse', () => {
    const dm = new DisciplineManager(terrain, null, features);
    dm.place('ski', spawn.x, spawn.z, spawn.yaw);
    // En saut (air) : tout changement refuse.
    const ctx = makeCtx();
    dm.step({ ...NEUTRAL_INPUT, jump: true }, DT, ctx);
    expect(dm.view().mode).toBe('air');
    expect(dm.canSwitch('snowboard').reason).toMatch(/l’air/);

    // Au sol mais trop vite.
    const dm2 = new DisciplineManager(terrain, null, features);
    dm2.place('ski', spawn.x, spawn.z, spawn.yaw, 9);
    const chk = dm2.canSwitch('snowboard');
    expect(chk.ok).toBe(false);
    expect(chk.reason).toMatch(/rapide/i);
  });

  it('wingsuit possible sur la passerelle : course puis vol, snowboard refuse en vol', () => {
    const ws = features.launchSites.find((s) => s.discipline === 'wingsuit')!;
    const dm = new DisciplineManager(terrain, null, features);
    dm.place('ski', ws.x, ws.z, ws.yaw);
    const chk = dm.canSwitch('wingsuit');
    expect(chk.ok).toBe(true);
    expect(chk.launch?.id).toBe(ws.id);
    dm.beginSwitch('wingsuit', chk.launch!);
    run(dm, {}, 1.1);
    expect(dm.current).toBe('wingsuit');
    expect(dm.view().mode).toBe('ground');
    // Course vers le vide.
    run(dm, { forward: true }, 4);
    const v = dm.view();
    expect(v.mode).toBe('flying');
    expect(v.deploy).toBeGreaterThan(0.5);
    const back = dm.canSwitch('snowboard');
    expect(back.ok).toBe(false);
    expect(back.reason).toMatch(/vol/i);
  });

  it('un wingsuit ne peut pas etre pris en plein vol, le parapente oui si assez haut', () => {
    const ws = features.launchSites.find((s) => s.discipline === 'wingsuit')!;
    const dm = new DisciplineManager(terrain, null, features);
    dm.place('wingsuit', ws.x, ws.z, ws.yaw);
    // Quelques pas de course puis vol.
    run(dm, { forward: true }, 4);
    expect(dm.view().mode).toBe('flying');
    const res = dm.canSwitch('paraglider');
    // Selon la hauteur atteinte, l'ouverture en vol est acceptee ou refusee avec une raison.
    if (res.ok) {
      dm.beginSwitch('paraglider', null);
      run(dm, {}, 1.1);
      expect(dm.current).toBe('paraglider');
      expect(dm.view().mode).toBe('flying');
    } else {
      expect(res.reason).toMatch(/voile|vol/i);
    }
    expect(dm.canSwitch('sled').reason).toMatch(/vol/i);
  });

  it('parapente : gonflage puis decollage sur la pente du depart', () => {
    const pg = features.launchSites.find((s) => s.discipline === 'paraglider')!;
    const dm = new DisciplineManager(terrain, null, features);
    dm.place('ski', pg.x, pg.z, pg.yaw);
    const chk = dm.canSwitch('paraglider');
    expect(chk.ok).toBe(true);
    dm.beginSwitch('paraglider', chk.launch!);
    run(dm, {}, 1.1);
    expect(dm.current).toBe('paraglider');
    run(dm, { forward: true }, 5);
    expect(dm.view().mode).toBe('flying');
    expect(dm.view().deploy).toBeGreaterThan(0.8);
  });

  it('luge et snowmobile se prennent au sol, le snowmobile roule sur le plat', () => {
    const dm = new DisciplineManager(terrain, null, features);
    dm.place('ski', spawn.x, spawn.z, spawn.yaw);
    expect(dm.canSwitch('sled').ok).toBe(true);
    dm.beginSwitch('sled', null);
    run(dm, {}, 1.1);
    expect(dm.current).toBe('sled');
    dm.beginSwitch('snowmobile', null);
    run(dm, {}, 1.1);
    expect(dm.current).toBe('snowmobile');
    const y0 = dm.view().pos.y;
    run(dm, { forward: true }, 2);
    const v = dm.view();
    expect(v.speed).toBeGreaterThan(2);
    expect(Math.hypot(v.pos.x - spawn.x, v.pos.z - spawn.z)).toBeGreaterThan(5);
    void y0;
  });
});

describe('Activites et equipement', () => {
  it('propose des activites jouables pour chaque discipline', () => {
    expect(activities.length).toBeGreaterThanOrEqual(16);
    expect(new Set(activities.map((a) => a.id)).size).toBe(activities.length);
    for (const d of DISCIPLINE_IDS) {
      const list = activities.filter((a) => a.discipline === d);
      expect(list.length, `activites pour ${d}`).toBeGreaterThanOrEqual(1);
    }
    for (const a of activities) {
      expect(a.credits).toBeGreaterThan(0);
      expect(a.timeLimit).toBeGreaterThan(0);
      expect(Math.abs(a.site.x)).toBeLessThan(23500);
      expect(Math.abs(a.site.z)).toBeLessThan(23500);
      if (a.kind === 'gates') {
        expect(a.gates.length).toBeGreaterThanOrEqual(3);
        for (const g of a.gates) {
          expect(Math.abs(g.x)).toBeLessThan(24000);
          expect(Math.abs(g.z)).toBeLessThan(24000);
          expect(g.r).toBeGreaterThan(3);
        }
      }
      if (a.kind === 'landing') expect(a.targetZone).toBeDefined();
    }
    // Les activites aeriennes ont des anneaux aeriens.
    for (const id of ['ws-course', 'ws-anneaux', 'ws-falaises', 'pg-course']) {
      const a = activities.find((x) => x.id === id)!;
      expect(a.gates.length).toBeGreaterThan(0);
      expect(a.gates.every((g) => g.air)).toBe(true);
    }
  });

  it('chaque activite recompense et debloque reellement un equipement existant', () => {
    for (const a of activities) {
      if (a.unlockItem) expect(EQUIPMENT.some((i) => i.id === a.unlockItem)).toBe(true);
    }
    expect(features.landingZones.find((l) => l.summit)?.unlockItem).toBeTruthy();
    expect(EQUIPMENT.some((i) => i.id === features.landingZones.find((l) => l.summit)!.unlockItem)).toBe(true);
  });

  it('inventaire : 3 equipements par discipline, stats valides, 3 raretes', () => {
    for (const d of DISCIPLINE_IDS) {
      const items = EQUIPMENT.filter((i) => i.discipline === d);
      expect(items.length).toBe(3);
      expect(items.filter((i) => i.unlock.kind === 'default').length).toBe(1);
      expect(new Set(items.map((i) => i.rarity)).size).toBe(3);
      expect(DISCIPLINE_META[d].statLabels.length).toBe(3);
      for (const it of items) {
        for (const s of it.stats) {
          expect(s).toBeGreaterThanOrEqual(0);
          expect(s).toBeLessThanOrEqual(1);
        }
      }
    }
    // Les equipements legendaires ont de meilleures stats que les communs.
    for (const d of DISCIPLINE_IDS) {
      const items = EQUIPMENT.filter((i) => i.discipline === d);
      const common = items.find((i) => i.rarity === 'common')!;
      const leg = items.find((i) => i.rarity === 'legendary')!;
      const sum = (a: [number, number, number]) => a[0] + a[1] + a[2];
      expect(sum(leg.stats)).toBeGreaterThan(sum(common.stats));
    }
  });
});
