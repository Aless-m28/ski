import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { WorldProps } from '../src/world/WorldProps';
import { Biome } from '../src/world/Biome';
import { buildWorldFeatures } from '../src/world/WorldFeatures';
import { buildActivities } from '../src/activities/Activities';
import {
  WeatherSim,
  WEATHER,
  dayFactor,
  formatHour,
  mixHex,
  skyLook,
  snowForWeather,
  sunDirection,
} from '../src/core/Weather';
import { PerfMeter } from '../src/core/PerfMeter';
import { MAP_BASE_PX, MAP_GRID, MAP_SIZE } from '../src/ui/MapBase';
import { QUALITY_PRESETS, Settings } from '../src/core/Settings';

const hf = new Heightfield();
const biome = new Biome(hf);
const spawn = hf.findSpawn();

describe('Lot 7 — cycle jour/nuit et meteo', () => {
  it('le soleil suit l heure : haut a midi, sous l horizon la nuit', () => {
    const noon = sunDirection(12);
    const midnight = sunDirection(0);
    const morning = sunDirection(8);
    expect(noon.y).toBeGreaterThan(0.8);
    expect(midnight.y).toBeLessThan(-0.8);
    expect(morning.y).toBeGreaterThan(0.1);
    expect(dayFactor(12)).toBeGreaterThan(0.99);
    expect(dayFactor(0)).toBe(0);
    expect(dayFactor(6)).toBeGreaterThan(0.2);
    expect(dayFactor(6)).toBeLessThan(0.8);
  });

  it('palette du ciel : jour lumineux, nuit sombre et etoilee, brouillard gris', () => {
    const day = skyLook(13, 0.1, 0, 1);
    const night = skyLook(1, 0.1, 0, 1);
    const fog = skyLook(13, 0.9, 0.0024, 0.35);
    expect(day.night).toBeLessThan(0.05);
    expect(night.night).toBeGreaterThan(0.95);
    expect(day.sunInt).toBeGreaterThan(2.5);
    expect(night.sunInt).toBeLessThan(0.6);
    expect(day.hemiInt).toBeGreaterThan(night.hemiInt * 2);
    // Le brouillard rapproche la couleur d'horizon d'un gris neutre et epaissit la brume.
    expect(fog.haze).toBeGreaterThan(0.9);
    const lum = (hex: number): number => ((hex >> 16) & 255) + ((hex >> 8) & 255) + (hex & 255);
    expect(Math.abs(lum(fog.zenith) - lum(fog.horizon))).toBeLessThan(Math.abs(lum(day.zenith) - lum(day.horizon)));
    expect(mixHex(0x000000, 0xffffff, 0.5)).toBe(0x808080);
  });

  it('la neige fraiche transforme la glisse (poudreuse / compacte / glace)', () => {
    expect(snowForWeather('packed', 0.7)).toBe('powder');
    expect(snowForWeather('ice', 0.7)).toBe('powder');
    expect(snowForWeather('ice', 0.1)).toBe('packed');
    expect(snowForWeather('packed', 0.32)).toBe('powder');
    expect(snowForWeather('packed', 0.0)).toBe('packed');
    expect(snowForWeather('powder', 0.0)).toBe('powder');
    expect(snowForWeather('ice', 0.0)).toBe('ice');
  });

  it('meteo fixe : tempete immediate, vent fort et enneigement frais', () => {
    const w = new WeatherSim(10);
    w.force('storm');
    expect(w.snap.weather).toBe('storm');
    expect(w.snap.cloud).toBeCloseTo(WEATHER.storm.cloud, 5);
    for (let i = 0; i < 120; i++) w.advance(0.1, { weatherAuto: false, fixedWeather: 'storm', timeDynamic: false });
    expect(w.snap.windSpeed).toBeGreaterThan(8);
    expect(Math.hypot(w.snap.windX, w.snap.windZ)).toBeCloseTo(w.snap.windSpeed, 5);
    expect(w.snap.fresh).toBeGreaterThan(0.5);
    expect(w.snap.hour).toBe(10);
    // Retour au beau fixe : la neige fraiche fond et le vent tombe.
    w.force('clear');
    for (let i = 0; i < 120; i++) w.advance(0.1, { weatherAuto: false, fixedWeather: 'clear', timeDynamic: false });
    expect(w.snap.fresh).toBeLessThan(0.05);
    expect(w.snap.windSpeed).toBeLessThan(4);
    expect(w.snap.snow).toBeLessThan(0.05);
  });

  it('heure dynamique : 1 min de jeu par seconde reelle, jour complet en 24 min', () => {
    const w = new WeatherSim(9);
    w.force('clear');
    for (let i = 0; i < 240; i++) w.advance(0.25, { weatherAuto: false, fixedWeather: 'clear', timeDynamic: true });
    expect(w.snap.hour).toBeCloseTo(10, 2);
    w.setHour(23.5);
    for (let i = 0; i < 180; i++) w.advance(0.25, { weatherAuto: false, fixedWeather: 'clear', timeDynamic: true });
    expect(w.snap.hour).toBeGreaterThanOrEqual(0);
    expect(w.snap.hour).toBeLessThan(1);
    expect(formatHour(9.5)).toBe('09:30');
    expect(formatHour(0.25)).toBe('00:15');
  });

  it('meteo dynamique : elle change seule avec le temps', () => {
    const w = new WeatherSim(9);
    const start = w.snap.weather;
    let changed = false;
    for (let i = 0; i < 6000 && !changed; i++) {
      w.advance(0.25, { weatherAuto: true, fixedWeather: 'clear', timeDynamic: true });
      if (w.snap.weather !== start) changed = true;
    }
    expect(changed).toBe(true);
  });
});

describe('Lot 7 — point de depart degage', () => {
  it('aucun arbre ni rocher dans 24 m autour du spawn', () => {
    const props = new WorldProps(hf, biome);
    props.addClearing(spawn.x, spawn.z, 24);
    let found = 0;
    const c0x = Math.floor((spawn.x - 30) / 64);
    const c1x = Math.floor((spawn.x + 30) / 64);
    const c0z = Math.floor((spawn.z - 30) / 64);
    const c1z = Math.floor((spawn.z + 30) / 64);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        for (const t of props.treesInCell(cx, cz)) {
          if (Math.hypot(t.x - spawn.x, t.z - spawn.z) < 24) found++;
        }
        for (const r of props.rocksInCell(cx, cz)) {
          if (Math.hypot(r.x - spawn.x, r.z - spawn.z) < 24) found++;
        }
      }
    }
    expect(found).toBe(0);
  });

  it('les drapeaux d activite et le decollage parapente sont a au moins 20 m du spawn', () => {
    const features = buildWorldFeatures(hf, spawn);
    const acts = buildActivities(hf, features, spawn);
    const d = (p: { x: number; z: number }): number => Math.hypot(p.x - spawn.x, p.z - spawn.z);
    for (const a of acts) {
      if (['ski-course', 'ski-vitesse', 'pg-distance', 'pg-course', 'pg-altitude', 'pg-precision'].includes(a.id)) {
        expect(d(a.site)).toBeGreaterThanOrEqual(20);
      }
    }
    const pg = features.launchSites.find((s) => s.discipline === 'paraglider')!;
    expect(pg).toBeTruthy();
    expect(d(pg)).toBeGreaterThanOrEqual(20);
    // Les portes de la course de ski restent sur l'axe de depart.
    const course = acts.find((a) => a.id === 'ski-course')!;
    expect(course.gates.length).toBeGreaterThan(3);
  });
});

describe('Lot 7 — carte nette en zoom et molette douce', () => {
  it('fond de carte haute definition (2048 px) sur grille de relief 1024', () => {
    expect(MAP_SIZE).toBe(720);
    expect(MAP_GRID).toBeGreaterThanOrEqual(1024);
    expect(MAP_BASE_PX).toBeGreaterThanOrEqual(2048);
    expect(MAP_BASE_PX / MAP_SIZE).toBeGreaterThan(2.5);
  });

  it('reglages : meteo et audio par defaut, detectes et bornes', () => {
    expect(QUALITY_PRESETS.high.label).toBe('Haute');
    const s = new Settings();
    expect(s.data.weather.auto).toBe(true);
    expect(s.data.weather.dynamicTime).toBe(true);
    expect(s.data.weather.hour).toBeGreaterThanOrEqual(0);
    expect(s.data.weather.hour).toBeLessThan(24);
    expect(s.data.weather.headlamp).toBe(true);
    expect(s.data.audio.ambience).toBeGreaterThan(0);
    expect(s.data.audio.effects).toBeGreaterThan(0);
    expect(s.data.audio.ui).toBeGreaterThan(0);
    expect(s.data.audio.muted).toBe(false);
    expect(s.qualityLabel()).toBe(QUALITY_PRESETS[s.data.quality].label);
  });
});

describe('Lot 7 — performance : cadence reelle et test 10 s', () => {
  it('le HUD ne ment plus : des images de 0,5 s donnent ~2 i/s, pas 60', () => {
    const p = new PerfMeter();
    for (let i = 0; i < 40; i++) p.sample(0.5);
    expect(p.fps).toBeLessThan(4);
    expect(p.fps).toBeGreaterThan(1);
    // Retour a 60 i/s : la valeur remonte.
    for (let i = 0; i < 200; i++) p.sample(1 / 60);
    expect(p.fps).toBeGreaterThan(50);
  });

  it('test de 10 secondes : moyenne, minimum et preset', () => {
    const p = new PerfMeter();
    p.startTest(10, 'Haute');
    expect(p.testRunning).toBe(true);
    // 6 s a 60 i/s puis 4 s a 20 i/s.
    for (let i = 0; i < 360; i++) p.sample(1 / 60);
    for (let i = 0; i < 80; i++) p.sample(0.05);
    expect(p.testRunning).toBe(false);
    const r = p.test!;
    expect(r.preset).toBe('Haute');
    expect(r.seconds).toBeCloseTo(10, 1);
    expect(r.avg).toBeGreaterThan(25);
    expect(r.avg).toBeLessThan(45);
    expect(r.min).toBeLessThanOrEqual(21);
    expect(r.min).toBeGreaterThanOrEqual(18);
    expect(r.frames).toBe(440);
  });
});
