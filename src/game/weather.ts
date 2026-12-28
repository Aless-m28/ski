/** Météo, horloge de jeu et ambiance jour/nuit (logique pure). */
export type WeatherKind = 'clear' | 'cloudy' | 'fog' | 'snow' | 'storm';

export interface WeatherInfo {
  id: WeatherKind;
  label: string;
  short: string;
  icon: string;
  tempOffset: number;
  gripMul: number;
  dragMul: number;
  offTrailDragMul: number;
  maxSpeedMul: number;
  fogDensity: number;
  cloudCover: number;
  snowRate: number;
  wind: number;
  sunMul: number;
  exposureMul: number;
  glideNote: string;
}

export const WEATHERS: Record<WeatherKind, WeatherInfo> = {
  clear: {
    id: 'clear',
    label: 'Beau temps',
    short: 'BLUEBIRD',
    icon: '☀',
    tempOffset: 0,
    gripMul: 1,
    dragMul: 1,
    offTrailDragMul: 1,
    maxSpeedMul: 1,
    fogDensity: 0.00026,
    cloudCover: 0,
    snowRate: 0,
    wind: 0.25,
    sunMul: 1,
    exposureMul: 1,
    glideNote: 'Glisse de référence, neige damée rapide.',
  },
  cloudy: {
    id: 'cloudy',
    label: 'Nuageux',
    short: 'NUAGEUX',
    icon: '☁',
    tempOffset: -1,
    gripMul: 1,
    dragMul: 1.02,
    offTrailDragMul: 1.05,
    maxSpeedMul: 1,
    fogDensity: 0.00042,
    cloudCover: 0.72,
    snowRate: 0,
    wind: 0.45,
    sunMul: 0.72,
    exposureMul: 0.97,
    glideNote: 'Lumière douce, neige un peu plus lente.',
  },
  fog: {
    id: 'fog',
    label: 'Brouillard',
    short: 'BROUILLARD',
    icon: '🌫',
    tempOffset: -2,
    gripMul: 0.93,
    dragMul: 1.08,
    offTrailDragMul: 1.1,
    maxSpeedMul: 0.97,
    fogDensity: 0.0017,
    cloudCover: 0.92,
    snowRate: 0,
    wind: 0.15,
    sunMul: 0.38,
    exposureMul: 0.94,
    glideNote: 'Visibilité réduite, carres moins mordantes.',
  },
  snow: {
    id: 'snow',
    label: 'Chute de neige',
    short: 'NEIGE',
    icon: '❄',
    tempOffset: -4,
    gripMul: 0.88,
    dragMul: 1.16,
    offTrailDragMul: 1.25,
    maxSpeedMul: 0.92,
    fogDensity: 0.0012,
    cloudCover: 0.86,
    snowRate: 0.65,
    wind: 0.5,
    sunMul: 0.5,
    exposureMul: 0.95,
    glideNote: 'Poudreuse fraîche : la glisse est plus lente et plus douce.',
  },
  storm: {
    id: 'storm',
    label: 'Tempête',
    short: 'TEMPÊTE',
    icon: '🌪',
    tempOffset: -7,
    gripMul: 0.8,
    dragMul: 1.25,
    offTrailDragMul: 1.35,
    maxSpeedMul: 0.86,
    fogDensity: 0.0025,
    cloudCover: 1,
    snowRate: 1,
    wind: 1,
    sunMul: 0.28,
    exposureMul: 0.9,
    glideNote: 'Vent fort et neige dense : contrôle difficile, vitesse réduite.',
  },
};

export const WEATHER_ORDER: readonly WeatherKind[] = ['clear', 'cloudy', 'fog', 'snow', 'storm'];

export interface WeatherModifiers {
  gripMul: number;
  dragMul: number;
  offTrailDragMul: number;
  maxSpeedMul: number;
}

export function weatherModifiers(kind: WeatherKind): WeatherModifiers {
  const w = WEATHERS[kind];
  return { gripMul: w.gripMul, dragMul: w.dragMul, offTrailDragMul: w.offTrailDragMul, maxSpeedMul: w.maxSpeedMul };
}

/** 1 seconde réelle = 2 minutes de jeu (une journée complète dure 12 minutes). */
export const MINUTES_PER_SECOND = 2;
export const DAY_MINUTES = 1440;

export interface GameClock {
  /** Minutes depuis minuit, 0..1439. */
  minutes: number;
  weather: WeatherKind;
  /** Météo automatique : change toutes les ~90 secondes réelles. */
  autoWeather: boolean;
  weatherTimer: number;
  weatherStep: number;
  /** Durée de vie (jours de jeu) pour les statistiques. */
  elapsedSeconds: number;
}

export function createGameClock(): GameClock {
  return { minutes: 12 * 60 + 40, weather: 'clear', autoWeather: true, weatherTimer: 110, weatherStep: 0, elapsedSeconds: 0 };
}

export function formatGameTime(minutes: number): string {
  const m = ((Math.floor(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const AUTO_SEQUENCE: readonly WeatherKind[] = ['clear', 'cloudy', 'snow', 'fog', 'cloudy', 'clear', 'storm', 'snow', 'cloudy', 'clear', 'fog'];

export function nextAutoWeather(step: number): WeatherKind {
  return AUTO_SEQUENCE[Math.abs(step) % AUTO_SEQUENCE.length];
}

/** Avance l'horloge et, si demandé, la météo automatique. */
export function advanceClock(clock: GameClock, dtSeconds: number, autoWeather = clock.autoWeather): { weatherChanged: boolean; previous: WeatherKind; dayChanged: boolean } {
  if (dtSeconds <= 0) return { weatherChanged: false, previous: clock.weather, dayChanged: false };
  const prevDay = Math.floor(clock.minutes / DAY_MINUTES);
  clock.elapsedSeconds += dtSeconds;
  clock.minutes = (clock.minutes + dtSeconds * MINUTES_PER_SECOND) % DAY_MINUTES;
  const dayChanged = Math.floor(clock.minutes / DAY_MINUTES) !== prevDay && clock.minutes < dtSeconds * MINUTES_PER_SECOND;
  const previous = clock.weather;
  let weatherChanged = false;
  if (autoWeather) {
    clock.weatherTimer -= dtSeconds;
    if (clock.weatherTimer <= 0 || AUTO_SEQUENCE.indexOf(clock.weather) < 0) {
      clock.weatherStep += 1;
      const next = nextAutoWeather(clock.weatherStep);
      if (next !== clock.weather) {
        clock.weather = next;
        weatherChanged = true;
      }
      clock.weatherTimer = 95;
    }
  }
  return { weatherChanged, previous, dayChanged };
}

export function setWeather(clock: GameClock, kind: WeatherKind, holdSeconds = 140): void {
  clock.weather = kind;
  clock.autoWeather = true;
  clock.weatherTimer = holdSeconds;
  clock.weatherStep = AUTO_SEQUENCE.indexOf(kind);
}

export function setClockMinutes(clock: GameClock, minutes: number): void {
  clock.minutes = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

export interface SkyState {
  zenith: string;
  mid: string;
  horizon: string;
  sunColor: string;
  fogColor: string;
  fogDensity: number;
  sunDir: [number, number, number];
  sunIntensity: number;
  hemiIntensity: number;
  exposure: number;
  stars: number;
  night: number;
  golden: number;
  tempC: number;
  label: string;
  short: string;
  icon: string;
}

type Vec3 = [number, number, number];
type SkyKey = {
  hour: number;
  zenith: Vec3;
  mid: Vec3;
  horizon: Vec3;
  sun: Vec3;
  fog: Vec3;
  sunIntensity: number;
  hemi: number;
  exposure: number;
  stars: number;
  night: number;
  golden: number;
};

function rgbToHex(rgb: Vec3): string {
  const c = (v: number): string => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixRgb = (a: Vec3, b: Vec3, t: number): Vec3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

const SKY_KEYS: readonly SkyKey[] = [
  {
    hour: 0,
    zenith: [0.016, 0.035, 0.09],
    mid: [0.03, 0.065, 0.15],
    horizon: [0.1, 0.15, 0.25],
    sun: [0.55, 0.68, 0.95],
    fog: [0.045, 0.075, 0.13],
    sunIntensity: 0.34,
    hemi: 0.32,
    exposure: 1.03,
    stars: 1,
    night: 1,
    golden: 0,
  },
  {
    hour: 5.2,
    zenith: [0.025, 0.06, 0.16],
    mid: [0.08, 0.13, 0.28],
    horizon: [0.36, 0.28, 0.32],
    sun: [0.9, 0.62, 0.48],
    fog: [0.13, 0.14, 0.2],
    sunIntensity: 0.45,
    hemi: 0.38,
    exposure: 1.02,
    stars: 0.6,
    night: 0.72,
    golden: 0.45,
  },
  {
    hour: 7.2,
    zenith: [0.08, 0.24, 0.56],
    mid: [0.3, 0.5, 0.8],
    horizon: [0.96, 0.72, 0.56],
    sun: [1, 0.78, 0.58],
    fog: [0.72, 0.62, 0.6],
    sunIntensity: 1.7,
    hemi: 0.68,
    exposure: 1.0,
    stars: 0,
    night: 0.12,
    golden: 0.85,
  },
  {
    hour: 10,
    zenith: [0.065, 0.26, 0.66],
    mid: [0.22, 0.5, 0.86],
    horizon: [0.8, 0.88, 0.95],
    sun: [1, 0.9, 0.74],
    fog: [0.7, 0.82, 0.93],
    sunIntensity: 2.55,
    hemi: 0.88,
    exposure: 0.99,
    stars: 0,
    night: 0,
    golden: 0.35,
  },
  {
    hour: 12.67,
    zenith: [0.086, 0.282, 0.678],
    mid: [0.247, 0.533, 0.867],
    horizon: [0.847, 0.902, 0.961],
    sun: [1, 0.851, 0.651],
    fog: [0.737, 0.839, 0.937],
    sunIntensity: 2.75,
    hemi: 0.9,
    exposure: 0.98,
    stars: 0,
    night: 0,
    golden: 0.6,
  },
  {
    hour: 15.5,
    zenith: [0.08, 0.25, 0.6],
    mid: [0.28, 0.5, 0.8],
    horizon: [0.95, 0.8, 0.68],
    sun: [1, 0.76, 0.52],
    fog: [0.82, 0.78, 0.75],
    sunIntensity: 2.35,
    hemi: 0.82,
    exposure: 0.99,
    stars: 0,
    night: 0,
    golden: 0.95,
  },
  {
    hour: 17.8,
    zenith: [0.09, 0.16, 0.36],
    mid: [0.36, 0.3, 0.45],
    horizon: [0.98, 0.52, 0.32],
    sun: [1, 0.52, 0.3],
    fog: [0.5, 0.4, 0.42],
    sunIntensity: 1.35,
    hemi: 0.58,
    exposure: 1.0,
    stars: 0.08,
    night: 0.25,
    golden: 1,
  },
  {
    hour: 19.6,
    zenith: [0.035, 0.06, 0.16],
    mid: [0.1, 0.12, 0.26],
    horizon: [0.34, 0.26, 0.32],
    sun: [0.85, 0.55, 0.5],
    fog: [0.12, 0.13, 0.2],
    sunIntensity: 0.5,
    hemi: 0.4,
    exposure: 1.02,
    stars: 0.7,
    night: 0.75,
    golden: 0.35,
  },
  {
    hour: 21.2,
    zenith: [0.016, 0.035, 0.09],
    mid: [0.03, 0.065, 0.15],
    horizon: [0.1, 0.15, 0.25],
    sun: [0.55, 0.68, 0.95],
    fog: [0.045, 0.075, 0.13],
    sunIntensity: 0.34,
    hemi: 0.32,
    exposure: 1.03,
    stars: 1,
    night: 1,
    golden: 0,
  },
];

const STORM_TINT: Vec3 = [0.22, 0.27, 0.34];
const FOG_TINT: Vec3 = [0.62, 0.67, 0.72];

export function computeSkyState(minutesInput: number, weather: WeatherKind): SkyState {
  const w = WEATHERS[weather];
  const minutes = ((minutesInput % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const hour = minutes / 60;
  let a = SKY_KEYS[0];
  let b = SKY_KEYS[SKY_KEYS.length - 1];
  for (let i = 0; i < SKY_KEYS.length; i++) {
    const k = SKY_KEYS[i];
    if (k.hour <= hour) a = k;
    if (k.hour > hour) {
      b = k;
      break;
    }
  }
  // Enroulement autour de minuit.
  let t: number;
  let span: number;
  if (b.hour <= a.hour) {
    span = 24 - a.hour + b.hour;
    t = (hour >= a.hour ? hour - a.hour : 24 - a.hour + hour) / span;
  } else {
    span = b.hour - a.hour;
    t = (hour - a.hour) / span;
  }
  t = Math.max(0, Math.min(1, t));
  t = t * t * (3 - 2 * t);

  let zenith = mixRgb(a.zenith, b.zenith, t);
  let mid = mixRgb(a.mid, b.mid, t);
  let horizon = mixRgb(a.horizon, b.horizon, t);
  let sun = mixRgb(a.sun, b.sun, t);
  let fog = mixRgb(a.fog, b.fog, t);
  const sunIntensity = mix(a.sunIntensity, b.sunIntensity, t);
  const hemi = mix(a.hemi, b.hemi, t);
  const exposure = mix(a.exposure, b.exposure, t);
  const stars = mix(a.stars, b.stars, t);
  const night = mix(a.night, b.night, t);
  const golden = mix(a.golden, b.golden, t);

  // Couverture nuageuse : grise le ciel et la lumière.
  const cover = w.cloudCover;
  if (cover > 0) {
    const gray = [zenith[0] * 0.35 + mid[0] * 0.3 + 0.12, zenith[1] * 0.35 + mid[1] * 0.3 + 0.14, zenith[2] * 0.35 + mid[2] * 0.3 + 0.17] as Vec3;
    const dayFactor = 1 - night * 0.8;
    const grayDay = mixRgb([0.14, 0.18, 0.26], gray, dayFactor);
    zenith = mixRgb(zenith, grayDay, cover * 0.8);
    mid = mixRgb(mid, grayDay.map((v) => v * 1.06) as Vec3, cover * 0.78);
    horizon = mixRgb(horizon, grayDay.map((v) => Math.min(1, v * 1.2 + 0.04)) as Vec3, cover * 0.7);
    sun = mixRgb(sun, STORM_TINT.map((v) => v + 0.2) as Vec3, cover * 0.45);
  }
  if (weather === 'fog') {
    zenith = mixRgb(zenith, FOG_TINT, 0.55 * (1 - night * 0.55));
    mid = mixRgb(mid, FOG_TINT, 0.68 * (1 - night * 0.55));
    horizon = mixRgb(horizon, FOG_TINT, 0.82 * (1 - night * 0.55));
    fog = mixRgb(fog, FOG_TINT, 0.75 * (1 - night * 0.6));
  }
  if (weather === 'storm') {
    zenith = mixRgb(zenith, STORM_TINT.map((v) => v * 0.55) as Vec3, 0.62 * (1 - night * 0.4));
    mid = mixRgb(mid, STORM_TINT.map((v) => v * 0.7) as Vec3, 0.58 * (1 - night * 0.4));
    horizon = mixRgb(horizon, STORM_TINT, 0.55 * (1 - night * 0.4));
    fog = mixRgb(fog, STORM_TINT, 0.55);
  }

  // Course du soleil : proche du réglage golden hour du Lot 1 à 12:40.
  const phase = Math.max(0, Math.min(1, (hour - 6) / 12));
  const azimuth = 0.38 + 1.05 * (phase - 0.556);
  const elevation = 0.14 + 0.15 * Math.sin(Math.PI * phase);
  let sunDir: [number, number, number] = [azimuth, elevation, 0.9 - 0.35 * Math.abs(phase - 0.556)];
  const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
  sunDir = [sunDir[0] / len, sunDir[1] / len, sunDir[2] / len];
  if (night > 0.6) {
    // Clair de lune au-dessus de la Dent.
    const moon: [number, number, number] = [0.3, 0.55, -0.55];
    const ml = Math.hypot(moon[0], moon[1], moon[2]);
    sunDir = [moon[0] / ml, moon[1] / ml, moon[2] / ml];
  }

  const tempC = Math.round(-7 - night * 5 + w.tempOffset - Math.max(0, weather === 'clear' ? golden * 2 : 0));

  return {
    zenith: rgbToHex(zenith),
    mid: rgbToHex(mid),
    horizon: rgbToHex(horizon),
    sunColor: rgbToHex(sun),
    fogColor: rgbToHex(fog),
    fogDensity: w.fogDensity * (1 + night * 0.25),
    sunDir,
    sunIntensity: sunIntensity * w.sunMul,
    hemiIntensity: hemi * (0.82 + w.sunMul * 0.18),
    exposure: exposure * w.exposureMul,
    stars: Math.max(0, stars - cover * 0.8),
    night,
    golden,
    tempC,
    label: w.label,
    short: w.short,
    icon: w.icon,
  };
}
