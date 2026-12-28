import type { SnowType } from '../physics/Snow';

/**
 * Meteo et cycle jour/nuit d'Alpine (logique pure, sans Three.js : testable).
 * - Cycle de 24 h : direction du soleil, couleurs du ciel, facteur jour/nuit.
 * - Meteos : grand beau, nuageux, brouillard, neige (faible, moyenne, forte), tempete.
 * - Vent (vitesse + direction qui tourne) et enneigement frais qui pilote la glisse.
 */

export type WeatherId = 'clear' | 'cloudy' | 'fog' | 'snow-light' | 'snow-medium' | 'snow-heavy' | 'storm';

export interface WeatherPreset {
  label: string;
  /** Couverture nuageuse (0..1). */
  cloud: number;
  /** Densite de brouillard ajoutee au FogExp2 de la scene. */
  fog: number;
  /** Intensite des chutes de neige (0..1). */
  snow: number;
  /** Vitesse moyenne du vent (m/s). */
  wind: number;
  /** Multiplicateur de lumiere solaire directe. */
  sun: number;
}

export const WEATHER: Record<WeatherId, WeatherPreset> = {
  clear: { label: 'Grand beau', cloud: 0.12, fog: 0.00002, snow: 0, wind: 2, sun: 1 },
  cloudy: { label: 'Nuageux', cloud: 0.72, fog: 0.00012, snow: 0, wind: 4, sun: 0.6 },
  fog: { label: 'Brouillard', cloud: 0.9, fog: 0.0024, snow: 0, wind: 1.2, sun: 0.35 },
  'snow-light': { label: 'Neige faible', cloud: 0.78, fog: 0.0006, snow: 0.25, wind: 3, sun: 0.5 },
  'snow-medium': { label: 'Neige moyenne', cloud: 0.88, fog: 0.001, snow: 0.6, wind: 5, sun: 0.4 },
  'snow-heavy': { label: 'Neige forte', cloud: 0.94, fog: 0.0015, snow: 0.9, wind: 8, sun: 0.3 },
  storm: { label: 'Tempête de neige', cloud: 1, fog: 0.0022, snow: 1, wind: 19, sun: 0.24 },
};

export const WEATHER_IDS: WeatherId[] = ['clear', 'cloudy', 'fog', 'snow-light', 'snow-medium', 'snow-heavy', 'storm'];

/** Tirage de la meteo dynamique (plus de beau temps que de tempete). */
const AUTO_BAG: WeatherId[] = [
  'clear', 'clear', 'clear',
  'cloudy', 'cloudy', 'cloudy',
  'fog',
  'snow-light', 'snow-light',
  'snow-medium', 'snow-medium',
  'snow-heavy',
  'storm',
];

export interface Vec3Out {
  x: number;
  y: number;
  z: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function hexRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

/** Melange lineaire de deux couleurs 0xRRGGBB. */
export function mixHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const ca = hexRgb(a);
  const cb = hexRgb(b);
  const r = Math.round(ca[0] + (cb[0] - ca[0]) * k);
  const g = Math.round(ca[1] + (cb[1] - ca[1]) * k);
  const bl = Math.round(ca[2] + (cb[2] - ca[2]) * k);
  return (r << 16) | (g << 8) | bl;
}

const SUN_TMP: Vec3Out = { x: 0, y: 0, z: 0 };

/**
 * Direction du soleil pour une heure de jeu (0..24) : lever a l'est (6 h),
 * midi au sud-est au-dessus de la tete (12 h), coucher a l'ouest (18 h).
 */
export function sunDirection(hour: number, out: Vec3Out = { x: 0, y: 0, z: 0 }): Vec3Out {
  const h = ((hour % 24) + 24) % 24;
  const th = ((h - 6) / 12) * Math.PI;
  const x = Math.cos(th) * 0.95;
  const y = Math.sin(th);
  const z = 0.42;
  const l = Math.hypot(x, y, z) || 1;
  out.x = x / l;
  out.y = y / l;
  out.z = z / l;
  return out;
}

/** 0 = nuit noire, 1 = plein jour (aube / crepuscule = transition douce). */
export function dayFactor(hour: number): number {
  const y = sunDirection(hour, SUN_TMP).y;
  return smooth01((y + 0.14) / 0.3);
}

/** Palette du ciel, des lumieres et du brouillard pour une heure et une meteo. */
export interface SkyLook {
  zenith: number;
  mid: number;
  horizon: number;
  ground: number;
  sunColor: number;
  fogColor: number;
  hemiSky: number;
  hemiGround: number;
  /** Intensite de la lumiere directionnelle (soleil le jour, lune la nuit). */
  sunInt: number;
  hemiInt: number;
  fillInt: number;
  exposure: number;
  /** 0 = jour, 1 = nuit. */
  night: number;
  /** 0..1 : epaisseur du voile de brouillard (pour la brume). */
  haze: number;
}

export function skyLook(hour: number, cloud: number, fog: number, sunMul: number): SkyLook {
  const day = dayFactor(hour);
  const y = sunDirection(hour, SUN_TMP).y;
  const dusk = clamp01(1 - Math.abs(y) / 0.2);
  const c = clamp01(cloud);
  const f = clamp01(fog * 500);

  let zenith = mixHex(0x040915, 0x1b4fa0, day);
  let mid = mixHex(0x081326, 0x5b96dd, day);
  let horizon = mixHex(0x12203a, 0xf1dcc6, day);
  let ground = mixHex(0x070d18, 0x9fb6cf, day);
  let sunColor = mixHex(0x9fb6ff, 0xfff0cf, day);

  // Aube / crepuscule : horizon et soleil chauds.
  const d2 = dusk * (0.3 + 0.7 * day);
  horizon = mixHex(horizon, 0xff9a58, d2 * 0.72);
  mid = mixHex(mid, 0x7a5e9e, d2 * 0.45);
  sunColor = mixHex(sunColor, 0xffa25e, d2 * 0.8);

  // Couverture nuageuse : le ciel se grise.
  zenith = mixHex(zenith, mixHex(0x0a101c, 0x5d6b7c, day), c * 0.65);
  mid = mixHex(mid, mixHex(0x0e1626, 0x8695a8, day), c * 0.7);
  horizon = mixHex(horizon, mixHex(0x182234, 0xb4bfcc, day), c * 0.8);
  ground = mixHex(ground, mixHex(0x0a1220, 0xaeb8c6, day), c * 0.6);
  sunColor = mixHex(sunColor, mixHex(0x9aa8c2, 0xe6ecf2, day), c * 0.55);

  // Brouillard : tout s'uniformise vers la couleur d'horizon.
  horizon = mixHex(horizon, mixHex(0x1b2534, 0xc6ccd2, day), f * 0.8);
  mid = mixHex(mid, horizon, f * 0.7);
  zenith = mixHex(zenith, horizon, f * 0.45);
  ground = mixHex(ground, horizon, f * 0.5);

  let hemiSky = mixHex(0x24365c, 0xa8c8ff, day);
  let hemiGround = mixHex(0x141e30, 0xdde6f2, day);
  hemiSky = mixHex(hemiSky, mixHex(0x2a3444, 0xc4ccd6, day), c * 0.5);
  hemiGround = mixHex(hemiGround, mixHex(0x1a2230, 0xc8d0da, day), c * 0.5);

  const sunInt = day * 3.1 * sunMul + (1 - day) * 0.5 * (1 - c * 0.75);
  const hemiInt = (0.34 + 0.51 * day) * (1 - 0.18 * c) * (1 - 0.25 * (1 - day) * c);
  const fillInt = 0.1 + 0.32 * day;

  return {
    zenith,
    mid,
    horizon,
    ground,
    sunColor,
    fogColor: horizon,
    hemiSky,
    hemiGround,
    sunInt,
    hemiInt,
    fillInt,
    exposure: 1.06 + 0.08 * (1 - day),
    night: 1 - day,
    haze: f,
  };
}

/**
 * Effet de la neige fraiche sur la glisse : au-dela de 50 % d'enneigement frais
 * la neige devient de la poudreuse (plus lente en ligne droite, plus tolerante),
 * la glace reste glacee tant qu'il n'a pas assez neige.
 */
export function snowForWeather(base: SnowType, fresh: number): SnowType {
  if (fresh >= 0.5) return 'powder';
  if (fresh <= 0.08) return base;
  if (base === 'ice') return 'packed';
  if (base === 'packed' && fresh > 0.28) return 'powder';
  return base;
}

export interface WeatherSnapshot {
  weather: WeatherId;
  hour: number;
  cloud: number;
  fog: number;
  snow: number;
  windSpeed: number;
  sunMul: number;
  /** Enneigement frais (0..1) : >= 0,5 = poudreuse generalisee. */
  fresh: number;
  windX: number;
  windZ: number;
}

export interface WeatherAdvanceOptions {
  /** Meteo dynamique (change toute seule) ou fixe. */
  weatherAuto: boolean;
  fixedWeather: WeatherId;
  /** Heure qui avance (1 min de jeu par seconde reelle) ou figee. */
  timeDynamic: boolean;
}

/** Simulation de la meteo : etat courant lisse vers la cible, vent, neige fraiche, heure. */
export class WeatherSim {
  hour = 9;
  weather: WeatherId = 'clear';
  fresh = 0;
  windAngle = 0.6;
  /** Dernier instantane (mis a jour sur place, aucune allocation par image). */
  readonly snap: WeatherSnapshot = {
    weather: 'clear',
    hour: 9,
    cloud: WEATHER.clear.cloud,
    fog: WEATHER.clear.fog,
    snow: 0,
    windSpeed: 0,
    sunMul: 1,
    fresh: 0,
    windX: 0,
    windZ: 0,
  };
  private cloud = WEATHER.clear.cloud;
  private fog = WEATHER.clear.fog;
  private snow = 0;
  private wind = WEATHER.clear.wind;
  private sunMul = 1;
  private nextIn = 140;
  private rndState = 0x9e3779b9;
  private t = 0;
  private windSpeed = 0;
  private windX = 0;
  private windZ = 0;

  constructor(hour = 9) {
    this.setHour(hour);
    this.writeSnap();
  }

  private rnd(): number {
    this.rndState = (this.rndState * 1664525 + 1013904223) >>> 0;
    return this.rndState / 4294967296;
  }

  setHour(h: number): void {
    this.hour = ((h % 24) + 24) % 24;
    this.snap.hour = this.hour;
  }

  /** Passe immediatement a une meteo (choix fixe dans les reglages). */
  force(id: WeatherId): void {
    const p = WEATHER[id];
    this.weather = id;
    this.cloud = p.cloud;
    this.fog = p.fog;
    this.snow = p.snow;
    this.wind = p.wind;
    this.sunMul = p.sun;
    this.nextIn = 140;
    this.writeSnap();
  }

  /** Tire une autre meteo (bouton « autre » / retour en dynamique). */
  next(): void {
    let id = AUTO_BAG[Math.floor(this.rnd() * AUTO_BAG.length)];
    if (id === this.weather) id = AUTO_BAG[(AUTO_BAG.indexOf(id) + 7) % AUTO_BAG.length];
    this.weather = id;
    this.nextIn = 100 + this.rnd() * 140;
  }

  advance(dt: number, opt: WeatherAdvanceOptions): void {
    const step = dt > 0 ? Math.min(dt, 0.25) : 0;
    this.t += step;
    // 1 seconde reelle = 1 minute de jeu : jour complet en 24 minutes.
    if (opt.timeDynamic) this.hour = (this.hour + step / 60) % 24;

    if (opt.weatherAuto) {
      this.nextIn -= step;
      if (this.nextIn <= 0) this.next();
    } else if (this.weather !== opt.fixedWeather) {
      this.weather = opt.fixedWeather;
    }

    const p = WEATHER[this.weather];
    const k = opt.weatherAuto ? 1 - Math.exp(-step / 7) : 1 - Math.exp(-step / 2.5);
    this.cloud += (p.cloud - this.cloud) * k;
    this.fog += (p.fog - this.fog) * k;
    this.snow += (p.snow - this.snow) * k;
    this.wind += (p.wind - this.wind) * k;
    this.sunMul += (p.sun - this.sunMul) * k;

    // Enneigement frais : monte sous la neige, se tasse / fond ensuite.
    if (this.snow > 0.05) this.fresh = Math.min(1, this.fresh + this.snow * step * (opt.weatherAuto ? 0.012 : 0.12));
    else this.fresh = Math.max(0, this.fresh - step * (opt.weatherAuto ? 0.006 : 0.35));

    // Vent : direction qui tourne lentement, rafales.
    this.windAngle += step * 0.015 * (0.4 + this.wind * 0.04);
    const gust = 0.82 + 0.18 * Math.sin(this.t * 0.7) + 0.08 * Math.sin(this.t * 1.9 + 1.3);
    this.windSpeed = this.wind * Math.max(0.25, gust);
    this.windX = Math.cos(this.windAngle) * this.windSpeed;
    this.windZ = Math.sin(this.windAngle) * this.windSpeed;
    this.writeSnap();
  }

  private writeSnap(): void {
    const s = this.snap;
    s.weather = this.weather;
    s.hour = this.hour;
    s.cloud = this.cloud;
    s.fog = this.fog;
    s.snow = this.snow;
    s.windSpeed = this.windSpeed;
    s.sunMul = this.sunMul;
    s.fresh = this.fresh;
    s.windX = this.windX;
    s.windZ = this.windZ;
  }
}

/** Heure locale de l'ordinateur (0..24, avec les minutes). */
export function realHour(now: Date = new Date()): number {
  return now.getHours() + now.getMinutes() / 60;
}

/** « 9.5 » -> « 09:30 ». */
export function formatHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60 + 0.001);
  return `${String(hh).padStart(2, '0')}:${String(Math.min(59, mm)).padStart(2, '0')}`;
}
