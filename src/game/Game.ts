/** Chef d'orchestre du jeu : rendu, physique, domaine, remontées, météo, caméra, HUD, audio, états et progression. */
import * as THREE from 'three';
import { WORLD, clamp, heightAt, trailDistance, trailLength, trailProgress } from './terrain';
import {
  SkiPhysics,
  createSkierState,
  restartRun,
  respawnOnTrail,
  type PhysicsEvent,
  type PhysicsInput,
  type SkierState,
} from './physics';
import { InputManager } from './input';
import { ColliderGrid } from './colliders';
import { computeResortLayout, type ResortLayout } from './layout';
import {
  DIFFICULTIES,
  getDomain,
  gpsBearing,
  gpsDistance,
  gpsFromPoi,
  liftPointAt,
  makeTrailClearance,
  nearestLiftBase,
  nearestTrail,
  progressOnTrail,
  trailAt,
  trailHalfWidth,
  trailPointAt,
  type DomainData,
  type DomainPoi,
  type GpsDestination,
  type Lift,
  type Trail,
} from './domain';
import { DISCIPLINES, DISCIPLINE_ORDER, nextDiscipline, isSpecialDiscipline, type DisciplineId } from './disciplines';
import {
  ACTIVITY_BY_ID,
  ZONE_BY_ID,
  ZONES,
  canUseDiscipline,
  combeSlalomGates,
  iceHeightAt,
  inSnowpark,
  snowparkHeightAt,
  zoneDistance,
  zoneForDiscipline,
  zoneAt,
  type ActivityDef,
  type Gate,
  type Medal,
  type MilestoneCounts,
  type SeriesObjective,
  type SportZone,
} from './activities';
import {
  createSportState,
  isSpecialKind,
  resetSportState,
  stepSport,
  type SpecialKind,
  type SportEvent,
  type SportInput,
  type SportState,
} from './sports';
import { formatTime } from './format';
import {
  Progression,
  UNLOCKS,
  type GraphicsPreset,
  type MilestoneReport,
  type ProgressReport,
  type QualityTier,
} from './progression';
import {
  WEATHERS,
  advanceClock,
  computeSkyState,
  createGameClock,
  formatGameTime,
  setClockMinutes,
  setWeather,
  weatherModifiers,
  type GameClock,
  type SkyState,
  type WeatherKind,
} from './weather';
import type { GameUI, HudGps, HudData } from '../ui/ui';
import { MapView, type TeleportTarget } from '../ui/map';
import { AudioEngine } from '../audio/audio';
import { CameraRig } from '../render/camera';
import { SkyDome } from '../render/sky';
import { createPlayableTerrain, createDistantRanges, type TerrainRender } from '../render/terrainMesh';
import { createVegetation, type VegetationResult } from '../render/vegetation';
import { createResort } from '../render/resort';
import { createDomainScene, type DomainScene } from '../render/domainScene';
import { WeatherFx } from '../render/weatherFx';
import { SkierRig } from '../render/skierRig';
import { createSportZones, type SportZonesRender } from '../render/sportZones';
import { PowderSystem } from '../render/powder';
import { createEnvironmentMap, createSnowBumpTexture } from '../render/textures';
import { createPostFX, type PostFX } from '../render/postfx';
import { PerfPanel } from '../ui/perfPanel';

const FIXED_STEP = 1 / 120;
const SOUND_KEY = 'alpine.valmont.sound';
const COMBE_ID = 'combe-du-chamois';

interface ActiveActivity {
  def: ActivityDef;
  time: number;
  score: number;
  gatesPassed: number;
  laps: number;
  tricks: number;
  maxSpeed: number;
  done: boolean;
  gates: readonly Gate[] | null;
  gateKey: string | null;
  speedReached: boolean;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function detectLowPower(): boolean {
  // Surcharge manuelle : ?quality=low|high (utile pour les appareils limites).
  const quality = new URLSearchParams(window.location.search).get('quality');
  if (quality === 'low' || quality === 'basse') return true;
  if (quality === 'high' || quality === 'haute') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const smallTouch = coarse && Math.min(window.innerWidth, window.innerHeight) < 1100;
  return mobileUA || smallTouch;
}

export class Game {
  private readonly state: SkierState = createSkierState();
  private readonly physics = new SkiPhysics();
  private readonly input = new InputManager();
  private readonly audio = new AudioEngine();
  private readonly powder = new PowderSystem();
  private readonly colliders = new ColliderGrid();
  private readonly layout: ResortLayout = computeResortLayout();
  private readonly progress = new Progression();
  private readonly clock: GameClock = createGameClock();

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private cameraRig!: CameraRig;
  private sky!: SkyDome;
  private terrain!: TerrainRender;
  private bumpTexture!: THREE.DataTexture;
  private postfx!: PostFX;
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private rig!: SkierRig;
  private domain!: DomainData;
  private domainScene!: DomainScene;
  private weatherFx!: WeatherFx;
  private mapView!: MapView;
  private specialZones!: SportZonesRender;
  private vegetation!: VegetationResult;
  private resortUpdate: (time: number) => void = () => {};
  private perfPanel: PerfPanel | null = null;
  private dbgFrames = 0;
  private dbgTime = 0;
  private dbgFps = 0;
  private dbgMs = 0;
  private lastPerfUpdate = 0;
  /** Durées réelles de construction au démarrage (ms depuis le lancement d'init). */
  readonly bootTimings: Record<string, number> = {};

  private lowPower = false;
  private tier: QualityTier = 'high';
  private qualityForced: QualityTier | null = null;
  private skyState: SkyState = computeSkyState(this.clock.minutes, this.clock.weather);
  private readonly sunDirVec = new THREE.Vector3();

  private disciplineId: DisciplineId = 'alpine';
  private currentTrail!: Trail;
  private ridingLift: Lift | null = null;
  private liftT = 0;
  private gps: GpsDestination | null = null;
  private mapOpen = false;

  private special: SportState | null = null;
  private specialZone: SportZone | null = null;
  private snowparkGround = false;
  private activeActivity: ActiveActivity | null = null;
  private lastActivityId: string | null = null;
  private tCursor: DisciplineId = 'alpine';
  private audioSceneKey = '';

  private worldTime = 0;
  private accumulator = 0;
  private pendingJump = false;
  private lastFrame = 0;
  private disposed = false;
  private soundOn = true;
  /** Premier toucher / clavier : débloque l'audio (politique d'autoplay mobile). */
  private readonly unlockAudio = (): void => {
    if (this.soundOn) void this.audio.start();
  };
  private lastPrompt = '';
  private inThermal = false;
  private distanceAccum = 0;
  private trailTimer = 0;
  /** Résolution adaptative : facteur appliqué au-dessus de l'échelle du preset. */
  private renderScale = 1;
  private perfTimer = 0;
  private perfFrames = 0;
  private perfGoodTime = 0;

  constructor(private readonly ui: GameUI) {}

  // ── Initialisation ────────────────────────────────────────────────────────

  async init(): Promise<void> {
    const loader = (value: number, text: string): void => this.ui.setLoader(value, text);
    const bootStart = performance.now();
    const mark = (name: string): void => {
      this.bootTimings[name] = Math.round(performance.now() - bootStart);
    };

    loader(0.05, 'Chargement des polices…');
    await Promise.race([document.fonts.ready, delay(420)]);
    await nextFrame();

    this.loadPrefs();
    window.addEventListener('pointerdown', this.unlockAudio, { capture: true, passive: true });
    window.addEventListener('touchstart', this.unlockAudio, { capture: true, passive: true });
    window.addEventListener('touchend', this.unlockAudio, { capture: true, passive: true });
    window.addEventListener('keydown', this.unlockAudio, { capture: true });
    this.resolveQuality();
    loader(0.13, 'Allumage de la lumière…');
    this.setupRenderer();
    mark('moteur');
    await nextFrame();

    loader(0.24, 'Sculpture du relief…');
    this.bumpTexture = createSnowBumpTexture(this.renderer.capabilities.getMaxAnisotropy());
    this.terrain = createPlayableTerrain(this.bumpTexture, this.lowPower);
    this.scene.add(this.terrain.mesh);
    this.scene.add(createDistantRanges());
    mark('relief');
    await nextFrame();

    loader(0.42, 'Tracé des 260 pistes…');
    this.domain = getDomain();
    const clearance = makeTrailClearance(this.domain, 4.6);
    loader(0.5, 'Plantation des sapins…');
    // Aucun arbre ni rocher dans l'emprise des zones sport (snowpark, lac, paroi…).
    this.vegetation = createVegetation(this.layout, this.lowPower, (x, z) => clearance(x, z) || this.isSportFootprint(x, z));
    this.scene.add(this.vegetation.group);
    this.colliders.addAll(this.vegetation.colliders);
    mark('vegetation');
    await nextFrame();

    loader(0.66, 'Construction du domaine…');
    const resort = createResort(this.layout, this.lowPower);
    this.scene.add(resort.group);
    this.colliders.addAll(resort.colliders);
    this.resortUpdate = resort.update;
    mark('domaine-valmont');
    await nextFrame();

    loader(0.76, 'Villages, remontées et balisage…');
    this.domainScene = createDomainScene(this.domain, this.lowPower);
    this.scene.add(this.domainScene.group);
    this.colliders.addAll(this.domainScene.colliders);
    this.specialZones = createSportZones(this.lowPower);
    this.scene.add(this.specialZones.group);
    // Sur téléphone, seuls le skieur et les arbres projettent une ombre : les
    // bâtiments et remontées gardent leur modelé (soleil + hémisphérique) sans
    // ajouter une trentaine d'appels de dessin à la passe d'ombre.
    if (this.tier !== 'low' && Math.min(window.innerWidth, window.innerHeight) < 600) {
      for (const root of [resort.group, this.domainScene.group, this.specialZones.group]) {
        root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = false; });
      }
    }
    this.weatherFx = new WeatherFx(this.lowPower);
    this.scene.add(this.weatherFx.points);
    mark('domaine');
    await nextFrame();

    loader(0.85, 'Habillage du skieur…');
    this.rig = new SkierRig();
    this.scene.add(this.rig.root);
    this.scene.add(this.powder.points);
    mark('skieur');

    this.currentTrail = this.domain.trailById[COMBE_ID];
    this.disciplineId = this.progress.data.lastDiscipline;
    if (isSpecialDiscipline(this.disciplineId)) this.disciplineId = 'alpine';
    this.tCursor = this.disciplineId;
    this.physics.setDiscipline(this.disciplineId);
    this.physics.setConditions(weatherModifiers(this.clock.weather));
    this.physics.setTrailProbe((x, z) => this.isOnDomainTrail(x, z));
    this.physics.setFinishEnabled(true);
    this.rig.setEquipment(DISCIPLINES[this.disciplineId].equipment, this.progress.cosmeticState());
    this.domainScene.setCurrentTrail(this.currentTrail);
    mark('habillage');

    this.ui.setSoundEnabled(this.soundOn);
    this.audio.setEnabled(this.soundOn);
    this.syncAudioMixer();
    this.syncAudioScene(true);
    this.ui.setCameraName(this.cameraRig.mode.name);
    this.ui.setMenuDistance(trailLength());
    this.ui.renderSettings(this.progress, this.qualityForced);
    this.ui.setPauseWeather(this.clock.weather);
    this.ui.setPauseDiscipline(this.disciplineId);
    this.ui.setPauseClock(this.clock.minutes);

    this.mapView = new MapView(this.domain, {
      onTeleport: (target) => this.teleportFromMap(target),
      onStartActivity: (activityId) => this.startActivity(activityId),
      onSetGps: (poi) => this.setGps(poi),
      onClearGps: () => this.clearGps(),
      onClose: () => this.closeMap(),
    });
    this.mapView.setDiscoveredZones([...this.progress.data.collection.zones]);
    this.onWeatherChanged(false);
    await nextFrame();

    loader(0.92, 'Réglage de l’image…');
    this.postfx = createPostFX(this.renderer, this.scene, this.cameraRig.camera, this.lowPower);
    this.postfx.setSize(window.innerWidth, window.innerHeight, this.currentDpr());

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('keydown', this.onKeyDown);
    this.perfPanel = new PerfPanel(false);
    this.lastPerfUpdate = performance.now();

    // Première image (menu) avant de retirer le voile de chargement.
    this.updateEnvironment(0.016);
    this.rig.update(0.016, this.state, { steer: 0 });
    this.resortUpdate(0);
    this.domainScene.update(0, this.skyState.night);
    this.cameraRig.update(0.016, this.state);
    const camPos = this.cameraRig.camera.position;
    this.specialZones.update(0, camPos);
    this.sky.update(camPos, 0);
    this.terrain.update(0, camPos);
    this.vegetation.updateLod(camPos, true);
    this.updateSun();
    this.weatherFx.update(0.016, camPos);
    this.ui.setMenuConditions(this.skyState.short, this.skyState.tempC, this.clock.minutes);
    this.renderer.info.reset();
    this.postfx.render(0.016);
    mark('premiereImage');

    loader(1, 'Bienvenue à Valmont');
    await nextFrame();
    this.ui.setState('menu');
    mark('menu');
    this.lastFrame = performance.now();
    requestAnimationFrame(this.loop);
  }

  // ── Qualité graphique ─────────────────────────────────────────────────────

  private readonly resolveQuality = (): void => {
    const q = new URLSearchParams(window.location.search).get('quality');
    this.qualityForced = null;
    if (q === 'low' || q === 'basse') this.qualityForced = 'low';
    else if (q === 'medium' || q === 'moyenne') this.qualityForced = 'medium';
    else if (q === 'high' || q === 'haute') this.qualityForced = 'high';
    const saved = this.progress.data.settings.quality;
    this.tier = this.qualityForced ?? (saved === 'auto' ? (detectLowPower() ? 'low' : 'high') : saved);
    this.lowPower = this.tier === 'low';
  };

  private currentDpr(): number {
    // Échelle interne par preset (appliquée même sur un écran dpr = 1) :
    // bas 0.80, moyen 0.90, élevé 1.00, puis résolution adaptative en jeu.
    const scale = this.tier === 'low' ? 0.8 : this.tier === 'medium' ? 0.9 : 1.0;
    const max = this.tier === 'low' ? 1 : this.tier === 'medium' ? 1.25 : 1.5;
    return Math.min(window.devicePixelRatio || 1, max) * scale * this.renderScale;
  }

  /** Applique la résolution interne courante sans reconstruire la scène. */
  private applyResolution(): void {
    if (!this.renderer || !this.cameraRig || !this.postfx) return;
    const dpr = this.currentDpr();
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.cameraRig.setAspect(w / h);
    this.postfx.setSize(w, h, dpr);
  }

  /** Reconstruit le relief avec la finesse et le shader du preset courant. */
  private rebuildTerrain(): void {
    if (!this.scene || !this.terrain || !this.bumpTexture) return;
    const next = createPlayableTerrain(this.bumpTexture, this.lowPower);
    this.scene.remove(this.terrain.mesh);
    this.terrain.dispose();
    this.terrain = next;
    this.scene.add(next.mesh);
    this.terrain.update(0, this.cameraRig.camera.position);
  }

  private applyQualityTier(): void {
    const wasLow = this.lowPower;
    this.resolveQuality();
    if (!this.renderer || !this.cameraRig) return;
    const low = this.tier === 'low';
    this.renderScale = 1;
    this.perfTimer = 0;
    this.perfFrames = 0;
    this.perfGoodTime = 0;
    const dpr = this.currentDpr();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = !low;
    this.cameraRig.setAspect(window.innerWidth / window.innerHeight);
    this.postfx?.setSize(window.innerWidth, window.innerHeight, dpr);
    this.postfx?.setTier(this.tier);
    this.weatherFx?.setQuality(low);
    if (this.sun) {
      const size = this.tier === 'high' ? 1536 : 1024;
      const ext = low ? 62 : this.tier === 'medium' ? 74 : 86;
      this.sun.castShadow = !low;
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.camera.left = -ext;
      this.sun.shadow.camera.right = ext;
      this.sun.shadow.camera.top = ext;
      this.sun.shadow.camera.bottom = -ext;
      this.sun.shadow.camera.updateProjectionMatrix();
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
    if (wasLow !== low && this.terrain) this.rebuildTerrain();
    this.vegetation?.updateLod(this.cameraRig.camera.position, true);
    this.lastFrame = performance.now();
  }

  private setupRenderer(): void {
    const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('Canvas #scene introuvable.');
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        stencil: false,
        depth: true,
        powerPreference: 'high-performance',
      });
    } catch {
      throw new Error('WebGL 2 est nécessaire pour afficher la montagne. Activez l’accélération matérielle ou essayez un navigateur récent.');
    }
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    // Un seul soleil (ombres désactivées en qualité basse) ; pas de lumières ponctuelles.
    renderer.shadowMap.enabled = this.tier !== 'low';
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = false;
    renderer.setClearColor(0x0c1c2e, 1);
    const dpr = this.currentDpr();
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#bcd6ef', 0.00026);
    this.scene.environment = createEnvironmentMap(renderer);
    this.scene.environmentIntensity = 0.46;

    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight);

    this.sky = new SkyDome();
    this.scene.add(this.sky.mesh);

    this.hemi = new THREE.HemisphereLight('#c2deff', '#7f8a9b', 0.9);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight('#ffeed6', 2.75);
    this.sun.castShadow = this.tier !== 'low';
    const shadowSize = this.tier === 'high' ? 1536 : 1024;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    const ext = this.tier === 'low' ? 62 : this.tier === 'medium' ? 74 : 86;
    this.sun.shadow.camera.left = -ext;
    this.sun.shadow.camera.right = ext;
    this.sun.shadow.camera.top = ext;
    this.sun.shadow.camera.bottom = -ext;
    this.sun.shadow.camera.near = 30;
    this.sun.shadow.camera.far = 560;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.055;
    this.sun.shadow.radius = 2.2;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  // ── Préférences ───────────────────────────────────────────────────────────

  private loadPrefs(): void {
    try {
      if (window.localStorage.getItem(SOUND_KEY) === 'off') this.soundOn = false;
    } catch {
      /* stockage indisponible */
    }
  }

  private saveSound(): void {
    try {
      window.localStorage.setItem(SOUND_KEY, this.soundOn ? 'on' : 'off');
    } catch {
      /* ignore */
    }
  }

  // ── Météo & environnement ─────────────────────────────────────────────────

  private onWeatherChanged(announce: boolean): void {
    this.physics.setConditions(weatherModifiers(this.clock.weather));
    const w = WEATHERS[this.clock.weather];
    this.weatherFx?.setRate(w.snowRate, w.wind);
    this.ui.setPauseWeather(this.clock.weather);
    if (announce && this.ui.getState() === 'playing') {
      this.ui.showToast(`Météo : ${w.label} — ${w.glideNote}`, '', 2600);
    }
  }

  private updateEnvironment(dt: number): void {
    this.skyState = computeSkyState(this.clock.minutes, this.clock.weather);
    const w = WEATHERS[this.clock.weather];
    this.sky.setEnvironment({
      sunDir: this.skyState.sunDir,
      zenith: this.skyState.zenith,
      mid: this.skyState.mid,
      horizon: this.skyState.horizon,
      sunColor: this.skyState.sunColor,
      cloudCover: w.cloudCover,
      stars: this.skyState.stars,
    });
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.set(this.skyState.fogColor);
    fog.density = this.skyState.fogDensity;
    this.sun.color.set(this.skyState.sunColor);
    this.sun.intensity = this.skyState.sunIntensity;
    this.hemi.intensity = this.skyState.hemiIntensity;
    this.renderer.toneMappingExposure = this.skyState.exposure;
    if (dt > 0) this.weatherFx.update(dt, this.cameraRig.camera.position);
  }

  // ── Boucle principale ─────────────────────────────────────────────────────

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    requestAnimationFrame(this.loop);
    if (this.mapOpen) return; // la carte fige la scène (dernière image conservée derrière le voile)
    let dt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const rawDt = dt;
    if (!Number.isFinite(dt) || dt < 0) dt = 1 / 60;
    dt = Math.min(dt, 0.05);

    const stateUi = this.ui.getState();
    if (stateUi === 'paused') {
      this.renderer.info.reset();
      this.postfx.render(0);
      return;
    }

    this.worldTime += dt;
    const tick = advanceClock(this.clock, dt);
    if (tick.weatherChanged) this.onWeatherChanged(true);
    this.updateEnvironment(dt);

    if (stateUi === 'playing') {
      this.stepPlaying(dt);
    } else {
      // Menu et arrivée : la montagne reste vivante derrière l'interface.
      this.rig.update(dt, this.state, { steer: 0 });
      this.cameraRig.update(dt, this.state);
      this.powder.update(dt);
      this.audio.update(0, 0, 0, false, false, false);
      this.syncAudioScene();
    }

    const camPos = this.cameraRig.camera.position;
    this.resortUpdate(this.worldTime);
    this.domainScene.update(this.worldTime, this.skyState.night);
    this.specialZones.update(this.worldTime, camPos);
    this.sky.update(camPos, this.worldTime);
    this.terrain.update(this.worldTime, camPos);
    this.vegetation.updateLod(camPos);
    this.updateSun();
    this.powder.setProjectionScale(this.renderer.domElement.height, this.cameraRig.camera.projectionMatrix.elements[5]);
    this.ui.setMenuConditions(this.skyState.short, this.skyState.tempC, this.clock.minutes);
    this.renderer.info.reset();
    this.postfx.render(dt);
    this.updatePerfPanel(rawDt);

    // Résolution adaptative en jeu : vise ~60 i/s sur PC modeste sans dégrader les menus.
    if (stateUi === 'playing' && !document.hidden && rawDt > 0 && rawDt < 1) {
      this.perfTimer += rawDt;
      this.perfFrames += 1;
      if (this.perfTimer >= 2.5) {
        const fps = this.perfFrames / this.perfTimer;
        if (fps < 48 && this.renderScale > 0.55) {
          this.renderScale = Math.max(0.55, this.renderScale - 0.1);
          this.perfGoodTime = 0;
          this.applyResolution();
        } else if (fps > 57) {
          this.perfGoodTime += this.perfTimer;
          if (this.perfGoodTime >= 6 && this.renderScale < 1) {
            this.renderScale = Math.min(1, this.renderScale + 0.05);
            this.perfGoodTime = 0;
            this.applyResolution();
          }
        } else {
          this.perfGoodTime = 0;
        }
        this.perfTimer = 0;
        this.perfFrames = 0;
      }
    }
  };

  private stepPlaying(dt: number): void {
    const frame = this.input.sample();
    if (frame.map) {
      this.openMap();
      return;
    }
    if (frame.pause) {
      this.pauseGame();
      return;
    }
    if (frame.camera) this.cycleCamera();
    if (frame.discipline) this.cycleDiscipline();
    if (frame.interact) this.tryInteract();
    if (frame.reset && !this.ridingLift) this.manualReset();
    if (this.ui.getState() !== 'playing') return;

    if (frame.jump) this.pendingJump = true;

    const sensitivity = this.progress.data.settings.sensitivity;
    const steer = clamp(frame.steer * sensitivity, -1, 1);
    const forward = frame.forward;
    const brake = frame.brake;

    // ── Disciplines spéciales (vol, véhicules, glace, escalade) : simulateur dédié.
    if (this.special && this.specialZone) {
      this.stepPlayingSpecial(dt, frame.jump, steer, forward, brake);
      return;
    }

    // ── Trajet en remontée : la physique est suspendue, le joueur suit le câble.
    if (this.ridingLift) {
      this.stepLiftRide(dt);
      if (this.ui.getState() !== 'playing') return;
      this.updateHud();
      this.updatePrompt();
      this.audio.update(2.5, 0, 0, false, false, false);
      return;
    }

    this.syncSnowparkGround();
    this.accumulator = Math.min(this.accumulator + dt, 0.1);
    let steps = 0;
    const startX = this.state.x;
    const startZ = this.state.z;
    while (this.accumulator >= FIXED_STEP && steps < 8 && this.state.status !== 'finished') {
      const input: PhysicsInput = { steer, forward, brake, jump: this.pendingJump };
      this.pendingJump = false;
      this.accumulator -= FIXED_STEP;
      steps++;
      const events = this.physics.step(this.state, input, FIXED_STEP);
      for (const ev of events) this.handleEvent(ev);
      if (this.ui.getState() !== 'playing') break;
    }

    if (this.ui.getState() === 'playing' && !this.ridingLift) {
      const moved = Math.hypot(this.state.x - startX, this.state.z - startZ);
      if (Number.isFinite(moved) && moved < 60) {
        this.distanceAccum += moved;
        if (this.distanceAccum >= 180) {
          const total = this.distanceAccum;
          this.distanceAccum = 0;
          this.handleProgress(this.progress.addDistance(total));
        }
      }
      if (this.state.status === 'skiing' || this.state.status === 'airborne') {
        this.checkObstacles();
        if (this.ui.getState() === 'playing' && !this.snowparkGround) {
          this.trackTrail(dt);
          this.checkTrailFinish();
        }
      }
    }

    if (this.ui.getState() !== 'playing') return;
    if (this.ridingLift) return;

    this.tickSnowActivity(dt);
    if (this.ui.getState() !== 'playing') return;

    const activeSteer = this.state.status === 'crashed' ? 0 : steer;
    this.rig.update(dt, this.state, { steer: activeSteer });
    this.powder.emitSpray(this.state, activeSteer, brake, dt);
    this.powder.update(dt);
    this.cameraRig.update(dt, this.state);
    this.updateHud();
    this.updatePrompt();
    this.syncAudioScene();
    this.audio.update(
      this.state.speed * 3.6,
      this.state.edge,
      this.state.brakeAmount,
      this.state.offTrail,
      this.state.status === 'airborne',
      this.state.status === 'skiing' || this.state.status === 'airborne',
    );
  }

  // ── Disciplines spéciales : boucle, événements, activités ────────────────

  /** Emprise au sol des zones sport : ni arbres ni rochers dedans. */
  private isSportFootprint(x: number, z: number): boolean {
    for (const zone of ZONES) {
      if (zone.kind === 'air') continue;
      const lim = zone.kind === 'trail' ? 18 : zone.kind === 'snowpark' ? zone.radius + 12 : zone.radius + 6;
      if (zoneDistance(zone, x, z) < lim) return true;
    }
    return false;
  }

  /** Active le relief du snowpark (halfpipe + kickers) dans la physique du ski/snowboard. */
  private syncSnowparkGround(): void {
    if (!this.physics || !this.state) return;
    const s = this.state;
    const park =
      !this.special &&
      (inSnowpark(s.x, s.z, 16) ||
        this.activeActivity?.def.zoneId === 'snowpark-arolles' ||
        (this.disciplineId === 'snowboard' && zoneAt(s.x, s.z, 6)?.id === 'snowpark-arolles'));
    if (park === this.snowparkGround) return;
    this.snowparkGround = park;
    this.physics.setGroundOverride(park ? snowparkHeightAt : null);
    if (park && s.status === 'ready') s.y = snowparkHeightAt(s.x, s.z);
  }

  private syncAudioMixer(): void {
    const s = this.progress.data.settings;
    this.audio.setMixer({ master: s.audioMaster, music: s.musicVolume, ambience: s.ambienceVolume, sfx: s.sfxVolume });
  }

  private syncAudioScene(force = false): void {
    const s = this.state;
    const sp = this.special;
    let zone: 'station' | 'piste' | 'horspiste' | 'sommet' = 'piste';
    let surface: 'snow' | 'ice' | 'rock' | 'trail' | 'air' = 'snow';
    if (sp) {
      if (sp.kind === 'alpinism') {
        surface = 'rock';
        zone = 'sommet';
      } else if (sp.kind === 'iceskate') {
        surface = 'ice';
        zone = 'piste';
      } else if (sp.kind === 'mountainbike') {
        surface = 'trail';
        zone = 'horspiste';
      } else if (sp.kind === 'wingsuit' || sp.kind === 'paraglider') {
        surface = 'air';
        zone = 'horspiste';
      } else {
        surface = 'snow';
        zone = 'piste';
      }
    } else {
      const uiState = this.ui.getState();
      if (uiState === 'menu' || uiState === 'loading') {
        zone = 'station';
      } else {
        let nearStation = false;
        for (const st of this.domain.stations) {
          if (Math.hypot(s.x - st.x, s.z - st.z) < 55) nearStation = true;
        }
        if (nearStation) zone = 'station';
        else if (s.offTrail) zone = s.y > 760 ? 'sommet' : 'horspiste';
        else if (s.y > 800) zone = 'sommet';
        else zone = 'piste';
      }
    }
    const key = `${zone}|${surface}|${this.disciplineId}`;
    if (!force && key === this.audioSceneKey) return;
    this.audioSceneKey = key;
    this.audio.setScene({ zone, discipline: this.disciplineId, surface });
  }

  private checkMilestones(announce = true): MilestoneReport {
    const d = this.progress.data;
    const counts: MilestoneCounts = {
      trails: d.collection.trails.length,
      lifts: d.collection.lifts.length,
      summits: d.collection.summits.length,
      stations: d.collection.stations.length,
      zones: d.collection.zones.length,
      medals: this.progress.medalCount(),
    };
    const report = this.progress.checkCollectionRewards(counts);
    if (announce && report.milestones.length > 0) {
      const first = report.milestones[0];
      const more = report.milestones.length > 1 ? ` (+${report.milestones.length - 1})` : '';
      this.ui.showToast(`Collection : ${first.title}${more} · +${report.xpGained} XP`, 'good', 3000);
    }
    return report;
  }

  private syncStateFromSpecial(): void {
    const sp = this.special;
    if (!sp) return;
    const s = this.state;
    s.x = sp.x;
    s.y = sp.y;
    s.z = sp.z;
    s.yaw = sp.yaw;
    s.vx = sp.vx;
    s.vy = sp.vy;
    s.vz = sp.vz;
    s.speed = sp.speed;
    s.edge = 0;
    s.brakeAmount = 0;
    s.offTrail = false;
    const flying = sp.kind === 'wingsuit' || sp.kind === 'paraglider';
    if (sp.status === 'ready') s.status = 'ready';
    else if (sp.status === 'crashed' || sp.status === 'falling') s.status = 'crashed';
    else if (sp.status === 'landed' || sp.status === 'finished') s.status = 'finished';
    else s.status = flying ? 'airborne' : 'skiing';
  }

  private stepPlayingSpecial(dt: number, jumpPressed: boolean, steer: number, forward: number, brake: number): void {
    const sp = this.special;
    const zone = this.specialZone;
    if (!sp || !zone) return;
    if ((jumpPressed || this.pendingJump) && (sp.status === 'crashed' || sp.status === 'landed' || sp.status === 'finished') && !this.activeActivity) {
      this.pendingJump = false;
      this.recoverSpecial();
      return;
    }
    const input: SportInput = { steer, forward, brake, jump: jumpPressed || this.pendingJump };
    this.pendingJump = false;
    const act = this.activeActivity;
    const gates = act && !act.done ? act.gates : null;
    this.accumulator = Math.min(this.accumulator + dt, 0.1);
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < 8) {
      this.accumulator -= FIXED_STEP;
      steps++;
      const events = stepSport(sp, zone, input, FIXED_STEP, gates);
      for (const ev of events) this.handleSportEvent(ev);
      if (this.ui.getState() !== 'playing' || sp.status === 'falling' || sp.status === 'crashed' || sp.status === 'landed' || sp.status === 'finished') break;
    }
    if (this.ui.getState() !== 'playing') return;

    // Lecture du vol : signaler l'entrée dans un thermique qui porte.
    if (sp.kind === 'paraglider' && sp.status === 'active') {
      if (sp.thermal > 0.45 && !this.inThermal) {
        this.inThermal = true;
        this.ui.showToast(`Thermique ! ${sp.vy >= 0 ? '+' : ''}${sp.vy.toFixed(1)} m/s — spirale pour monter`, 'good', 2200);
      } else if (sp.thermal < 0.05) {
        this.inThermal = false;
      }
    }

    if (act && !act.done) {
      if (sp.status !== 'ready') {
        act.time += dt;
        act.maxSpeed = Math.max(act.maxSpeed, sp.speed * 3.6);
      }
      if (act.def.timeLimit > 0 && act.time >= act.def.timeLimit && sp.status === 'active') {
        this.finishActivity(false, 'Temps écoulé');
        return;
      }
    }

    this.syncStateFromSpecial();
    this.rig.update(dt, this.state, { steer });
    if (sp.kind === 'snowmobile') this.powder.emitSpray(this.state, steer, brake, dt);
    this.powder.update(dt);
    this.cameraRig.update(
      dt,
      this.state,
      sp.kind === 'paraglider'
        ? { steer, thermal: sp.thermal, vy: sp.vy, wind: Math.hypot(sp.windX, sp.windZ) }
        : undefined,
    );
    this.updateHud();
    this.updatePrompt();
    this.syncAudioScene();
    const flying = sp.kind === 'wingsuit' || sp.kind === 'paraglider';
    this.audio.update(sp.speed * 3.6, sp.iceSlide, brake, false, flying, sp.status === 'active');
  }

  private recoverSpecial(): void {
    const sp = this.special;
    const zone = this.specialZone;
    if (!sp || !zone) return;
    resetSportState(sp, zone);
    this.accumulator = 0;
    this.pendingJump = false;
    this.powder.reset();
    this.syncStateFromSpecial();
    this.cameraRig.snap(this.state, 'play');
    this.audio.onRecover();
    this.ui.showToast(`Retour au départ · ${zone.name}`, '', 1600);
    this.lastPrompt = '';
    this.updateHud();
    this.updatePrompt();
  }

  private handleSportEvent(ev: SportEvent): void {
    const sp = this.special;
    const zone = this.specialZone;
    if (!sp || !zone) return;
    const act = this.activeActivity;
    switch (ev.type) {
      case 'start': {
        this.ui.setPrompt('', false);
        break;
      }
      case 'ring': {
        this.audio.onRing();
        this.specialZones.setGateProgress(zone.id, sp.nextCheckpoint);
        if (act && !act.done) act.gatesPassed = sp.nextCheckpoint;
        const total = zone.rings?.length ?? 0;
        const suffix = sp.nextCheckpoint >= total ? ' — reste l’atterrissage' : '';
        this.ui.showToast(`Anneau ${ev.index + 1} / ${total}${suffix}`, 'good', 1300);
        break;
      }
      case 'gate': {
        this.audio.onGate();
        if (act && !act.done) this.onSpecialGate(sp, act);
        break;
      }
      case 'hold': {
        if (ev.index >= 0) {
          this.audio.onHold();
          this.specialZones.setGateProgress(zone.id, ev.index);
          if (act && !act.done) act.gatesPassed = ev.index;
        }
        break;
      }
      case 'slip': {
        this.audio.onRecover();
        this.shake(0.18);
        if (act && !act.done) act.gatesPassed = sp.climbIndex;
        this.ui.showToast('Chute amortie par la corde : deux prises perdues', 'warn', 2000);
        break;
      }
      case 'land': {
        this.onSpecialLand(sp, zone, ev);
        break;
      }
      case 'crash': {
        this.audio.onCrash();
        this.shake(0.62);
        if (act && !act.done) {
          const climb = sp.kind === 'alpinism';
          this.finishActivity(false, climb ? 'Chute de la paroi' : 'Chute à l’atterrissage');
        } else {
          this.ui.showToast('Chute ! Appuie sur Saut pour repartir', 'warn', 1800);
        }
        break;
      }
      case 'recover': {
        this.pendingJump = false;
        break;
      }
      case 'finish': {
        if (act && !act.done && act.def.kind === 'climb') {
          act.gatesPassed = zone.holds?.length ?? act.def.target;
          act.time = Math.max(act.time, sp.time);
          this.finishActivity(true);
        } else {
          this.ui.showToast('Sommet de la voie atteint !', 'good', 2100);
        }
        break;
      }
    }
  }

  private onSpecialGate(sp: SportState, act: ActiveActivity): void {
    const gates = act.gates;
    if (!gates || gates.length === 0) return;
    const def = act.def;
    if (def.kind === 'circuit') {
      if (sp.nextCheckpoint >= gates.length) {
        act.laps += 1;
        if (act.laps >= def.target) {
          act.gatesPassed = gates.length;
          act.time = sp.time;
          this.finishActivity(true);
          return;
        }
        sp.nextCheckpoint = 0;
        act.gatesPassed = 0;
        this.ui.showToast(`Tour ${act.laps} / ${def.target}`, 'good', 1400);
        this.specialZones.setGateProgress(act.gateKey, 0);
      } else {
        act.gatesPassed = sp.nextCheckpoint;
        this.specialZones.setGateProgress(act.gateKey, sp.nextCheckpoint);
      }
    } else {
      act.gatesPassed = sp.nextCheckpoint;
      this.specialZones.setGateProgress(act.gateKey, sp.nextCheckpoint);
      if (sp.nextCheckpoint >= gates.length) {
        act.time = sp.time;
        this.finishActivity(true);
      }
    }
  }

  private onSpecialLand(sp: SportState, zone: SportZone, ev: Extract<SportEvent, { type: 'land' }>): void {
    if (!ev.ok) return; // l'échec est traité par l'évènement crash
    this.audio.onLand(0.4);
    this.shake(0.08);
    this.ui.showToast(`Atterrissage réussi · précision ${Math.round(ev.accuracy * 100)} %`, 'good', 2000);
    const act = this.activeActivity;
    if (!act || act.done) return;
    if (act.def.kind === 'landing') {
      act.score = ev.accuracy;
      if (ev.accuracy >= act.def.thresholds.bronze) {
        act.time = sp.time;
        this.finishActivity(true);
      } else {
        this.finishActivity(false, 'Trop loin de la cible');
      }
    } else if (act.def.kind === 'rings') {
      const rings = zone.rings?.length ?? 0;
      if (sp.nextCheckpoint >= rings) {
        act.time = sp.time;
        this.finishActivity(true);
      } else {
        this.finishActivity(false, 'Anneaux manqués');
      }
    }
  }

  private tickSnowActivity(dt: number): void {
    const act = this.activeActivity;
    if (!act || act.done) return;
    const def = act.def;
    const s = this.state;
    if (s.status === 'crashed') return;
    act.time += dt;
    act.maxSpeed = Math.max(act.maxSpeed, s.speed * 3.6);
    if (def.kind === 'slalom' && act.gates && act.gates.length > 0) {
      while (act.gatesPassed < act.gates.length) {
        const g = act.gates[act.gatesPassed];
        if (Math.hypot(s.x - g.x, s.z - g.z) <= g.r + 2.4) {
          act.gatesPassed += 1;
          this.audio.onGate();
          this.ui.showToast(`Porte ${act.gatesPassed} / ${act.gates.length}`, 'good', 1100);
        } else break;
      }
      if (act.gatesPassed >= act.gates.length) {
        this.finishActivity(true);
        return;
      }
    }
    if (def.kind === 'speed') {
      act.score = act.maxSpeed;
      if (!act.speedReached && act.maxSpeed >= def.target) {
        act.speedReached = true;
        this.ui.showToast(`Objectif atteint : ${Math.round(act.maxSpeed)} km/h — continue pour la médaille !`, 'good', 2200);
      }
    }
    if (def.timeLimit > 0 && act.time >= def.timeLimit) {
      if (def.kind === 'speed') {
        const ok = act.maxSpeed >= def.target;
        act.score = act.maxSpeed;
        this.finishActivity(ok, ok ? undefined : 'Vitesse insuffisante');
      } else {
        this.finishActivity(false, 'Temps écoulé');
      }
    }
  }

  private finishActivity(success: boolean, reason?: string): void {
    const act = this.activeActivity;
    if (!act || act.done) return;
    act.done = true;
    const def = act.def;
    const sp = this.special;
    this.input.setActive(false);
    this.pendingJump = false;
    this.ui.setLiftPrompt(null);
    const time = Math.max(0.01, Math.max(act.time, sp && sp.status !== 'ready' ? sp.time : 0));
    const rawScore = def.kind === 'landing' ? act.score : def.kind === 'speed' ? act.maxSpeed : 0;

    const record = this.progress.activityRecord(def.id);
    let medal: Medal | null = null;
    let isRecord = false;
    let newMedal = false;
    let firstCompletion = false;
    let previousBest: number | null = null;
    let bestTime: number | null = record?.completed ? record.time : null;
    let bestScore: number | null = record?.completed ? record.score : null;
    const rewards: string[] = [];
    let series: SeriesObjective[] = [];
    let completedChallenges: string[] = [];

    if (success) {
      const report = this.progress.completeActivity(def, { time, score: rawScore, completed: true });
      medal = report.medal;
      isRecord = report.isRecord;
      newMedal = report.newMedal;
      firstCompletion = report.firstCompletion;
      previousBest = report.previousBest;
      bestTime = report.bestTime;
      bestScore = report.bestScore;
      series = report.seriesCompleted;
      completedChallenges = report.completed.map((c) => c.title);
      if (report.xpGained > 0) rewards.push(`+${report.xpGained} XP`);
      if (report.creditsGained > 0) rewards.push(`+${report.creditsGained} ◆`);
      if (report.levelAfter > report.levelBefore) rewards.push(`Niveau ${report.levelAfter} !`);
      for (const title of completedChallenges) rewards.push(`Défi : ${title}`);
      for (const s of series) rewards.push(`Série ${DISCIPLINES[s.discipline].short} : ${s.title}`);
      const ms = this.checkMilestones(false);
      for (const m of ms.milestones) rewards.push(`Collection : ${m.title}`);
    } else {
      rewards.push(`Objectif : ${def.objective}`);
    }

    this.ui.setFinishActivity({
      def,
      success,
      reason,
      time,
      score: rawScore,
      bestTime,
      bestScore,
      previousBest,
      medal,
      isRecord,
      newMedal,
      firstCompletion,
      rewards,
    });
    this.ui.setState('finished');
    this.audio.onFinish(success);
    this.audio.update(0, 0, 0, false, false, false);
    this.updateHud();
    this.lastFrame = performance.now();
  }

  private enterSpecialZone(zone: SportZone, announceDiscovery = true): void {
    const kind = zone.discipline;
    if (!isSpecialKind(kind)) return;
    this.leaveSpecial();
    this.specialZone = zone;
    this.special = createSportState(kind, zone);
    this.disciplineId = kind;
    this.tCursor = kind;
    this.physics.setDiscipline(kind);
    this.rig.setEquipment(DISCIPLINES[kind].equipment, this.progress.cosmeticState());
    this.ui.setPauseDiscipline(kind);
    this.rig.setSportMode(kind);
    this.cameraRig.setSport(kind);
    this.physics.setGroundOverride(null);
    this.snowparkGround = false;
    this.specialZones.setActive(zone.id);
    this.specialZones.setGateProgress(zone.id, 0);
    this.specialZones.setGateFocus(zone.id, null);
    this.pendingJump = false;
    this.accumulator = 0;
    this.powder.reset();
    this.lastPrompt = '';
    this.inThermal = false;
    this.syncStateFromSpecial();
    this.cameraRig.snap(this.state, 'play');
    this.syncAudioScene(true);
    const report = this.progress.discoverZone(zone.id);
    if (announceDiscovery) {
      if (report.xpGained > 0) this.handleProgress(report, `Zone découverte : ${zone.name} · +40 XP`);
      else this.checkMilestones();
    }
  }

  private leaveSpecial(): void {
    this.physics.setGroundOverride(null);
    this.snowparkGround = false;
    this.cameraRig?.setSport(null);
    if (!this.special && !this.specialZone) return;
    this.special = null;
    this.specialZone = null;
    this.accumulator = 0;
    this.specialZones?.setActive(null);
    this.rig.setSportMode(null);
  }

  private applyDiscipline(id: DisciplineId): void {
    this.disciplineId = id;
    this.tCursor = id;
    this.physics.setDiscipline(id);
    this.rig.setEquipment(DISCIPLINES[id].equipment, this.progress.cosmeticState());
    if (isSpecialKind(id)) this.rig.setSportMode(id);
    else this.rig.setSportMode(null);
    this.ui.setPauseDiscipline(id);
  }

  private resetSkierAt(x: number, z: number, yaw: number): void {
    const s = this.state;
    s.x = x;
    s.z = z;
    s.y = snowparkHeightAt(x, z);
    s.vx = 0;
    s.vy = 0;
    s.vz = 0;
    s.speed = 0;
    s.yaw = yaw;
    s.airTime = 0;
    s.airSpin = 0;
    s.trickTurns = 0;
    s.edge = 0;
    s.slip = 0;
    s.tuck = 0;
    s.brakeAmount = 0;
    s.offTrail = false;
    s.crashTime = 0;
    s.crashes = 0;
    s.slipTimer = 0;
    s.runTime = 0;
    s.maxSpeed = 0;
    s.finished = false;
    s.status = 'ready';
    this.pendingJump = false;
    this.accumulator = 0;
    this.distanceAccum = 0;
    this.trailTimer = 0;
    this.powder.reset();
    this.cameraRig.snap(s, 'play');
    this.rig.update(0.016, s, { steer: 0 });
  }

  /** Lance une activité : téléporte dans sa zone, met la bonne discipline et démarre le chrono. */
  startActivity(id: string): void {
    const def = ACTIVITY_BY_ID[id];
    if (!def) return;
    const uiState = this.ui.getState();
    if (uiState === 'loading') return;
    void this.audio.start();
    if (this.mapOpen) this.closeMap();
    this.ui.closePanels(true);
    if (uiState === 'menu') this.cameraRig.setContext('play', this.state);
    this.input.setActive(true);
    this.ridingLift = null;
    this.rig.root.visible = true;
    this.physics.setGroundOverride(null);
    this.snowparkGround = false;
    this.activeActivity = {
      def,
      time: 0,
      score: 0,
      gatesPassed: 0,
      laps: 0,
      tricks: 0,
      maxSpeed: 0,
      done: false,
      gates: null,
      gateKey: null,
      speedReached: false,
    };
    this.lastActivityId = id;
    const act = this.activeActivity;
    const zone = ZONE_BY_ID[def.zoneId] ?? null;

    if (zone && isSpecialDiscipline(def.discipline) && isSpecialKind(zone.discipline)) {
      this.enterSpecialZone(zone, false);
      if (def.kind === 'circuit') {
        act.gates = zone.gates ?? null;
        act.gateKey = zone.id;
      } else if (def.kind === 'slalom') {
        act.gates = zone.slalomGates ?? null;
        act.gateKey = `${zone.id}#slalom`;
      } else if (def.kind === 'rails') {
        const useRails = def.id === 'vtt-rails';
        act.gates = (useRails ? zone.rails : zone.gates) ?? null;
        act.gateKey = useRails ? `${zone.id}#rails` : zone.id;
      }
      if (act.gateKey) this.specialZones.setGateProgress(act.gateKey, 0);
      this.specialZones.setGateFocus(zone.id, def.kind === 'slalom' ? `${zone.id}#slalom` : act.gateKey);
      // Slalom : départ 9 m derrière la première porte, aligné sur la suivante.
      if (def.kind === 'slalom' && act.gates && act.gates.length > 1 && this.special) {
        const sp = this.special;
        const g0 = act.gates[0];
        const g1 = act.gates[1];
        const gyaw = Math.atan2(g1.x - g0.x, g1.z - g0.z);
        const bx = g0.x - Math.sin(gyaw) * 9;
        const bz = g0.z - Math.cos(gyaw) * 9;
        resetSportState(sp, zone);
        sp.x = bx;
        sp.z = bz;
        sp.yaw = gyaw;
        sp.y = sp.kind === 'iceskate' ? iceHeightAt(bx, bz) : heightAt(bx, bz);
        sp.nextCheckpoint = 0;
        this.syncStateFromSpecial();
        this.cameraRig.snap(this.state, 'play');
      }
    } else {
      this.leaveSpecial();
      this.applyDiscipline(def.discipline);
      if (zone && zone.id === 'snowpark-arolles') {
        this.currentTrail = this.domain.trailById[COMBE_ID];
        this.domainScene.setCurrentTrail(this.currentTrail);
        this.physics.setFinishEnabled(false);
        this.resetSkierAt(zone.start.x, zone.start.z, zone.start.yaw);
        this.syncSnowparkGround();
        this.specialZones.setActive(zone.id);
        this.specialZones.setGateFocus(zone.id, null);
        const zrep = this.progress.discoverZone(zone.id);
        if (zrep.xpGained > 0) this.handleProgress(zrep, `Zone découverte : ${zone.name} · +40 XP`);
      } else {
        const trail = (def.trailId ? this.domain.trailById[def.trailId] : null) ?? this.domain.trailById[COMBE_ID];
        this.currentTrail = trail;
        this.domainScene.setCurrentTrail(trail);
        this.physics.setFinishEnabled(trail.id === COMBE_ID);
        if (def.kind === 'slalom') {
          const gates = combeSlalomGates();
          act.gates = gates;
          const g0 = gates[0];
          const p = trailPointAt(trail, clamp(progressOnTrail(trail, g0.x, g0.z) - 0.035, 0.01, 0.9));
          this.resetSkierAt(p.x, p.z, p.yaw);
        } else {
          const p = trailPointAt(trail, 0.02);
          this.resetSkierAt(p.x, p.z, p.yaw);
        }
      }
    }
    this.ui.setLiftPrompt(null);
    this.ui.setState('playing');
    this.ui.setPrompt('', false);
    this.lastPrompt = '';
    this.ui.showToast(`Défi : ${def.name}`, 'good', 2000);
    this.syncAudioScene(true);
    this.lastFrame = performance.now();
    this.updateHud();
    this.updatePrompt();
  }

  restartActivity(): void {
    const id = this.activeActivity?.def.id ?? this.lastActivityId;
    if (!id) return;
    void this.audio.start();
    this.startActivity(id);
  }

  private updateSun(): void {
    const s = this.state;
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    const tx = Math.round((s.x + fx * 24) / 2) * 2;
    const tz = Math.round((s.z + fz * 24) / 2) * 2;
    this.sun.target.position.set(tx, s.y + 1, tz);
    this.sunDirVec.set(this.skyState.sunDir[0], this.skyState.sunDir[1], this.skyState.sunDir[2]);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDirVec, 280);
    this.sun.target.updateMatrixWorld();
  }

  // ── Pistes du domaine ─────────────────────────────────────────────────────

  private isOnDomainTrail(x: number, z: number): boolean {
    if (trailDistance(x, z) <= 0.5) return true;
    const hit = nearestTrail(this.domain, x, z, undefined, 12);
    return hit !== null && hit.distance <= trailHalfWidth(hit.trail);
  }

  private trackTrail(dt: number): void {
    this.trailTimer -= dt;
    if (this.trailTimer > 0) return;
    this.trailTimer = 0.2;
    const s = this.state;
    if (s.status !== 'skiing' && s.status !== 'airborne') return;

    if (this.currentTrail.id === COMBE_ID && trailDistance(s.x, s.z) <= WORLD.trailHalfWidth + 8) {
      this.physics.setFinishEnabled(true);
    }
    this.checkDiscoverables();

    const cur = this.currentTrail;
    const curHit = nearestTrail(this.domain, s.x, s.z, (t) => t.id === cur.id, 80);
    const curDist = curHit?.distance ?? Infinity;
    if (curDist > trailHalfWidth(cur) + 5) {
      const hit = trailAt(this.domain, s.x, s.z, 8);
      if (hit && hit.trail.id !== cur.id && hit.distance <= trailHalfWidth(hit.trail) + 1.5) {
        this.switchTrail(hit.trail, true);
      }
    }
  }

  private switchTrail(trail: Trail, auto: boolean): void {
    if (trail.id === this.currentTrail.id) return;
    this.currentTrail = trail;
    this.physics.setFinishEnabled(trail.id === COMBE_ID);
    this.domainScene.setCurrentTrail(trail);
    if (auto) {
      if (this.state.finished) {
        this.state.finished = false;
        this.state.status = 'skiing';
        this.state.runTime = 0;
        this.state.maxSpeed = 0;
        this.state.crashes = 0;
      }
      this.ui.showToast(`Piste : ${trail.name} · ${DIFFICULTIES[trail.difficulty].label}`, '', 1800);
    }
    const report = this.progress.discoverTrail(trail.id);
    if (report.newTrail) this.handleProgress(report, `Nouvelle piste : ${trail.name} · +30 XP`);
    else this.handleProgress(report);
  }

  private checkDiscoverables(): void {
    const s = this.state;
    if (this.gps && gpsDistance(this.gps, s.x, s.z) < 18) {
      const name = this.gps.name;
      this.clearGps();
      this.ui.showToast(`Destination atteinte : ${name}`, 'good', 1900);
    }
    for (const station of this.domain.stations) {
      if (Math.hypot(s.x - station.x, s.z - station.z) < 34) {
        if (!this.progress.data.collection.stations.includes(station.id)) {
          const r = this.progress.discoverStation(station.id);
          this.handleProgress(r, `Station découverte : ${station.villageName} · +50 XP`);
        }
      }
    }
    for (const summit of this.domain.summits) {
      if (Math.hypot(s.x - summit.x, s.z - summit.z) < 34) {
        if (!this.progress.data.collection.summits.includes(summit.id)) {
          const r = this.progress.discoverSummit(summit.id);
          this.handleProgress(r, `Sommet atteint : ${summit.name} · +80 XP`);
        }
      }
    }
    // Une piste n'est comptée qu'une fois réellement empruntée (piste courante).
    if (!this.progress.data.collection.trails.includes(this.currentTrail.id)) {
      const r = this.progress.discoverTrail(this.currentTrail.id);
      this.handleProgress(r, `Piste découverte : ${this.currentTrail.name} · +30 XP`);
    }
  }

  private checkTrailFinish(): void {
    if (this.currentTrail.id === COMBE_ID) return; // la physique gère l'arrivée de la Combe
    const s = this.state;
    if (s.finished || (s.status !== 'skiing' && s.status !== 'airborne')) return;
    const pts = this.currentTrail.points;
    const end = pts[pts.length - 1];
    if (Math.hypot(s.x - end.x, s.z - end.z) <= 15 && progressOnTrail(this.currentTrail, s.x, s.z) > 0.94) {
      s.finished = true;
      s.status = 'finished';
      this.finishRun({ type: 'finish', time: s.runTime, maxSpeed: s.maxSpeed, crashes: s.crashes });
    }
  }

  private handleProgress(report: ProgressReport, message?: string): void {
    if (report.xpGained > 0 || report.creditsGained > 0 || report.completed.length > 0) {
      if (this.checkMilestones()) return;
    }
    if (report.completed.length > 0) {
      const first = report.completed[0];
      const more = report.completed.length > 1 ? ` (+${report.completed.length - 1})` : '';
      this.ui.showToast(`Défi terminé : ${first.title}${more} · +${first.rewardXp} XP, +${first.rewardCredits} ◆`, 'good', 3000);
      return;
    }
    if (report.levelAfter > report.levelBefore) {
      this.ui.showToast(`Niveau ${report.levelAfter} atteint !`, 'good', 2300);
      return;
    }
    if (message && (report.xpGained > 0 || report.creditsGained > 0)) this.ui.showToast(message, '', 1900);
  }

  // ── Remontées ─────────────────────────────────────────────────────────────

  private liftRidePose(lift: Lift, t: number): { x: number; y: number; z: number; yaw: number } {
    const pt = liftPointAt(lift, t);
    const yaw = Math.atan2(lift.top.x - lift.base.x, lift.top.z - lift.base.z);
    if (lift.type === 'surface') {
      return { x: pt.x, y: heightAt(pt.x, pt.z) + 0.02, z: pt.z, yaw };
    }
    const nx = Math.cos(yaw) * 2.1;
    const nz = -Math.sin(yaw) * 2.1;
    return { x: pt.x + nx, y: pt.y - 0.25, z: pt.z + nz, yaw };
  }

  private boardLift(lift: Lift): void {
    if (this.ridingLift || this.ui.getState() !== 'playing') return;
    this.ridingLift = lift;
    this.liftT = 0;
    const s = this.state;
    s.status = 'skiing';
    s.vx = 0;
    s.vz = 0;
    s.vy = 0;
    s.speed = 0;
    s.airTime = 0;
    s.airSpin = 0;
    this.pendingJump = false;
    this.accumulator = 0;
    this.distanceAccum = 0;
    this.powder.reset();
    const p = this.liftRidePose(lift, 0);
    s.x = p.x;
    s.y = p.y;
    s.z = p.z;
    s.yaw = p.yaw;
    this.ui.setLiftPrompt(null);
    this.ui.showToast(`${lift.typeLabel} · ${lift.baseName} → ${lift.topName}`, 'good', 2300);
    this.audio.onJump();
    this.rig.root.visible = !(lift.type === 'gondola' || lift.type === 'cablecar');
  }

  private stepLiftRide(dt: number): void {
    const lift = this.ridingLift;
    if (!lift) return;
    this.liftT += dt / Math.max(5, lift.duration);
    if (this.liftT >= 1) {
      this.finishLiftRide();
      this.rig.update(dt, this.state, { steer: 0 });
      this.powder.update(dt);
      this.cameraRig.update(dt, this.state);
      return;
    }
    const p = this.liftRidePose(lift, this.liftT);
    const s = this.state;
    s.x = p.x;
    s.y = p.y;
    s.z = p.z;
    s.yaw = p.yaw;
    s.vx = 0;
    s.vz = 0;
    s.vy = 0;
    s.speed = 0;
    s.status = 'skiing';
    s.offTrail = false;
    s.edge = 0;
    s.brakeAmount = 0;
    s.tuck = 0;
    this.rig.root.visible = !(lift.type === 'gondola' || lift.type === 'cablecar');
    this.rig.update(dt, this.state, { steer: 0 });
    this.powder.update(dt);
    this.cameraRig.update(dt, this.state);
  }

  private finishLiftRide(): void {
    const lift = this.ridingLift;
    if (!lift) return;
    this.ridingLift = null;
    this.rig.root.visible = true;
    const yawDown = Math.atan2(lift.base.x - lift.top.x, lift.base.z - lift.top.z);
    const s = this.state;
    s.vx = 0;
    s.vz = 0;
    s.vy = 0;
    s.speed = 0;
    s.yaw = yawDown;
    s.status = 'skiing';
    s.airTime = 0;
    s.airSpin = 0;
    s.offTrail = false;
    s.edge = 0;
    s.slip = 0;
    this.cameraRig.snap(s, 'play');
    this.powder.reset();
    this.distanceAccum = 0;
    this.lastPrompt = '';
    const report = this.progress.addLiftRide(lift);
    this.handleProgress(report);
    this.ui.showToast(`Débarquement · ${lift.topName} — ${lift.name}`, 'good', 2100);
    // La caméra recule de ~10 m : on descend assez loin de la gare pour ne pas la traverser.
    const off = lift.type === 'surface' ? 9 : 16;
    const ex = lift.top.x + Math.sin(yawDown) * off;
    const ez = lift.top.z + Math.cos(yawDown) * off;
    s.x = ex;
    s.z = ez;
    s.y = heightAt(ex, ez);
    s.offTrail = false;
    this.cameraRig.snap(s, 'play');
    const hit = trailAt(this.domain, ex, ez, 30);
    if (hit && hit.trail.id !== this.currentTrail.id) {
      const served = lift.trailIds.includes(hit.trail.id);
      if (served || hit.distance <= trailHalfWidth(hit.trail) + 2) this.switchTrail(hit.trail, false);
    }
    this.checkDiscoverables();
  }

  private tryInteract(): void {
    if (this.ridingLift || this.ui.getState() !== 'playing') return;
    const near = nearestLiftBase(this.domain, this.state.x, this.state.z, 17);
    if (near) this.boardLift(near.lift);
    else this.ui.showToast('Approche-toi d’une gare de remontée', '', 1400);
  }

  // ── Évènements de physique ────────────────────────────────────────────────

  private shake(amount: number): void {
    if (this.progress.data.settings.cameraShake) this.cameraRig.addShake(amount);
  }

  private handleEvent(ev: PhysicsEvent): void {
    const s = this.state;
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    switch (ev.type) {
      case 'start': {
        this.ui.setPrompt('', false);
        break;
      }
      case 'jump': {
        this.audio.onJump();
        this.powder.burst(s.x, s.y + 0.06, s.z, 6, 1.15, fx, fz, 0.85);
        this.shake(0.06);
        break;
      }
      case 'trick': {
        this.audio.onTrick();
        const report = this.progress.addTrick();
        this.handleProgress(report);
        const act = this.activeActivity;
        if (act && !act.done && act.def.kind === 'tricks') {
          act.tricks += 1;
          act.gatesPassed = act.tricks;
          this.ui.showToast(`Figure ${act.tricks} / ${act.def.target}`, 'good', 1500);
          if (act.tricks >= act.def.target) {
            act.time = Math.max(act.time, s.runTime);
            this.finishActivity(true);
            return;
          }
        }
        const suffix = report.completed.length > 0 ? ` · Défi : ${report.completed[0].title}` : '';
        this.ui.showToast(`${ev.turns * 360}° !${suffix}`, 'good', 1900);
        break;
      }
      case 'land': {
        this.audio.onLand(ev.impact);
        this.rig.triggerLanding(ev.impact);
        this.shake(clamp(ev.impact / 48, 0.05, 0.34));
        this.powder.burst(
          s.x,
          s.y + 0.06,
          s.z,
          Math.min(30, 8 + Math.round(ev.impact * 1.9)),
          1.5 + ev.impact * 0.16,
          fx * 0.4,
          fz * 0.4,
          1.0,
        );
        if (ev.turns > 0) this.ui.showToast(`${ev.turns * 360}° atterri !`, 'good', 1800);
        else if (ev.airTime > 1.15) this.ui.showToast('Belle envolée !', 'good', 1500);
        break;
      }
      case 'crash': {
        this.audio.onCrash();
        this.shake(0.62);
        this.powder.burst(s.x, s.y + 0.12, s.z, 28, 2.5, 0, 0, 1.1);
        const msg = ev.cause === 'landing' ? 'Réception ratée !' : ev.cause === 'slip' ? 'Dérapage !' : 'Chute !';
        this.ui.showToast(msg, 'warn', 1400);
        break;
      }
      case 'recover': {
        this.audio.onRecover();
        this.pendingJump = false;
        this.shake(0.12);
        this.ui.setPrompt('', false);
        if (this.currentTrail.id !== COMBE_ID) {
          const p = trailPointAt(this.currentTrail, clamp(progressOnTrail(this.currentTrail, s.x, s.z), 0, 1));
          s.yaw = p.yaw;
        }
        break;
      }
      case 'finish': {
        this.finishRun(ev);
        break;
      }
      case 'reset': {
        this.pendingJump = false;
        this.powder.reset();
        if (this.currentTrail.id !== COMBE_ID) this.respawnOnCurrentTrail();
        this.cameraRig.snap(this.state, 'play');
        this.ui.showToast('Retour sur la piste', '', 1600);
        break;
      }
    }
  }

  private checkObstacles(): void {
    const s = this.state;
    if (s.speed < 1.2) return;
    const groundY = this.physics.groundAt(s.x, s.z);
    const aboveGround = s.y - groundY;
    if (aboveGround > 2.1) return;
    const hit = this.colliders.hit(s.x, s.z, 0.5);
    if (!hit) return;
    let dx = s.x - hit.x;
    let dz = s.z - hit.z;
    let len = Math.hypot(dx, dz);
    if (len < 1e-4) {
      dx = -Math.sin(s.yaw);
      dz = -Math.cos(s.yaw);
      len = 1;
    }
    const nx = dx / len;
    const nz = dz / len;
    const push = hit.r + 0.58;
    s.x = hit.x + nx * push;
    s.z = hit.z + nz * push;
    s.y = this.physics.groundAt(s.x, s.z);
    const side = Math.sign(s.vx * Math.cos(s.yaw) - s.vz * Math.sin(s.yaw)) || 1;
    s.vx = nx * 2.4;
    s.vz = nz * 2.4;
    s.speed = 2.4;
    const ev = this.physics.crashSkier(s, side, 'obstacle');
    if (ev) this.handleEvent(ev);
  }

  private finishRun(ev: Extract<PhysicsEvent, { type: 'finish' }>): void {
    const act = this.activeActivity;
    if (act && !act.done) {
      const def = act.def;
      if (def.kind === 'descent' && def.trailId === this.currentTrail.id && def.discipline === this.disciplineId) {
        act.time = ev.time;
        act.score = 0;
        this.finishActivity(true);
        return;
      }
      if (def.kind === 'speed') {
        act.time = ev.time;
        act.score = act.maxSpeed;
        const ok = act.maxSpeed >= def.target;
        this.finishActivity(ok, ok ? undefined : 'Vitesse insuffisante');
        return;
      }
      if (def.kind === 'slalom' && this.currentTrail.id === COMBE_ID) {
        this.finishActivity(false, 'Portes manquées');
        return;
      }
    }
    this.input.setActive(false);
    this.pendingJump = false;
    this.ridingLift = null;
    this.rig.root.visible = true;
    const trail = this.currentTrail;
    const report = this.progress.recordRun(
      {
        trailId: trail.id,
        trailName: trail.name,
        difficulty: trail.difficulty,
        time: ev.time,
        maxSpeed: ev.maxSpeed,
        crashes: ev.crashes,
      },
      { night: this.skyState.night > 0.5, storm: this.clock.weather === 'storm' },
    );
    this.ui.setFinishTrail(trail.name, trail.difficulty);
    const shownBest = report.isRecord ? ev.time : report.previousBest;
    this.ui.setFinishStats(ev.time, ev.maxSpeed, ev.crashes, shownBest, report.isRecord);
    const rewards: string[] = [`+${report.xpGained} XP`, `+${report.creditsGained} ◆`];
    if (report.levelAfter > report.levelBefore) rewards.push(`Niveau ${report.levelAfter} !`);
    if (report.completed.length > 0) rewards.push(...report.completed.map((c) => `Défi : ${c.title}`));
    this.ui.setFinishRewards(rewards);
    this.ui.setLiftPrompt(null);
    this.ui.setState('finished');
    this.audio.update(0, 0, 0, false, false, false);
    this.updateHud();
  }

  // ── HUD & invites ─────────────────────────────────────────────────────────

  private hudActivity(): HudData['activity'] {
    const act = this.activeActivity;
    if (!act) return null;
    const def = act.def;
    const sp = this.special;
    const zone = this.specialZone;
    let progressText = def.objective;
    let progress = 0;
    if (def.kind === 'descent') {
      progressText = 'Terminer la Combe du Chamois';
      progress = this.currentTrail.id === COMBE_ID ? trailProgress(this.state.z) : progressOnTrail(this.currentTrail, this.state.x, this.state.z);
    } else if (def.kind === 'slalom') {
      const total = act.gates?.length ?? def.target;
      progressText = `Portes ${act.gatesPassed} / ${total}`;
      progress = act.gatesPassed / Math.max(1, total);
    } else if (def.kind === 'speed') {
      progressText = `Vitesse max ${Math.round(act.maxSpeed)} / ${def.target} km/h`;
      progress = act.maxSpeed / Math.max(1, def.target);
    } else if (def.kind === 'tricks') {
      progressText = `Figures ${act.tricks} / ${def.target}`;
      progress = act.tricks / Math.max(1, def.target);
    } else if (def.kind === 'rings') {
      const total = zone?.rings?.length ?? def.target;
      const passed = sp?.nextCheckpoint ?? 0;
      progressText = passed >= total ? 'Anneaux OK — reste l’atterrissage' : `Anneaux ${passed} / ${total}`;
      progress = passed / Math.max(1, total);
    } else if (def.kind === 'landing') {
      progressText = 'Poser sur la cible';
      progress = sp && zone?.landing ? clamp(1 - Math.hypot(sp.x - zone.landing.x, sp.z - zone.landing.z) / Math.max(1, zone.landing.r), 0, 1) : 0;
    } else if (def.kind === 'circuit') {
      const gates = act.gates?.length ?? 8;
      const frac = sp ? Math.min(1, sp.nextCheckpoint / gates) : 0;
      progressText = `Tours ${act.laps} / ${def.target}`;
      progress = clamp((act.laps + frac) / Math.max(1, def.target), 0, 1);
    } else if (def.kind === 'rails') {
      progressText = `Checkpoints ${act.gatesPassed} / ${def.target}`;
      progress = act.gatesPassed / Math.max(1, def.target);
    } else if (def.kind === 'climb') {
      progressText = sp ? `Prises ${sp.climbIndex} / ${def.target}` : def.objective;
      progress = sp ? sp.climbIndex / Math.max(1, def.target) : 0;
    }
    const limit = def.timeLimit > 0 ? def.timeLimit - act.time : 0;
    return {
      name: def.name,
      icon: def.icon,
      progressText,
      timeText: def.timeLimit > 0 ? `${formatTime(Math.max(0, act.time))} / ${formatTime(def.timeLimit)}` : formatTime(act.time),
      progress: clamp(progress, 0, 1),
      urgent: def.timeLimit > 0 && limit <= 10,
    };
  }

  private updateHud(): void {
    if (this.special && this.specialZone) {
      const sp = this.special;
      const zone = this.specialZone;
      const spec = DISCIPLINES[this.disciplineId];
      const act = this.activeActivity;
      const hAct = this.hudActivity();
      const prog = act
        ? hAct?.progress ?? 0
        : zone.rings
          ? sp.nextCheckpoint / Math.max(1, zone.rings.length)
          : sp.climbIndex / Math.max(1, zone.holds?.length ?? 1);
      const gpsHud: HudGps | null = this.gps
        ? { name: this.gps.name, distance: gpsDistance(this.gps, sp.x, sp.z), relative: wrapAngle(gpsBearing(this.gps, sp.x, sp.z) - sp.yaw) }
        : null;
      const weather = WEATHERS[this.clock.weather];
      const temp = `${this.skyState.tempC < 0 ? '−' : ''}${Math.abs(this.skyState.tempC)} °C`;
      this.ui.updateHud({
        speedKmh: sp.speed * 3.6,
        timer: act && sp.status !== 'ready' ? act.time : sp.time,
        altitude: sp.y,
        progress: prog,
        offTrail: sp.thermal > 0.1,
        crashed: sp.status === 'crashed' || sp.status === 'falling',
        ready: sp.status === 'ready',
        trailName: act ? act.def.name : zone.name,
        difficultyLabel: act ? `DÉFI · ${spec.short}` : zone.short,
        badge: zone.icon,
        badgeClass: 'trail-badge-blue',
        disciplineShort: spec.short,
        disciplineIcon: spec.icon,
        weatherIcon: weather.icon,
        weatherShort: this.skyState.short,
        clock: formatGameTime(this.clock.minutes),
        tempLabel: temp,
        level: this.progress.level,
        xp: this.progress.data.xp,
        credits: this.progress.data.credits,
        gps: gpsHud,
        activity: hAct,
        wind:
          sp.kind === 'paraglider' && sp.status !== 'ready' && sp.status !== 'finished'
            ? {
                relative: wrapAngle(Math.atan2(sp.windX, sp.windZ) - sp.yaw),
                speedKmh: Math.hypot(sp.windX, sp.windZ) * 3.6,
                thermal: sp.thermal,
                climb: sp.vy,
              }
            : null,
      });
      this.ui.drawMinimap({ x: sp.x, z: sp.z, yaw: sp.yaw, speed: sp.speed });
      return;
    }
    const s = this.state;
    const trail = this.currentTrail;
    const info = DIFFICULTIES[trail.difficulty];
    const spec = DISCIPLINES[this.disciplineId];
    const park = this.snowparkGround && !this.ridingLift;
    const parkZone = park ? ZONES.find((z) => z.id === 'snowpark-arolles') : null;
    const hAct = this.hudActivity();
    const relevant = s.status === 'skiing' || s.status === 'airborne' || s.status === 'crashed' || this.ridingLift !== null;
    const prog = park ? hAct?.progress ?? 0 : trail.id === COMBE_ID ? trailProgress(s.z) : progressOnTrail(trail, s.x, s.z);
    const gpsHud: HudGps | null = this.gps
      ? {
          name: this.gps.name,
          distance: gpsDistance(this.gps, s.x, s.z),
          relative: wrapAngle(gpsBearing(this.gps, s.x, s.z) - s.yaw),
        }
      : null;
    const weather = WEATHERS[this.clock.weather];
    const temp = `${this.skyState.tempC < 0 ? '−' : ''}${Math.abs(this.skyState.tempC)} °C`;
    this.ui.updateHud({
      speedKmh: s.speed * 3.6,
      timer: this.activeActivity ? this.activeActivity.time : s.runTime,
      altitude: s.y,
      progress: prog,
      offTrail: relevant ? s.offTrail : false,
      crashed: s.status === 'crashed',
      ready: s.status === 'ready',
      trailName: park ? parkZone?.name ?? 'Snowpark des Arolles' : trail.name,
      difficultyLabel: park ? 'ZONE · SNOWPARK' : `PISTE ${info.short}`,
      badge: park ? spec.icon : info.badge,
      badgeClass: park ? 'trail-badge-blue' : info.cssClass,
      disciplineShort: spec.short,
      disciplineIcon: spec.icon,
      weatherIcon: weather.icon,
      weatherShort: this.skyState.short,
      clock: formatGameTime(this.clock.minutes),
      tempLabel: temp,
      level: this.progress.level,
      xp: this.progress.data.xp,
      credits: this.progress.data.credits,
      gps: gpsHud,
      activity: hAct,
    });
    this.ui.drawMinimap({ x: s.x, z: s.z, yaw: s.yaw, speed: s.speed });
  }

  private updatePrompt(): void {
    const s = this.state;
    if (this.special && this.specialZone) {
      const sp = this.special;
      const zone = this.specialZone;
      let text = '';
      let mode: 'ready' | 'crash' = 'ready';
      if (sp.status === 'falling') {
        text = sp.fallHard ? 'Chute ! Accroche-toi…' : 'La corde te retient…';
        mode = 'crash';
      } else if (sp.status === 'crashed') {
        text = 'Chute ! Appuie sur Saut pour repartir';
        mode = 'crash';
      } else if (sp.status === 'landed' || sp.status === 'finished') {
        text = 'Posé ! Appuie sur Saut ou Repli pour repartir';
      } else if (sp.status === 'ready') {
        const readyText: Record<SpecialKind, string> = {
          wingsuit: 'Pousse vers l’avant pour sauter dans le vide',
          paraglider: 'Pousse vers l’avant pour décoller',
          snowmobile: 'Pousse vers l’avant pour démarrer',
          mountainbike: 'Pédale vers l’avant pour t’élancer',
          iceskate: 'Pousse vers l’avant pour t’élancer sur la glace',
          alpinism: 'Pousse vers l’avant face à la paroi pour grimper',
        };
        text = readyText[sp.kind];
      } else if (sp.status === 'active') {
        if (sp.kind === 'alpinism') {
          const idx = Math.min(sp.climbIndex, (zone.holds?.length ?? 1) - 1);
          const sideWord = (side: number): string => (side < 0 ? 'gauche' : side > 0 ? 'droite' : 'centre');
          const primary = zone.holds?.[idx];
          const alt = zone.altHolds?.[idx];
          if (sp.stamina < 0.28) text = 'Endurance basse : freine pour te reposer';
          else if (primary && alt) {
            text = `${sideWord(primary.side)} (sûre) ou ${sideWord(alt.side)} (rapide) + avant · frein : repos`;
          } else if (primary) {
            text = `Prise à ${sideWord(primary.side)} + avant`;
          }
        } else if (sp.kind === 'wingsuit') {
          text = 'Avant : plonger · Frein : freiner · Vise les anneaux';
        } else if (sp.kind === 'paraglider') {
          text = sp.thermal > 0.15
            ? 'Thermique : spirale pour monter · Avant : accélérer · Frein : atterrir'
            : 'Vise un thermique (▲) et spirale pour monter · Frein : atterrir';
        } else if (sp.kind === 'iceskate') {
          text = 'Pousse pour accélérer · Frein pour l’arrêt hockey';
        } else {
          text = 'Suis les balises · Frein pour ralentir';
        }
      }
      if (text !== this.lastPrompt) {
        this.lastPrompt = text;
        this.ui.setPrompt(text, text !== '', mode);
      }
      this.ui.setLiftPrompt(null);
      return;
    }
    let text = '';
    let mode: 'ready' | 'crash' = 'ready';
    let liftButton: string | null = null;
    if (this.ridingLift) {
      const lift = this.ridingLift;
      const remaining = Math.max(0, Math.ceil((1 - this.liftT) * lift.duration));
      text = `${lift.typeLabel} · ${lift.name} — ${remaining} s`;
    } else if (s.status === 'crashed') {
      text = 'Chute ! Appuie sur Saut pour te relever';
      mode = 'crash';
    } else if (this.ui.getState() === 'playing') {
      const near = nearestLiftBase(this.domain, s.x, s.z, 17);
      const act = this.activeActivity;
      if (near) {
        text = `Monter · ${near.lift.name}`;
        liftButton = 'MONTER';
      } else if (act && !act.done && act.def.kind === 'tricks') {
        text = 'Prends de la vitesse, saute les kickers et fais un 360° avec le joystick en l’air';
      } else if (s.status === 'ready' && this.disciplineId === 'snowboard' && inSnowpark(s.x, s.z, 30)) {
        text = 'Snowpark : descends l’axe, saute les tremplins et enchaîne les figures';
      } else if (s.status === 'ready') {
        text = "Pousse vers l'avant pour t'élancer";
      }
    }
    if (text !== this.lastPrompt) {
      this.lastPrompt = text;
      this.ui.setPrompt(text, text !== '', mode);
    }
    this.ui.setLiftPrompt(liftButton);
  }

  // ── Carte, GPS, téléportation ─────────────────────────────────────────────

  openMap(): void {
    if (this.mapOpen) return;
    const st = this.ui.getState();
    if (st === 'loading') return;
    this.ui.closePanels(true);
    this.ui.closeSheet(true);
    this.mapOpen = true;
    this.input.setActive(false);
    this.pendingJump = false;
    this.ui.setLiftPrompt(null);
    this.mapView.setPlayer(this.state.x, this.state.z, this.state.yaw);
    this.mapView.setGps(this.gps);
    this.mapView.setDiscoveredZones([...this.progress.data.collection.zones]);
    this.mapView.open();
  }

  closeMap(): void {
    if (!this.mapOpen) return;
    this.mapOpen = false;
    this.mapView.close();
    if (this.ui.getState() === 'playing') {
      this.input.setActive(true);
      this.lastFrame = performance.now();
    }
  }

  setGps(poi: DomainPoi): void {
    this.gps = gpsFromPoi(poi);
    this.mapView.setGps(this.gps);
    this.ui.showToast(`GPS : ${this.gps.name}`, '', 1800);
  }

  clearGps(): void {
    this.gps = null;
    this.mapView.setGps(null);
  }

  private teleportFromMap(t: TeleportTarget): void {
    this.closeMap();
    const uiState = this.ui.getState();
    if (uiState === 'loading') return;
    void this.audio.start();
    if (uiState === 'menu') this.cameraRig.setContext('play', this.state);
    if (uiState === 'paused' || uiState === 'finished' || uiState === 'menu') this.ui.setState('playing');
    this.input.setActive(true);
    this.ridingLift = null;
    this.rig.root.visible = true;

    // Téléportation dans une zone dédiée (calque Zones de la carte).
    if (t.zoneId) {
      const zone = ZONE_BY_ID[t.zoneId];
      if (zone) {
        this.activeActivity = null;
        this.lastActivityId = null;
        this.physics.setGroundOverride(null);
        this.snowparkGround = false;
        this.gps = null;
        this.mapView.setGps(null);
        this.ui.setState('playing');
        this.input.setActive(true);
        if (isSpecialDiscipline(zone.discipline) && isSpecialKind(zone.discipline)) {
          this.enterSpecialZone(zone);
          this.ui.showToast(`Téléporté : ${zone.name}`, '', 1900);
        } else {
          this.leaveSpecial();
          this.applyDiscipline(zone.discipline);
          this.currentTrail = this.domain.trailById[COMBE_ID];
          this.domainScene.setCurrentTrail(this.currentTrail);
          this.physics.setFinishEnabled(false);
          this.resetSkierAt(zone.start.x, zone.start.z, zone.start.yaw);
          this.syncSnowparkGround();
          this.specialZones.setActive(zone.id);
          this.specialZones.setGateFocus(zone.id, null);
          const zrep = this.progress.discoverZone(zone.id);
          if (zrep.xpGained > 0) this.handleProgress(zrep, `Zone découverte : ${zone.name} · +40 XP`);
          else this.checkMilestones();
          this.ui.showToast(`Téléporté : ${zone.name}`, '', 1900);
        }
        this.syncAudioScene(true);
        this.lastFrame = performance.now();
        this.updateHud();
        this.updatePrompt();
        return;
      }
    }

    this.activeActivity = null;
    this.lastActivityId = null;
    this.leaveSpecial();
    if (isSpecialDiscipline(this.disciplineId)) this.applyDiscipline('alpine');
    const s = this.state;
    const trail: Trail | null = t.trailId ? this.domain.trailById[t.trailId] ?? null : null;
    let yaw = t.yaw ?? 0;
    if (trail) {
      this.currentTrail = trail;
      this.domainScene.setCurrentTrail(trail);
      if (t.yaw === undefined) yaw = trailPointAt(trail, t.progress ?? 0.02).yaw;
      this.physics.setFinishEnabled(trail.id === COMBE_ID);
    } else {
      this.physics.setFinishEnabled(false);
    }
    s.x = t.x;
    s.z = t.z;
    s.y = heightAt(s.x, s.z);
    s.vx = 0;
    s.vy = 0;
    s.vz = 0;
    s.speed = 0;
    s.yaw = yaw;
    s.airTime = 0;
    s.airSpin = 0;
    s.trickTurns = 0;
    s.edge = 0;
    s.slip = 0;
    s.tuck = 0;
    s.brakeAmount = 0;
    s.offTrail = false;
    s.crashTime = 0;
    s.crashes = 0;
    s.slipTimer = 0;
    s.runTime = 0;
    s.maxSpeed = 0;
    s.finished = false;
    s.status = 'ready';
    this.pendingJump = false;
    this.accumulator = 0;
    this.distanceAccum = 0;
    this.trailTimer = 0;
    this.powder.reset();
    this.cameraRig.snap(s, 'play');
    this.rig.update(0.016, s, { steer: 0 });
    this.ui.setLiftPrompt(null);
    this.ui.setState('playing');
    this.lastPrompt = "Pousse vers l'avant pour t'élancer";
    this.ui.setPrompt(this.lastPrompt, true, 'ready');
    this.ui.showToast(`Téléporté : ${t.label ?? trail?.name ?? 'domaine'}`, '', 1800);
    if (trail) {
      const report = this.progress.discoverTrail(trail.id);
      this.handleProgress(report, `Piste : ${trail.name} · +30 XP`);
    }
    this.checkDiscoverables();
    this.lastFrame = performance.now();
  }

  // ── Actions utilisateur (appelées par l'interface) ────────────────────────

  startRun(): void {
    if (this.ui.getState() !== 'menu') return;
    void this.audio.start();
    this.leaveSpecial();
    if (isSpecialDiscipline(this.disciplineId)) this.applyDiscipline('alpine');
    this.activeActivity = null;
    this.lastActivityId = null;
    this.resetToCombe(false);
    this.syncAudioScene(true);
    this.input.setActive(true);
    this.cameraRig.setContext('play', this.state);
    this.ui.setState('playing');
    this.ui.setPrompt("Pousse vers l'avant pour t'élancer", true, 'ready');
    this.lastPrompt = "Pousse vers l'avant pour t'élancer";
    this.audio.update(0, 0, 0, false, false, false);
    this.lastFrame = performance.now();
    const disc = this.progress.tryDiscipline(this.disciplineId);
    this.handleProgress(disc);
    const trailReport = this.progress.discoverTrail(COMBE_ID);
    if (trailReport.newTrail) this.handleProgress(trailReport, 'Piste découverte : Combe du Chamois · +30 XP');
  }

  resumeGame(): void {
    if (this.ui.getState() !== 'paused') return;
    void this.audio.start();
    this.input.setActive(true);
    this.pendingJump = false;
    this.accumulator = 0;
    this.lastFrame = performance.now();
    this.ui.setState('playing');
  }

  pauseGame(): void {
    if (this.ui.getState() !== 'playing' || this.mapOpen) return;
    this.input.setActive(false);
    this.pendingJump = false;
    this.ui.setPauseInfo(this.currentTrail.name, this.currentTrail.difficulty);
    this.ui.setPauseStats(this.state.runTime, this.state.maxSpeed, this.state.crashes);
    this.ui.setPauseDiscipline(this.disciplineId);
    this.ui.setPauseWeather(this.clock.weather);
    this.ui.setPauseClock(this.clock.minutes);
    this.ui.setState('paused');
    this.audio.update(0, 0, 0, false, false, false);
  }

  restartRun(): void {
    const st = this.ui.getState();
    if (st !== 'paused' && st !== 'finished' && st !== 'playing') return;
    void this.audio.start();
    if (this.activeActivity) {
      this.startActivity(this.activeActivity.def.id);
      return;
    }
    this.resetToCombe(true);
    this.input.setActive(true);
    this.ui.setState('playing');
    this.ui.setPrompt("Pousse vers l'avant pour t'élancer", true, 'ready');
    this.lastPrompt = "Pousse vers l'avant pour t'élancer";
    this.ui.showToast('Nouvelle descente', '', 1400);
    this.lastFrame = performance.now();
  }

  quitToMenu(): void {
    const st = this.ui.getState();
    if (st !== 'paused' && st !== 'finished') return;
    this.input.setActive(false);
    this.pendingJump = false;
    this.ridingLift = null;
    this.rig.root.visible = true;
    this.clearGps();
    this.powder.reset();
    this.activeActivity = null;
    this.lastActivityId = null;
    this.leaveSpecial();
    if (isSpecialDiscipline(this.disciplineId)) this.applyDiscipline('alpine');
    this.resetToCombe(false);
    this.lastPrompt = '';
    this.ui.setPrompt('', false);
    this.ui.setLiftPrompt(null);
    this.ui.setState('menu');
    this.cameraRig.setContext('menu', this.state);
    this.audio.update(0, 0, 0, false, false, false);
    this.lastFrame = performance.now();
  }

  continueFree(): void {
    if (this.ui.getState() !== 'finished') return;
    void this.audio.start();
    if (this.activeActivity) {
      this.activeActivity = null;
      if (this.special && this.specialZone) {
        resetSportState(this.special, this.specialZone);
        this.accumulator = 0;
        this.pendingJump = false;
        this.syncStateFromSpecial();
        this.cameraRig.snap(this.state, 'play');
        this.input.setActive(true);
        this.ui.setState('playing');
        this.ui.showToast('Balade libre dans la zone', '', 1900);
        this.lastPrompt = '';
        this.updateHud();
        this.updatePrompt();
        this.lastFrame = performance.now();
        return;
      }
    }
    const s = this.state;
    s.finished = true;
    s.status = 'skiing';
    s.y = heightAt(s.x, s.z);
    s.vy = 0;
    if (Math.hypot(s.vx, s.vz) < 2.4) {
      s.vx = Math.sin(s.yaw) * 3.2;
      s.vz = Math.cos(s.yaw) * 3.2;
    }
    this.pendingJump = false;
    this.accumulator = 0;
    this.input.setActive(true);
    this.cameraRig.snap(this.state, 'play');
    this.ui.setState('playing');
    this.ui.showToast('Balade libre — carte M pour changer de piste', '', 2200);
    this.lastFrame = performance.now();
  }

  cycleCamera(): void {
    const mode = this.cameraRig.cycleMode();
    this.ui.setCameraName(mode.name);
    if (this.ui.getState() === 'playing') this.ui.showToast(`Caméra : ${mode.name}`, '', 1500);
  }

  toggleSound(): void {
    this.soundOn = !this.soundOn;
    this.audio.setEnabled(this.soundOn);
    this.ui.setSoundEnabled(this.soundOn);
    this.saveSound();
    if (this.soundOn) void this.audio.start();
  }

  cycleDiscipline(): void {
    let blockedMsg = '';
    for (let i = 0; i < DISCIPLINE_ORDER.length; i++) {
      this.tCursor = nextDiscipline(this.tCursor);
      const cand = this.tCursor;
      if (isSpecialDiscipline(cand)) {
        const zone = zoneForDiscipline(cand);
        const ok = zone !== null && (this.specialZone?.id === zone.id || canUseDiscipline(cand, this.state.x, this.state.z));
        if (!ok) {
          if (!blockedMsg && zone) blockedMsg = `${DISCIPLINES[cand].icon} ${DISCIPLINES[cand].label} : zone dédiée « ${zone.name} » sur la carte (M)`;
          continue;
        }
      }
      this.setDiscipline(cand, !blockedMsg);
      if (blockedMsg) this.ui.showToast(blockedMsg, '', 2400);
      return;
    }
    if (blockedMsg) this.ui.showToast(blockedMsg, '', 2400);
  }

  setDiscipline(id: DisciplineId, announce = true): void {
    const spec = DISCIPLINES[id];
    if (isSpecialDiscipline(id)) {
      const zone = zoneForDiscipline(id);
      if (!zone || !isSpecialKind(zone.discipline)) {
        this.ui.showToast(`${spec.icon} ${spec.label} : aucune zone dédiée`, '', 2200);
        return;
      }
      const usable = this.specialZone?.id === zone.id || canUseDiscipline(id, this.state.x, this.state.z);
      if (!usable) {
        this.ui.showToast(`${spec.icon} ${spec.label} : zone dédiée « ${zone.name} » sur la carte (M)`, '', 2600);
        return;
      }
      if (this.activeActivity && !this.activeActivity.done) this.activeActivity = null;
      this.enterSpecialZone(zone);
      this.cameraRig.snap(this.state, 'play');
      if (announce) this.ui.showToast(`${spec.icon} ${spec.label} sélectionné`, '', 1600);
      if (this.ui.getState() === 'playing') {
        this.updateHud();
        this.updatePrompt();
      }
      return;
    }
    const wasSpecial = this.special !== null;
    this.activeActivity = null;
    this.leaveSpecial();
    this.applyDiscipline(id);
    if (wasSpecial) {
      this.resetToCombe(false);
      this.cameraRig.snap(this.state, 'play');
      this.lastPrompt = '';
    }
    if (announce) this.ui.showToast(`${spec.icon} ${spec.label} sélectionné`, '', 1600);
    const report = this.progress.tryDiscipline(id);
    this.handleProgress(report);
    if (this.ui.getState() === 'playing') this.updateHud();
  }

  private applyCosmetics(): void {
    this.rig.setEquipment(DISCIPLINES[this.disciplineId].equipment, this.progress.cosmeticState());
  }

  handleTouchJump(): void {
    if (this.ui.getState() === 'playing') this.input.press('jump');
  }

  handleTouchRecover(): void {
    if (this.ui.getState() !== 'playing') return;
    if (this.special) {
      if ((this.special.status === 'crashed' || this.special.status === 'landed' || this.special.status === 'finished') && !this.activeActivity) this.recoverSpecial();
      return;
    }
    if (this.state.status === 'crashed') this.input.press('jump');
    else this.input.press('reset');
  }

  handleTouchInteract(): void {
    if (this.ui.getState() === 'playing') this.input.press('interact');
  }

  handleJoystick(x: number, y: number): void {
    this.input.setJoystick(x, y);
  }

  // ── Profil, réglages ──────────────────────────────────────────────────────

  openProgress(): void {
    if (this.mapOpen) return;
    this.ui.showProgress(this.progress, this.domain);
  }

  openSettings(): void {
    if (this.mapOpen) return;
    this.ui.showSettings(this.progress, this.qualityForced);
  }

  setSettingQuality(preset: GraphicsPreset): void {
    this.progress.updateSettings({ quality: preset });
    this.applyQualityTier();
    this.ui.renderSettings(this.progress, this.qualityForced);
    const label = preset === 'auto' ? 'Automatique' : preset === 'low' ? 'Faible' : preset === 'medium' ? 'Moyen' : 'Élevé';
    this.ui.showToast(`Qualité graphique : ${label}`, '', 1800);
  }

  setSettingSensitivity(value: number): void {
    this.progress.updateSettings({ sensitivity: value });
    this.ui.renderSettings(this.progress, this.qualityForced);
  }

  setSettingVolume(key: 'audioMaster' | 'musicVolume' | 'ambienceVolume' | 'sfxVolume', value: number): void {
    this.progress.updateSettings({ [key]: value });
    this.syncAudioMixer();
    this.ui.renderSettings(this.progress, this.qualityForced);
  }

  toggleSetting(key: 'joystickRight' | 'cameraShake' | 'showHints'): void {
    const next = !this.progress.data.settings[key];
    this.progress.updateSettings({ [key]: next });
    this.ui.renderSettings(this.progress, this.qualityForced);
  }

  buyUnlock(id: string): void {
    if (!this.progress.buyUnlock(id)) return;
    this.ui.refreshProgress(this.progress, this.domain);
    this.applyCosmetics();
    const def = UNLOCKS.find((u) => u.id === id);
    this.ui.showToast(`Débloqué : ${def?.name ?? id}`, 'good', 2000);
  }

  resetSave(): void {
    this.progress.resetProgress();
    this.activeActivity = null;
    this.lastActivityId = null;
    this.leaveSpecial();
    this.applyDiscipline('alpine');
    this.applyCosmetics();
    this.syncAudioMixer();
    this.mapView.setDiscoveredZones([]);
    this.ui.refreshProgress(this.progress, this.domain);
    this.ui.renderSettings(this.progress, this.qualityForced);
    this.ui.setPauseDiscipline('alpine');
    this.currentTrail = this.domain.trailById[COMBE_ID];
    this.domainScene.setCurrentTrail(this.currentTrail);
    this.physics.setFinishEnabled(true);
    restartRun(this.state);
    this.ridingLift = null;
    this.rig.root.visible = true;
    this.clearGps();
    this.cameraRig.snap(this.state, 'play');
    this.ui.setPauseInfo(this.currentTrail.name, this.currentTrail.difficulty);
    this.ui.setPauseStats(0, 0, 0);
    this.ui.showToast('Progression réinitialisée', '', 1800);
  }

  selectWeather(kind: WeatherKind): void {
    setWeather(this.clock, kind);
    this.onWeatherChanged(false);
    this.updateEnvironment(0.016);
    this.ui.setPauseWeather(kind);
    this.ui.setMenuConditions(this.skyState.short, this.skyState.tempC, this.clock.minutes);
  }

  setGameTime(minutes: number): void {
    setClockMinutes(this.clock, minutes);
    this.ui.setPauseClock(this.clock.minutes);
    this.updateEnvironment(0.016);
    this.ui.setMenuConditions(this.skyState.short, this.skyState.tempC, this.clock.minutes);
  }

  // ── Réinitialisation de piste ─────────────────────────────────────────────

  /** Replace le joueur au départ de la Combe du Chamois (piste signature). */
  private resetToCombe(announce: boolean): void {
    this.ridingLift = null;
    this.rig.root.visible = true;
    this.activeActivity = null;
    this.lastActivityId = null;
    this.physics.setGroundOverride(null);
    this.snowparkGround = false;
    this.cameraRig.setSport(null);
    this.currentTrail = this.domain.trailById[COMBE_ID];
    this.domainScene.setCurrentTrail(this.currentTrail);
    this.physics.setFinishEnabled(true);
    restartRun(this.state);
    this.pendingJump = false;
    this.accumulator = 0;
    this.powder.reset();
    this.lastPrompt = '';
    this.distanceAccum = 0;
    this.trailTimer = 0;
    this.cameraRig.snap(this.state, 'play');
    if (announce) {
      const report = this.progress.discoverTrail(COMBE_ID);
      if (report.newTrail) this.handleProgress(report, `Nouvelle piste : Combe du Chamois · +30 XP`);
    }
  }

  private respawnOnCurrentTrail(): void {
    const s = this.state;
    if (this.currentTrail.id === COMBE_ID) {
      respawnOnTrail(s, this.physics.world);
      return;
    }
    const p = clamp(progressOnTrail(this.currentTrail, s.x, s.z), 0.02, 0.95);
    const pt = trailPointAt(this.currentTrail, p);
    s.x = pt.x;
    s.z = pt.z;
    s.y = heightAt(pt.x, pt.z);
    s.vx = 0;
    s.vy = 0;
    s.vz = 0;
    s.speed = 0;
    s.yaw = pt.yaw;
    s.status = 'skiing';
    s.airTime = 0;
    s.airSpin = 0;
    s.trickTurns = 0;
    s.crashTime = 0;
    s.slipTimer = 0;
    s.slip = 0;
    s.brakeAmount = 0;
    s.offTrail = false;
  }

  private manualReset(): void {
    const s = this.state;
    if (s.status === 'ready' || this.ui.getState() !== 'playing') return;
    if (this.special) {
      this.recoverSpecial();
      return;
    }
    const wasCrashed = s.status === 'crashed';
    this.respawnOnCurrentTrail();
    this.pendingJump = false;
    this.accumulator = 0;
    this.powder.reset();
    this.cameraRig.snap(s, 'play');
    this.ui.showToast(wasCrashed ? 'Relevé sur la piste' : 'Repli sur la piste', '', 1500);
    if (wasCrashed) this.audio.onRecover();
  }

  private readonly onResize = (): void => {
    if (!this.renderer || !this.cameraRig || !this.postfx) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = this.currentDpr();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.cameraRig.setAspect(w / h);
    this.postfx.setSize(w, h, dpr);
  };

  private readonly onVisibility = (): void => {
    if (document.hidden && this.ui.getState() === 'playing' && !this.mapOpen) this.pauseGame();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'F3') {
      e.preventDefault();
      this.perfPanel?.toggle();
    }
  };

  /** Statistiques du panneau F3 : images/s, temps d'image, appels, triangles, mémoires. */
  private updatePerfPanel(rawDt: number): void {
    if (!this.perfPanel) return;
    if (rawDt > 0 && rawDt < 3) {
      this.dbgFrames += 1;
      this.dbgTime += rawDt;
    }
    const now = performance.now();
    if (now - this.lastPerfUpdate < 400) return;
    if (this.dbgFrames > 0 && this.dbgTime > 0) {
      this.dbgFps = this.dbgFrames / this.dbgTime;
      this.dbgMs = (this.dbgTime / this.dbgFrames) * 1000;
    }
    this.dbgFrames = 0;
    this.dbgTime = 0;
    this.lastPerfUpdate = now;
    const info = this.renderer.info;
    this.perfPanel.update({
      fps: this.dbgFps,
      ms: this.dbgMs,
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      width: this.renderer.domElement.width,
      height: this.renderer.domElement.height,
      tier: this.tier,
      builtZones: this.specialZones?.builtCount() ?? 0,
    });
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pointerdown', this.unlockAudio, { capture: true });
    window.removeEventListener('touchstart', this.unlockAudio, { capture: true });
    window.removeEventListener('touchend', this.unlockAudio, { capture: true });
    window.removeEventListener('keydown', this.unlockAudio, { capture: true });
    this.renderer?.dispose();
  }
}
