import { describe, expect, it } from 'vitest';
import {
  DAY_MINUTES,
  WEATHERS,
  WEATHER_ORDER,
  advanceClock,
  computeSkyState,
  createGameClock,
  formatGameTime,
  nextAutoWeather,
  setClockMinutes,
  setWeather,
  weatherModifiers,
  type WeatherKind,
} from '../src/game/weather';

describe('Météo, horloge et ambiance', () => {
  it('propose cinq météos avec des effets de glisse distincts', () => {
    expect(WEATHER_ORDER).toEqual(['clear', 'cloudy', 'fog', 'snow', 'storm']);
    for (const kind of WEATHER_ORDER) {
      const w = WEATHERS[kind];
      expect(w.label.length).toBeGreaterThan(3);
      expect(w.short.length).toBeGreaterThan(2);
      expect(w.glideNote.length).toBeGreaterThan(8);
      expect(w.icon.length).toBeGreaterThan(0);
    }
    expect(weatherModifiers('clear')).toEqual({ gripMul: 1, dragMul: 1, offTrailDragMul: 1, maxSpeedMul: 1 });
    const order: WeatherKind[] = ['clear', 'cloudy', 'fog', 'snow', 'storm'];
    for (let i = 1; i < order.length; i++) {
      expect(weatherModifiers(order[i]).dragMul).toBeGreaterThan(weatherModifiers(order[i - 1]).dragMul);
    }
    expect(weatherModifiers('fog').gripMul).toBeLessThan(1);
    expect(weatherModifiers('snow').gripMul).toBeLessThan(weatherModifiers('fog').gripMul);
    expect(weatherModifiers('storm').gripMul).toBeLessThan(weatherModifiers('snow').gripMul);
    expect(weatherModifiers('storm').maxSpeedMul).toBeLessThan(weatherModifiers('snow').maxSpeedMul);
    expect(weatherModifiers('snow').maxSpeedMul).toBeLessThan(1);
    expect(weatherModifiers('storm').offTrailDragMul).toBeGreaterThan(weatherModifiers('snow').offTrailDragMul);
  });

  it('démarre à 12:40 et formate l’heure de jeu', () => {
    const clock = createGameClock();
    expect(clock.minutes).toBe(12 * 60 + 40);
    expect(clock.weather).toBe('clear');
    expect(clock.autoWeather).toBe(true);
    expect(formatGameTime(clock.minutes)).toBe('12:40');
    expect(formatGameTime(0)).toBe('00:00');
    expect(formatGameTime(9 * 60 + 5)).toBe('09:05');
    expect(formatGameTime(DAY_MINUTES + 61)).toBe('01:01');
  });

  it('avance de 2 minutes de jeu par seconde réelle', () => {
    const clock = createGameClock();
    advanceClock(clock, 10);
    expect(clock.minutes).toBeCloseTo(12 * 60 + 60, 4);
    expect(clock.elapsedSeconds).toBeCloseTo(10, 4);
    advanceClock(clock, 30);
    expect(clock.minutes).toBeCloseTo(14 * 60, 4);
    expect(clock.weather).toBe('clear');
  });

  it('fait tourner la météo automatiquement et respecte le maintien manuel', () => {
    const clock = createGameClock();
    const first = advanceClock(clock, 109);
    expect(first.weatherChanged).toBe(false);
    const second = advanceClock(clock, 2);
    expect(second.weatherChanged).toBe(true);
    expect(clock.weather).toBe(nextAutoWeather(1));
    expect(clock.weatherTimer).toBeGreaterThan(90);

    setWeather(clock, 'storm');
    expect(clock.weather).toBe('storm');
    expect(clock.autoWeather).toBe(true);
    expect(clock.weatherTimer).toBe(140);
    const hold = advanceClock(clock, 120);
    expect(clock.weather).toBe('storm');
    expect(hold.weatherChanged).toBe(false);
    const after = advanceClock(clock, 25);
    expect(after.weatherChanged).toBe(true);
    expect(after.previous).toBe('storm');
    expect(clock.weather).toBe('snow');

    const seen = new Set<WeatherKind>();
    for (let step = 0; step < 11; step++) seen.add(nextAutoWeather(step));
    expect(seen.size).toBe(5);
  });

  it('enroule l’heure autour de minuit', () => {
    const clock = createGameClock();
    setClockMinutes(clock, 1439);
    advanceClock(clock, 5);
    expect(clock.minutes).toBeGreaterThanOrEqual(0);
    expect(clock.minutes).toBeLessThan(20);
    setClockMinutes(clock, -30);
    expect(clock.minutes).toBe(1410);
    setClockMinutes(clock, 3 * 60 + 15);
    expect(clock.minutes).toBe(195);
  });

  it('calcule un ciel de jour, de nuit et des ambiances météo cohérentes', () => {
    const noonClear = computeSkyState(12 * 60, 'clear');
    const nightClear = computeSkyState(0, 'clear');
    const noonStorm = computeSkyState(12 * 60, 'storm');
    const noonFog = computeSkyState(12 * 60, 'fog');
    const noonSnow = computeSkyState(12 * 60, 'snow');

    for (const state of [noonClear, nightClear, noonStorm, noonFog, noonSnow]) {
      expect(state.zenith).toMatch(/^#[0-9a-f]{6}$/i);
      expect(state.sunColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(state.fogDensity).toBeGreaterThan(0);
      const len = Math.hypot(state.sunDir[0], state.sunDir[1], state.sunDir[2]);
      expect(len).toBeCloseTo(1, 3);
      expect(Number.isFinite(state.tempC)).toBe(true);
      expect(state.label.length).toBeGreaterThan(3);
    }

    expect(noonClear.night).toBeLessThan(0.05);
    expect(nightClear.night).toBeGreaterThan(0.6);
    expect(noonClear.stars).toBeLessThan(0.05);
    expect(nightClear.stars).toBeGreaterThan(0.4);
    expect(noonClear.sunIntensity).toBeGreaterThan(nightClear.sunIntensity * 2);
    expect(noonClear.exposure).toBeGreaterThan(0.7);
    expect(nightClear.exposure).toBeGreaterThan(0.7);

    expect(noonStorm.sunIntensity).toBeLessThan(noonClear.sunIntensity);
    expect(noonStorm.fogDensity).toBeGreaterThan(noonSnow.fogDensity);
    expect(noonSnow.fogDensity).toBeGreaterThan(noonClear.fogDensity);
    expect(noonFog.fogDensity).toBeGreaterThan(noonClear.fogDensity);
    expect(noonStorm.tempC).toBeLessThan(noonClear.tempC);
    expect(noonStorm.stars).toBeLessThanOrEqual(noonClear.stars);
    expect(noonSnow.icon).toBe('❄');
    expect(noonStorm.short).toBe('TEMPÊTE');
    expect(noonClear.short).toBe('BLUEBIRD');
  });
});
