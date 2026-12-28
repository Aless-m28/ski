/** Chef d'orchestre du jeu : rendu, physique, caméra, HUD, audio, états et records. */
import * as THREE from 'three';
import { TRAIL, clamp, heightAt, trailDistance, trailLength, trailProgress } from './terrain';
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
import type { GameUI } from '../ui/ui';
import { AudioEngine } from '../audio/audio';
import { CameraRig } from '../render/camera';
import { SkyDome, SUN_DIRECTION, FOG_COLOR } from '../render/sky';
import { createPlayableTerrain, createDistantRanges, type TerrainRender } from '../render/terrainMesh';
import { createVegetation } from '../render/vegetation';
import { createResort } from '../render/resort';
import { SkierRig } from '../render/skierRig';
import { PowderSystem } from '../render/powder';
import { createEnvironmentMap, createSnowBumpTexture } from '../render/textures';
import { createPostFX, type PostFX } from '../render/postfx';

const FIXED_STEP = 1 / 120;
const BEST_TIME_KEY = 'alpine.valmont.best';
const SOUND_KEY = 'alpine.valmont.sound';

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private cameraRig!: CameraRig;
  private sky!: SkyDome;
  private terrain!: TerrainRender;
  private postfx!: PostFX;
  private sun!: THREE.DirectionalLight;
  private rig!: SkierRig;
  private resortUpdate: (time: number) => void = () => {};

  private lowPower = false;
  private worldTime = 0;
  private accumulator = 0;
  private pendingJump = false;
  private lastFrame = 0;
  private disposed = false;
  private bestTime: number | null = null;
  private soundOn = true;
  private lastPrompt = '';

  constructor(private readonly ui: GameUI) {}

  // ── Initialisation ────────────────────────────────────────────────────────

  async init(): Promise<void> {
    const loader = (value: number, text: string): void => this.ui.setLoader(value, text);

    loader(0.05, 'Chargement des polices…');
    await Promise.race([document.fonts.ready, delay(1000)]);
    await nextFrame();

    this.lowPower = detectLowPower();
    loader(0.13, 'Allumage de la lumière…');
    this.setupRenderer();
    await nextFrame();

    loader(0.24, 'Sculpture du relief…');
    this.terrain = createPlayableTerrain(createSnowBumpTexture(this.renderer.capabilities.getMaxAnisotropy()), this.lowPower);
    this.scene.add(this.terrain.mesh);
    this.scene.add(createDistantRanges());
    await nextFrame();

    loader(0.48, 'Plantation des sapins…');
    const vegetation = createVegetation(this.layout, this.lowPower);
    this.scene.add(vegetation.group);
    this.colliders.addAll(vegetation.colliders);
    await nextFrame();

    loader(0.64, 'Construction du domaine…');
    const resort = createResort(this.layout, this.lowPower);
    this.scene.add(resort.group);
    this.colliders.addAll(resort.colliders);
    this.resortUpdate = resort.update;
    await nextFrame();

    loader(0.8, 'Habillage du skieur…');
    this.rig = new SkierRig();
    this.scene.add(this.rig.root);
    this.scene.add(this.powder.points);
    this.loadPrefs();
    this.ui.setSoundEnabled(this.soundOn);
    this.audio.setEnabled(this.soundOn);
    this.ui.setCameraName(this.cameraRig.mode.name);
    this.ui.setMenuDistance(trailLength());
    await nextFrame();

    loader(0.92, 'Réglage de l’image…');
    this.postfx = createPostFX(this.renderer, this.scene, this.cameraRig.camera, this.lowPower);
    this.postfx.setSize(window.innerWidth, window.innerHeight, this.currentDpr());

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);

    // Première image (menu) avant de retirer le voile de chargement.
    this.rig.update(0.016, this.state, { steer: 0 });
    this.resortUpdate(0);
    this.cameraRig.update(0.016, this.state);
    this.sky.update(this.cameraRig.camera.position, 0);
    this.terrain.update(0);
    this.updateSun();
    this.postfx.render(0.016);

    loader(1, 'Bienvenue à Valmont');
    await nextFrame();
    this.ui.setState('menu');
    this.lastFrame = performance.now();
    requestAnimationFrame(this.loop);
  }

  private currentDpr(): number {
    const max = this.lowPower ? 1 : 1.5;
    return Math.min(window.devicePixelRatio || 1, max);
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
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, 0.00026);
    this.scene.environment = createEnvironmentMap(renderer);
    this.scene.environmentIntensity = 0.46;

    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight);

    this.sky = new SkyDome();
    this.scene.add(this.sky.mesh);

    const hemi = new THREE.HemisphereLight('#c2deff', '#7f8a9b', 0.9);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight('#ffeed6', 2.75);
    this.sun.castShadow = true;
    const shadowSize = this.lowPower ? 1024 : 2048;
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

  // ── Préférences & record ──────────────────────────────────────────────────

  private loadPrefs(): void {
    try {
      const raw = window.localStorage.getItem(BEST_TIME_KEY);
      const best = raw !== null ? Number(raw) : NaN;
      if (Number.isFinite(best) && best > 5) this.bestTime = best;
      if (window.localStorage.getItem(SOUND_KEY) === 'off') this.soundOn = false;
    } catch {
      /* stockage indisponible */
    }
  }

  private saveBest(): void {
    try {
      if (this.bestTime !== null) window.localStorage.setItem(BEST_TIME_KEY, this.bestTime.toFixed(2));
    } catch {
      /* ignore */
    }
  }

  private saveSound(): void {
    try {
      window.localStorage.setItem(SOUND_KEY, this.soundOn ? 'on' : 'off');
    } catch {
      /* ignore */
    }
  }

  // ── Boucle principale ─────────────────────────────────────────────────────

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    requestAnimationFrame(this.loop);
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

    if (stateUi === 'playing') {
      this.stepPlaying(dt);
    } else {
      // Menu et arrivée : la montagne reste vivante derrière l'interface.
      const steer = 0;
      this.rig.update(dt, this.state, { steer });
      this.cameraRig.update(dt, this.state);
      this.powder.update(dt);
      this.audio.update(0, 0, 0, false, false, false);
    }

    this.resortUpdate(this.worldTime);
    this.sky.update(this.cameraRig.camera.position, this.worldTime);
    this.terrain.update(this.worldTime);
    this.updateSun();
    this.powder.setProjectionScale(this.renderer.domElement.height, this.cameraRig.camera.projectionMatrix.elements[5]);
    this.renderer.info.reset();
    this.postfx.render(dt);
  };

  private stepPlaying(dt: number): void {
    const frame = this.input.sample();
    if (frame.pause) {
      this.pauseGame();
      return;
    }
    if (frame.camera) this.cycleCamera();
    if (frame.reset) this.manualReset();
    if (this.ui.getState() !== 'playing') return;

    if (frame.jump) this.pendingJump = true;

    this.accumulator = Math.min(this.accumulator + dt, 0.1);
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < 8 && this.state.status !== 'finished') {
      const input: PhysicsInput = {
        steer: frame.steer,
        forward: frame.forward,
        brake: frame.brake,
        jump: this.pendingJump,
      };
      this.pendingJump = false;
      this.accumulator -= FIXED_STEP;
      steps++;
      const events = this.physics.step(this.state, input, FIXED_STEP);
      for (const ev of events) this.handleEvent(ev);
      if (this.ui.getState() !== 'playing') break;
    }

    if (this.ui.getState() === 'playing' && (this.state.status === 'skiing' || this.state.status === 'airborne')) {
      this.checkObstacles();
    }

    const activeSteer = this.state.status === 'crashed' ? 0 : frame.steer;
    this.rig.update(dt, this.state, { steer: activeSteer });
    if (this.ui.getState() === 'playing') {
      this.powder.emitSpray(this.state, activeSteer, frame.brake, dt);
    }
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
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN_DIRECTION, 280);
    this.sun.target.updateMatrixWorld();
  }

  // ── Évènements de physique ────────────────────────────────────────────────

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
        this.cameraRig.addShake(0.06);
        break;
      }
      case 'trick': {
        this.audio.onTrick();
        this.ui.showToast(`${ev.turns * 360}° !`, 'good', 1600);
        break;
      }
      case 'land': {
        this.audio.onLand(ev.impact);
        this.rig.triggerLanding(ev.impact);
        this.cameraRig.addShake(clamp(ev.impact / 48, 0.05, 0.34));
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
        this.cameraRig.addShake(0.62);
        this.powder.burst(s.x, s.y + 0.12, s.z, 28, 2.5, 0, 0, 1.1);
        const msg = ev.cause === 'landing' ? 'Réception ratée !' : ev.cause === 'slip' ? 'Dérapage !' : 'Chute !';
        this.ui.showToast(msg, 'warn', 1400);
        break;
      }
      case 'recover': {
        this.audio.onRecover();
        this.pendingJump = false;
        this.cameraRig.addShake(0.12);
        this.ui.setPrompt('', false);
        break;
      }
      case 'finish': {
        this.finishRun(ev);
        break;
      }
      case 'reset': {
        this.pendingJump = false;
        this.powder.reset();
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
    const previous = this.bestTime;
    const isRecord = previous === null || ev.time < previous - 0.05;
    const shownBest = isRecord ? ev.time : previous;
    if (isRecord) {
      this.bestTime = ev.time;
      this.saveBest();
    }
    this.ui.setFinishStats(ev.time, ev.maxSpeed, ev.crashes, shownBest, isRecord);
    this.ui.setState('finished');
    this.audio.update(0, 0, 0, false, false, false);
    this.updateHud();
  }

  // ── HUD & invites ─────────────────────────────────────────────────────────

  private updateHud(): void {
    const s = this.state;
    const onTrailRelevant = s.status === 'skiing' || s.status === 'airborne' || s.status === 'crashed';
    this.ui.updateHud({
      speedKmh: s.speed * 3.6,
      timer: s.runTime,
      altitude: s.y,
      progress: trailProgress(s.z),
      offTrail: onTrailRelevant ? s.offTrail : trailDistance(s.x, s.z) > 0.5,
      crashed: s.status === 'crashed',
      ready: s.status === 'ready',
      trailName: TRAIL.name,
      difficultyLabel: `PISTE ${TRAIL.difficulty.toUpperCase()}`,
      badge: 'B',
      badgeClass: 'trail-badge-blue',
    });
    this.ui.drawMinimap({ x: s.x, z: s.z, yaw: s.yaw, speed: s.speed });
  }

  private updatePrompt(): void {
    const s = this.state;
    let text = '';
    let mode: 'ready' | 'crash' = 'ready';
    if (s.status === 'ready') text = "Pousse vers l'avant pour t'élancer";
    else if (s.status === 'crashed') {
      text = 'Chute ! Appuie sur Saut pour te relever';
      mode = 'crash';
    }
    if (text !== this.lastPrompt) {
      this.lastPrompt = text;
      this.ui.setPrompt(text, text !== '', mode);
    }
  }

  // ── Actions utilisateur (appelées par l'interface) ────────────────────────

  startRun(): void {
    if (this.ui.getState() !== 'menu') return;
    void this.audio.start();
    restartRun(this.state);
    this.pendingJump = false;
    this.accumulator = 0;
    this.powder.reset();
    this.lastPrompt = '';
    this.input.setActive(true);
    this.cameraRig.setContext('play', this.state);
    this.ui.setState('playing');
    this.ui.setPrompt("Pousse vers l'avant pour t'élancer", true, 'ready');
    this.lastPrompt = "Pousse vers l'avant pour t'élancer";
    this.audio.update(0, 0, 0, false, false, false);
    this.lastFrame = performance.now();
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
    if (this.ui.getState() !== 'playing') return;
    this.input.setActive(false);
    this.pendingJump = false;
    this.ui.setPauseStats(this.state.runTime, this.state.maxSpeed, this.state.crashes);
    this.ui.setState('paused');
    this.audio.update(0, 0, 0, false, false, false);
  }

  restartRun(): void {
    const st = this.ui.getState();
    if (st !== 'paused' && st !== 'finished' && st !== 'playing') return;
    void this.audio.start();
    restartRun(this.state);
    this.pendingJump = false;
    this.accumulator = 0;
    this.powder.reset();
    this.lastPrompt = '';
    this.cameraRig.snap(this.state, 'play');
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
    this.powder.reset();
    restartRun(this.state);
    this.lastPrompt = '';
    this.ui.setPrompt('', false);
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
    this.ui.showToast('Balade libre — R pour revenir sur la piste', '', 2200);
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

  handleTouchJump(): void {
    if (this.ui.getState() === 'playing') this.input.press('jump');
  }

  handleTouchRecover(): void {
    if (this.ui.getState() !== 'playing') return;
    if (this.state.status === 'crashed') this.input.press('jump');
    else this.input.press('reset');
  }

  handleJoystick(x: number, y: number): void {
    this.input.setJoystick(x, y);
  }

  private manualReset(): void {
    const s = this.state;
    if (s.status === 'ready' || this.ui.getState() !== 'playing') return;
    const wasCrashed = s.status === 'crashed';
    respawnOnTrail(s, this.physics.world);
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
    if (document.hidden && this.ui.getState() === 'playing') this.pauseGame();
  };

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.renderer?.dispose();
  }
}
