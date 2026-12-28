import * as THREE from 'three';
import type { Game } from './Game';
import { realHour, snowForWeather, type WeatherId } from './Weather';
import type { AudioBus, AudioZone } from '../audio/AudioEngine';
import type { SnowType } from '../physics/Snow';
import type { SurfaceInfo } from '../world/Biome';

/**
 * Liaison entre la simulation meteo/heure (WeatherSim), le ciel (Sky), les
 * effets (WeatherFx), le brouillard de la scene, l'audio et les reglages.
 * Regroupe ici les rappels du menu pour garder Game.ts compact.
 */

const surface: SurfaceInfo = {
  h: 0,
  lake: false,
  massifIdx: -1,
  massifD: 1,
  ridge: 0,
  glacier: 0,
  nx: 0,
  ny: 1,
  nz: 0,
  snow: 'packed',
  forest: 0,
  rock: 0,
};

/** Branche les deblocages audio (premier clic / touche) et les clics d'interface. */
export function bindAudio(g: Game): void {
  const unlock = (): void => {
    g.audio.start();
    g.audio.applyMix(g.settings.data.audio);
  };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  document.addEventListener(
    'pointerdown',
    (e) => {
      const b = (e.target as HTMLElement | null)?.closest?.('button') as HTMLButtonElement | null;
      if (!b || b.disabled) return;
      if (b.classList.contains('primary') || b.id === 'btn-start') g.audio.uiConfirm();
      else g.audio.uiClick();
    },
    true,
  );
}

/** Etat initial de l'atmosphere (heure reelle par defaut, meteo fixe si choisie). */
export function initAtmosphere(g: Game): void {
  const wd = g.settings.data.weather;
  g.weather.setHour(wd.dynamicTime ? realHour() : wd.hour);
  if (!wd.auto) g.weather.force(wd.fixed);
  g.audio.applyMix(g.settings.data.audio);
}

/** Une image : avance l'heure et la meteo, met a jour ciel, brouillard, effets et son. */
export function updateAtmosphere(g: Game, dt: number): void {
  const wd = g.settings.data.weather;
  g.weather.advance(dt, { weatherAuto: wd.auto, fixedWeather: wd.fixed, timeDynamic: wd.dynamicTime });
  const cs = g.weather.snap;
  // Vent physique (wingsuit, parapente) : vitesse relative a l'air.
  const w = g.stepCtx.wind;
  if (w) {
    w.x = cs.windX * 0.9;
    w.z = cs.windZ * 0.9;
  }
  g.sky.setDay(cs);
  const fog = g.scene.fog;
  if (fog && (fog as THREE.FogExp2).isFogExp2) {
    const f = fog as THREE.FogExp2;
    f.density = g.fogBase + cs.fog;
    f.color.copy(g.sky.fogColor());
  }
  const ride = g.liftSys.ride();
  const v = ride ? g.rideView : g.dm.view();
  g.weatherFx.update(dt, cs, g.rig.camera, v.pos, wd.headlamp);

  // --- Audio : zone, etat du joueur ---
  const inf = g.biome.sample(v.pos.x, v.pos.z, surface);
  let zone: AudioZone = 'slope';
  if (ride) zone = 'altitude';
  else if (v.pos.y > 2450) zone = 'altitude';
  else if (v.pos.y < 1500) zone = 'hollow';
  else if (inf.forest > 0.28) zone = 'forest';
  else {
    for (const r of g.resorts) {
      if (Math.hypot(r.x - v.pos.x, r.z - v.pos.z) < 190) {
        zone = 'station';
        break;
      }
    }
  }
  g.audio.update(dt, {
    zone,
    wind: cs.windSpeed,
    speed: v.speed,
    mode: v.mode,
    discipline: g.dm.current,
    snow: v.snow,
    edge: v.edge,
    brake: g.frameInput.brake,
    grounded: v.grounded,
    lift: !!ride,
    night: g.sky.look.night >= 0.5,
    landings: v.landings,
    crashes: v.crashes,
    jumps: v.jumps,
  });
  // Reglages ouverts : la cadence et le resultat du test de performance se mettent
  // a jour en direct (le HUD de jeu n'est pas execute en pause).
  if (g.menu.visible) g.menu.setPerf(g.perf.fps, g.perf.testRunning, g.perf.testRemaining, g.perf.test);
}

/** Neige effective au sol : la neige fraiche transforme la glisse. */
export function effectiveSnow(g: Game, base: SnowType): SnowType {
  return snowForWeather(base, g.weather.snap.fresh);
}

// ------------------------------------------------------------------ rappels du menu

export function weatherAuto(g: Game, auto: boolean): void {
  const wd = g.settings.data.weather;
  wd.auto = auto;
  if (auto) g.weather.next();
  else g.weather.force(wd.fixed);
  g.settings.save();
  g.refreshMenu();
  g.hud.toast(auto ? 'Météo dynamique' : 'Météo fixe', 1800);
}

export function weatherPick(g: Game, id: WeatherId): void {
  const wd = g.settings.data.weather;
  wd.auto = false;
  wd.fixed = id;
  g.weather.force(id);
  g.settings.save();
  g.refreshMenu();
}

export function timeDynamic(g: Game, on: boolean): void {
  const wd = g.settings.data.weather;
  wd.dynamicTime = on;
  if (on) {
    g.settings.data.weather.hour = realHour();
    g.weather.setHour(realHour());
  } else {
    wd.hour = g.weather.snap.hour;
  }
  g.settings.save();
  g.refreshMenu();
}

export function setHour(g: Game, h: number): void {
  const wd = g.settings.data.weather;
  wd.dynamicTime = false;
  wd.hour = h;
  g.weather.setHour(h);
  g.settings.save();
  g.refreshMenu();
}

export function setHeadlamp(g: Game, on: boolean): void {
  g.settings.data.weather.headlamp = on;
  g.settings.save();
  g.hud.toast(`Phare du joueur : ${on ? 'allumé la nuit' : 'éteint'}`, 1600);
}

export function setMix(g: Game, bus: AudioBus, v: number): void {
  g.settings.data.audio[bus] = Math.max(0, Math.min(1, v));
  g.audio.applyMix(g.settings.data.audio);
  g.settings.save();
}

export function setMute(g: Game, muted: boolean): void {
  g.settings.data.audio.muted = muted;
  g.audio.start();
  g.audio.applyMix(g.settings.data.audio);
  g.settings.save();
  g.refreshMenu();
}

/** Affichage temps reel : i/s et test de performance dans les Reglages. */
export function updateAtmosphereUi(g: Game): void {
  g.menu.setPerf(g.perf.fps, g.perf.testRunning, g.perf.testRemaining, g.perf.test);
}

export function startPerfTest(g: Game): void {
  g.perf.startTest(10, g.settings.qualityLabel());
  g.refreshMenu();
  g.hud.toast('Test de performance : 10 secondes…', 2000);
}
