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
import { DISCIPLINES, nextDiscipline, type DisciplineId } from './disciplines';
import { Progression, UNLOCKS, type GraphicsPreset, type ProgressReport, type QualityTier } from './progression';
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
import type { GameUI, HudGps } from '../ui/ui';
import { MapView, type TeleportTarget } from '../ui/map';
import { AudioEngine } from '../audio/audio';
import { CameraRig } from '../render/camera';
import { SkyDome } from '../render/sky';
import { createPlayableTerrain, createDistantRanges, type TerrainRender } from '../render/terrainMesh';
import { createVegetation } from '../render/vegetation';
import { createResort } from '../render/resort';
import { createDomainScene, type DomainScene } from '../render/domainScene';
import { WeatherFx } from '../render/weatherFx';
import { SkierRig } from '../render/skierRig';
import { PowderSystem } from '../render/powder';
import { createEnvironmentMap, createSnowBumpTexture } from '../render/textures';
import { createPostFX, type PostFX } from '../render/postfx';

const FIXED_STEP = 1 / 120;
const SOUND_KEY = 'alpine.valmont.sound';
const COMBE_ID = 'combe-du-chamois';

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
  private postfx!: PostFX;
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private rig!: SkierRig;
  private domain!: DomainData;
  private domainScene!: DomainScene;
  private weatherFx!: WeatherFx;
  private mapView!: MapView;
  private resortUpdate: (time: number) => void = () => {};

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

  private worldTime = 0;
  private accumulator = 0;
  private pendingJump = false;
  private lastFrame = 0;
  private disposed = false;
  private soundOn = true;
  private lastPrompt = '';
  private distanceAccum = 0;
  private trailTimer = 0;

  constructor(private readonly ui: GameUI) {}

  // ── Initialisation ────────────────────────────────────────────────────────

  async init(): Promise<void> {
    const loader = (value: number, text: string): void => this.ui.setLoader(value, text);

    loader(0.05, 'Chargement des polices…');
    await Promise.race([document.fonts.ready, delay(1000)]);
    await nextFrame();

    this.loadPrefs();
    this.resolveQuality();
    loader(0.13, 'Allumage de la lumière…');
    this.setupRenderer();
    await nextFrame();

    loader(0.24, 'Sculpture du relief…');
    this.terrain = createPlayableTerrain(createSnowBumpTexture(this.renderer.capabilities.getMaxAnisotropy()), this.lowPower);
    this.scene.add(this.terrain.mesh);
    this.scene.add(createDistantRanges());
    await nextFrame();

    loader(0.42, 'Tracé des 260 pistes…');
    this.domain = getDomain();
    const clearance = makeTrailClearance(this.domain, 4.6);
    loader(0.5, 'Plantation des sapins…');
    const vegetation = createVegetation(this.layout, this.lowPower, clearance);
    this.scene.add(vegetation.group);
    this.colliders.addAll(vegetation.colliders);
    await nextFrame();

    loader(0.66, 'Construction du domaine…');
    const resort = createResort(this.layout, this.lowPower);
    this.scene.add(resort.group);
    this.colliders.addAll(resort.colliders);
    this.resortUpdate = resort.update;
    await nextFrame();

    loader(0.76, 'Villages, remontées et balisage…');
    this.domainScene = createDomainScene(this.domain, this.lowPower);
    this.scene.add(this.domainScene.group);
    this.colliders.addAll(this.domainScene.colliders);
    this.weatherFx = new WeatherFx(this.lowPower);
    this.scene.add(this.weatherFx.points);
    await nextFrame();

    loader(0.85, 'Habillage du skieur…');
    this.rig = new SkierRig();
    this.scene.add(this.rig.root);
    this.scene.add(this.powder.points);

    this.currentTrail = this.domain.trailById[COMBE_ID];
    this.disciplineId = this.progress.data.lastDiscipline;
    this.physics.setDiscipline(this.disciplineId);
    this.physics.setConditions(weatherModifiers(this.clock.weather));
    this.physics.setTrailProbe((x, z) => this.isOnDomainTrail(x, z));
    this.physics.setFinishEnabled(true);
    this.rig.setEquipment(DISCIPLINES[this.disciplineId].equipment, this.progress.cosmeticState());
    this.domainScene.setCurrentTrail(this.currentTrail);

    this.ui.setSoundEnabled(this.soundOn);
    this.audio.setEnabled(this.soundOn);
    this.ui.setCameraName(this.cameraRig.mode.name);
    this.ui.setMenuDistance(trailLength());
    this.ui.renderSettings(this.progress, this.qualityForced);
    this.ui.setPauseWeather(this.clock.weather);
    this.ui.setPauseDiscipline(this.disciplineId);
    this.ui.setPauseClock(this.clock.minutes);

    this.mapView = new MapView(this.domain, {
      onTeleport: (target) => this.teleportFromMap(target),
      onSetGps: (poi) => this.setGps(poi),
      onClearGps: () => this.clearGps(),
      onClose: () => this.closeMap(),
    });
    this.onWeatherChanged(false);
    await nextFrame();

    loader(0.92, 'Réglage de l’image…');
    this.postfx = createPostFX(this.renderer, this.scene, this.cameraRig.camera, this.lowPower);
    this.postfx.setSize(window.innerWidth, window.innerHeight, this.currentDpr());

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);

    // Première image (menu) avant de retirer le voile de chargement.
    this.updateEnvironment(0.016);
    this.rig.update(0.016, this.state, { steer: 0 });
    this.resortUpdate(0);
    this.domainScene.update(0, this.skyState.night);
    this.cameraRig.update(0.016, this.state);
    this.sky.update(this.cameraRig.camera.position, 0);
    this.terrain.update(0);
    this.updateSun();
    this.weatherFx.update(0.016, this.cameraRig.camera.position);
    this.ui.setMenuConditions(this.skyState.short, this.skyState.tempC, this.clock.minutes);
    this.postfx.render(0.016);

    loader(1, 'Bienvenue à Valmont');
    await nextFrame();
    this.ui.setState('menu');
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
    const max = this.tier === 'low' ? 1 : this.tier === 'medium' ? 1.25 : 1.5;
    return Math.min(window.devicePixelRatio || 1, max);
  }

  private applyQualityTier(): void {
    this.resolveQuality();
    if (!this.renderer || !this.cameraRig) return;
    const dpr = this.currentDpr();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.cameraRig.setAspect(window.innerWidth / window.innerHeight);
    this.postfx?.setSize(window.innerWidth, window.innerHeight, dpr);
    if (this.sun) {
      const size = this.tier === 'high' ? 2048 : 1024;
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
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
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
    this.sun.castShadow = true;
    const shadowSize = this.tier === 'high' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    const ext = this.lowPower ? 66 : 92;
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
    if (!Number.isFinite(dt) || dt < 0) dt = 1 / 60;
    dt = Math.min(dt, 0.05);

    const stateUi = this.ui.getState();
    if (stateUi === 'paused') {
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
    }

    this.resortUpdate(this.worldTime);
    this.domainScene.update(this.worldTime, this.skyState.night);
    this.sky.update(this.cameraRig.camera.position, this.worldTime);
    this.terrain.update(this.worldTime);
    this.updateSun();
    this.powder.setProjectionScale(this.renderer.domElement.height, this.cameraRig.camera.projectionMatrix.elements[5]);
    this.ui.setMenuConditions(this.skyState.short, this.skyState.tempC, this.clock.minutes);
    this.renderer.info.reset();
    this.postfx.render(dt);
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

    // ── Trajet en remontée : la physique est suspendue, le joueur suit le câble.
    if (this.ridingLift) {
      this.stepLiftRide(dt);
      if (this.ui.getState() !== 'playing') return;
      this.updateHud();
      this.updatePrompt();
      this.audio.update(2.5, 0, 0, false, false, false);
      return;
    }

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
        if (this.ui.getState() === 'playing') {
          this.trackTrail(dt);
          this.checkTrailFinish();
        }
      }
    }

    if (this.ui.getState() !== 'playing') return;
    if (this.ridingLift) return;

    const activeSteer = this.state.status === 'crashed' ? 0 : steer;
    this.rig.update(dt, this.state, { steer: activeSteer });
    this.powder.emitSpray(this.state, activeSteer, brake, dt);
    this.powder.update(dt);
    this.cameraRig.update(dt, this.state);
    this.updateHud();
    this.updatePrompt();
    this.audio.update(
      this.state.speed * 3.6,
      this.state.edge,
      this.state.brakeAmount,
      this.state.offTrail,
      this.state.status === 'airborne',
      this.state.status === 'skiing' || this.state.status === 'airborne',
    );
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
    const aboveGround = s.y - heightAt(s.x, s.z);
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
    s.y = heightAt(s.x, s.z);
    const side = Math.sign(s.vx * Math.cos(s.yaw) - s.vz * Math.sin(s.yaw)) || 1;
    s.vx = nx * 2.4;
    s.vz = nz * 2.4;
    s.speed = 2.4;
    const ev = this.physics.crashSkier(s, side, 'obstacle');
    if (ev) this.handleEvent(ev);
  }

  private finishRun(ev: Extract<PhysicsEvent, { type: 'finish' }>): void {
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

  private updateHud(): void {
    const s = this.state;
    const trail = this.currentTrail;
    const info = DIFFICULTIES[trail.difficulty];
    const spec = DISCIPLINES[this.disciplineId];
    const relevant = s.status === 'skiing' || s.status === 'airborne' || s.status === 'crashed' || this.ridingLift !== null;
    const prog = trail.id === COMBE_ID ? trailProgress(s.z) : progressOnTrail(trail, s.x, s.z);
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
      timer: s.runTime,
      altitude: s.y,
      progress: prog,
      offTrail: relevant ? s.offTrail : false,
      crashed: s.status === 'crashed',
      ready: s.status === 'ready',
      trailName: trail.name,
      difficultyLabel: `PISTE ${info.short}`,
      badge: info.badge,
      badgeClass: info.cssClass,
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
    });
    this.ui.drawMinimap({ x: s.x, z: s.z, yaw: s.yaw, speed: s.speed });
  }

  private updatePrompt(): void {
    const s = this.state;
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
      if (near) {
        text = `Monter · ${near.lift.name}`;
        liftButton = 'MONTER';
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
    this.resetToCombe(false);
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
    this.setDiscipline(nextDiscipline(this.disciplineId));
  }

  setDiscipline(id: DisciplineId, announce = true): void {
    this.disciplineId = id;
    this.physics.setDiscipline(id);
    const spec = DISCIPLINES[id];
    this.rig.setEquipment(spec.equipment, this.progress.cosmeticState());
    this.ui.setPauseDiscipline(id);
    const report = this.progress.tryDiscipline(id);
    if (announce) this.ui.showToast(`${spec.icon} ${spec.label} sélectionné`, '', 1600);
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
    this.disciplineId = 'alpine';
    this.physics.setDiscipline('alpine');
    this.applyCosmetics();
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

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.renderer?.dispose();
  }
}
