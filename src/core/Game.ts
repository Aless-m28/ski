import * as THREE from 'three';
import { Heightfield, type BuildingSite, type SpawnPoint } from '../world/Heightfield';
import { Biome } from '../world/Biome';
import { WorldProps, type BuildingDef } from '../world/WorldProps';
import { TerrainStreamer } from '../world/TerrainStreamer';
import { MASSIFS, WORLD } from '../world/WorldConfig';
import { SkiPhysics, createSkiState, PHYS, type SkiInput, type SkiState } from '../physics/SkiPhysics';
import { Input } from '../input/Input';
import { Sky } from '../render/Sky';
import { createSnowTexture } from '../render/Textures';
import { createBuildings } from '../render/Buildings';
import { SkierView } from '../render/SkierView';
import { CameraRig } from '../render/CameraRig';
import { SnowSpray } from '../render/Particles';
import { Hud } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { MapView } from '../ui/MapView';
import { CAMERA_MODES, QUALITY_PRESETS, Settings, type CameraMode, type QualityName } from './Settings';
import { clamp, damp } from '../world/Random';

type Phase = 'loading' | 'start' | 'playing' | 'menu' | 'map';

interface Checkpoint {
  x: number;
  z: number;
  yaw: number;
  name: string;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element manquant : #${id}`);
  return e as T;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Orchestrateur du jeu : monde, streaming, physique, rendu, entrees et interface.
 * Cycle de vie : chargement -> accueil -> jeu <-> menu / carte.
 */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly hf = new Heightfield();
  private readonly biome = new Biome(this.hf);
  private readonly props: WorldProps;
  private readonly streamer: TerrainStreamer;
  private readonly sky: Sky;
  private readonly settings = new Settings();
  private readonly input: Input;
  private readonly hud = new Hud();
  private readonly menu: Menu;
  private readonly map: MapView;
  private readonly rig: CameraRig;
  private readonly skier: SkierView;
  private readonly spray: SnowSpray;
  private readonly physics: SkiPhysics;
  private readonly state: SkiState = createSkiState();

  private spawn: SpawnPoint | null = null;
  private sites: BuildingSite[] = [];
  private buildingDefs: BuildingDef[] = [];
  private checkpoint: Checkpoint | null = null;
  private nearBuilding: BuildingDef | null = null;

  private phase: Phase = 'loading';
  private mapReturn: 'playing' | 'menu' | 'start' = 'playing';
  private last = 0;
  private elapsed = 0;
  private acc = 0;
  private hudTimer = 0;
  private frameMs = 16;
  private fps = 60;
  private wasLocked = false;
  private steer = 0;
  private pendingJump = false;
  private frames = 0;

  private readonly loadingEl = byId('loading');
  private readonly loadingFill = byId('loading-fill');
  private readonly loadingText = byId('loading-text');
  private readonly startEl = byId('start');
  private readonly startInfo = byId('start-info');

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(0xbfd6ee);

    // Monde procedural.
    const snowTex = createSnowTexture();
    this.props = new WorldProps(this.hf, this.biome);
    this.streamer = new TerrainStreamer(this.scene, this.hf, this.biome, this.props, snowTex, QUALITY_PRESETS[this.settings.data.quality].stream);
    this.sky = new Sky(this.scene);
    this.sky.sun.shadow.mapSize.set(2048, 2048);

    // Skieur, camera, particules, physique.
    this.rig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight), this.hf);
    this.rig.sensitivity = this.settings.data.sensitivity;
    this.skier = new SkierView(this.scene, this.hf);
    this.spray = new SnowSpray(this.scene);
    this.physics = new SkiPhysics(this.hf, (x, z, y, r) => this.props.probe(x, z, y, r));

    // Entrees et interface.
    this.input = new Input(canvas);
    this.menu = new Menu({
      onResume: () => this.closeMenu(),
      onCamera: (m) => this.setCamera(m),
      onQuality: (q) => this.setQuality(q),
      onSensitivity: (v) => {
        this.settings.data.sensitivity = v;
        this.rig.sensitivity = v;
        this.settings.save();
      },
      onCheckpoint: () => {
        this.closeMenu(false);
        this.useCheckpoint();
      },
      onRestart: () => {
        this.closeMenu(false);
        this.restart();
      },
      onMap: () => {
        this.menu.close();
        this.openMap('menu');
      },
    });
    this.map = new MapView(this.hf, () => this.closeMap());

    byId('btn-start').addEventListener('click', () => this.startGame());
    byId('btn-start-map').addEventListener('click', () => this.openMap('start'));
    canvas.addEventListener('click', () => {
      if (this.phase === 'playing' && !this.input.locked) this.requestLock();
    });
    window.addEventListener('resize', () => this.onResize());

    this.onResize();
    this.applyQuality(this.settings.data.quality, false);
    this.menu.setState(this.settings.data.camera, this.settings.data.quality, this.settings.data.sensitivity, null);
  }

  // ------------------------------------------------------------------ boot

  async boot(): Promise<void> {
    const steps: Array<[string, () => void]> = [
      [
        'Analyse des massifs…',
        () => {
          this.spawn = this.hf.findSpawn();
        },
      ],
      [
        'Recherche des refuges…',
        () => {
          this.sites = this.hf.findBuildingSites(4);
        },
      ],
      [
        'Construction des refuges…',
        () => {
          const { group, defs } = createBuildings(this.sites);
          this.scene.add(group);
          this.buildingDefs = defs;
          this.props.setBuildings(defs);
        },
      ],
      [
        'Taille des premières pentes…',
        () => this.streamer.preload(this.spawn!.x, this.spawn!.z, 400),
      ],
      [
        'Extension du domaine…',
        () => this.streamer.preload(this.spawn!.x, this.spawn!.z, 900),
      ],
      [
        'Derniers raccords…',
        () => this.streamer.preload(this.spawn!.x, this.spawn!.z, 1500),
      ],
    ];
    for (let i = 0; i < steps.length; i++) {
      this.loadingText.textContent = steps[i][0];
      this.loadingFill.style.width = `${Math.round(((i + 0.4) / steps.length) * 100)}%`;
      await nextFrame();
      await nextFrame();
      steps[i][1]();
    }
    this.loadingFill.style.width = '100%';
    this.loadingText.textContent = 'Prêt.';
    await nextFrame();

    const sp = this.spawn!;
    this.resetSkierTo(sp.x, sp.z, sp.yaw);
    // Camera cinematique pour l'ecran d'accueil.
    this.rig.setMode('cinematic');
    this.rig.update(this.state, 0.016, 0);
    this.skier.update(this.state, 0.016, false, false);

    const slope = (this.hf.slopeAngle(sp.x, sp.z) * 180) / Math.PI;
    this.startInfo.textContent = `${sp.massif} · ${Math.round(sp.altitude).toLocaleString('fr-FR')} m · pente ${slope.toFixed(0)}° · domaine de ${WORLD.size / 1000} km · ${MASSIFS.length} massifs`;

    this.loadingEl.classList.add('hidden');
    this.startEl.classList.remove('hidden');
    this.phase = 'start';
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------------ boucle

  private readonly loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const dtRaw = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(dtRaw, 0, 0.1);
    this.elapsed += dt;
    if (dtRaw > 0 && dtRaw < 0.5) this.frameMs += (dtRaw * 1000 - this.frameMs) * 0.06;
    this.fps = 1000 / Math.max(1, this.frameMs);
    this.frames++;
    this.step(dt, now / 1000);
    this.renderer.render(this.scene, this.rig.camera);
  };

  private step(dt: number, time: number): void {
    if (this.phase === 'loading') return;

    // Raccourcis globaux.
    if (this.input.consumePressed('Tab')) {
      if (this.phase === 'playing') this.openMenu();
      else if (this.phase === 'menu') this.closeMenu();
    }
    if (this.input.consumePressed('KeyM')) {
      if (this.phase === 'map') this.closeMap();
      else if (this.phase === 'playing') this.openMap('playing');
      else if (this.phase === 'menu') {
        this.menu.close();
        this.openMap('menu');
      }
    }
    if (this.input.consumePressed('Escape')) {
      if (this.phase === 'map') this.closeMap();
      else if (this.phase === 'menu') this.closeMenu();
      else if (this.phase === 'playing') this.openMenu();
    }

    if (this.phase === 'playing' && this.input.consumePressed('KeyC')) {
      const idx = CAMERA_MODES.findIndex((c) => c.id === this.rig.mode);
      this.setCamera(CAMERA_MODES[(idx + 1) % CAMERA_MODES.length].id);
    }

    if (this.phase === 'playing') {
      // Perte de capture de souris (Echap) : ouverture du menu.
      if (this.input.locked) this.wasLocked = true;
      else if (this.wasLocked) {
        this.wasLocked = false;
        this.openMenu();
      }
    }

    if (this.phase === 'start') {
      // Apercu : camera cinematique autour du skieur.
      this.rig.update(this.state, dt, time);
      this.skier.update(this.state, dt, false, false);
      this.updateWorldStreaming();
      return;
    }

    if (this.phase !== 'playing') return;

    // ------------------------------------------------------------- entree
    if (this.input.consumePressed('Space')) this.pendingJump = true;
    const left = this.input.isDown('KeyA') || this.input.isDown('ArrowLeft');
    const right = this.input.isDown('KeyD') || this.input.isDown('ArrowRight');
    const brake = this.input.isDown('ControlLeft') || this.input.isDown('ControlRight') || this.input.isDown('KeyX');
    this.steer = damp(this.steer, (right ? 1 : 0) - (left ? 1 : 0), 11, dt);
    const skiInput: SkiInput = {
      steer: this.steer,
      push: !brake && (this.input.isDown('KeyW') || this.input.isDown('ArrowUp')),
      drift: this.input.isDown('KeyS') || this.input.isDown('ArrowDown'),
      tuck: this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight'),
      brake,
      jump: this.input.isDown('Space') || this.pendingJump,
      recover: this.input.isDown('KeyR'),
    };

    // ------------------------------------------------------------ physique
    this.acc += dt;
    const fixed = PHYS.fixedDt;
    let n = 0;
    while (this.acc >= fixed && n < 12) {
      const snow = this.biome.snowAt(this.state.pos.x, this.state.pos.z);
      this.physics.step(this.state, skiInput, fixed, snow);
      this.acc -= fixed;
      n++;
    }
    if (n >= 12) this.acc = 0;
    this.pendingJump = false;

    // --------------------------------------------------------- interaction
    this.nearBuilding = this.props.nearestBuilding(this.state.pos.x, this.state.pos.z, 12);
    if (this.input.consumePressed('KeyE')) {
      if (this.nearBuilding) this.setCheckpoint(this.nearBuilding);
      else this.hud.toast('Aucun refuge à proximité');
    }

    // -------------------------------------------------------------- camera
    const mouse = this.input.consumeMouse();
    if (mouse.dx !== 0 || mouse.dy !== 0) this.rig.addMouse(mouse.dx, mouse.dy);
    const wheel = this.input.consumeWheel();
    if (wheel !== 0) this.rig.addZoom(wheel);
    this.rig.update(this.state, dt, time);
    this.skier.update(this.state, dt, skiInput.brake, skiInput.tuck);
    this.spray.update(this.state, skiInput.brake, dt, this.hf);
    this.updateWorldStreaming();

    // ---------------------------------------------------------------- HUD
    this.hudTimer += dt;
    if (this.hudTimer >= 0.08) {
      this.hudTimer = 0;
      let hint = '';
      if (this.state.mode === 'crashed') hint = 'R — Se relever';
      else if (this.nearBuilding) hint = `E — Définir « ${this.nearBuilding.name} » comme point de reprise`;
      else if (this.state.mode === 'ski' && this.state.speed < 1.4) hint = 'W — Pousser avec les bâtons pour démarrer';
      this.hud.update(this.state, {
        massif: `${this.hf.massifNameAt(this.state.pos.x, this.state.pos.z)} · ${Math.round(this.fps)} i/s`,
        camera: this.rig.mode,
        hint,
        checkpointName: this.checkpoint?.name ?? null,
      });
      this.map.updateMarker({
        x: this.state.pos.x,
        z: this.state.pos.z,
        yaw: this.state.yaw,
        altitude: this.state.pos.y,
        massif: this.hf.massifNameAt(this.state.pos.x, this.state.pos.z),
      });
    }
  }

  private updateWorldStreaming(): void {
    const cam = this.rig.camera;
    this.streamer.update(cam.position.x, cam.position.z, this.elapsed);
    this.sky.update(cam, this.state.pos.x, this.state.pos.y, this.state.pos.z);
  }

  // ---------------------------------------------------------------- actions

  private resetSkierTo(x: number, z: number, yaw: number): void {
    this.physics.place(this.state, x, z, yaw);
    this.acc = 0;
    this.steer = 0;
    this.pendingJump = false;
    this.spray.reset();
  }

  private startGame(): void {
    if (this.phase !== 'start') return;
    this.startEl.classList.add('hidden');
    this.hud.show();
    this.phase = 'playing';
    this.input.mouseActive = true;
    this.input.flush();
    this.wasLocked = false;
    this.applyCamera(this.settings.data.camera);
    this.input.requestPointerLock();
    this.hud.toast('ZQSD pour diriger · Espace pour sauter · Tab pour le menu', 4200);
  }

  private requestLock(): void {
    this.wasLocked = false;
    this.input.requestPointerLock();
  }

  private openMenu(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'menu';
    this.input.mouseActive = false;
    this.input.exitPointerLock();
    this.wasLocked = false;
    this.input.flush();
    this.menu.setState(this.settings.data.camera, this.settings.data.quality, this.settings.data.sensitivity, this.checkpoint?.name ?? null);
    this.menu.open();
  }

  private closeMenu(relock = true): void {
    if (this.phase !== 'menu') return;
    this.menu.close();
    this.phase = 'playing';
    this.hud.show();
    this.input.mouseActive = true;
    this.input.flush();
    if (relock) this.requestLock();
  }

  private openMap(from: 'playing' | 'menu' | 'start'): void {
    this.mapReturn = from;
    this.input.mouseActive = false;
    this.input.exitPointerLock();
    this.wasLocked = false;
    this.input.flush();
    this.hud.hide();
    this.phase = 'map';
    this.map.open();
    this.map.updateMarker({
      x: this.state.pos.x,
      z: this.state.pos.z,
      yaw: this.state.yaw,
      altitude: this.state.pos.y,
      massif: this.hf.massifNameAt(this.state.pos.x, this.state.pos.z),
    });
  }

  private closeMap(): void {
    if (this.phase !== 'map') return;
    this.map.close();
    if (this.mapReturn === 'menu') {
      this.phase = 'menu';
      this.input.flush();
      this.menu.setState(this.settings.data.camera, this.settings.data.quality, this.settings.data.sensitivity, this.checkpoint?.name ?? null);
      this.menu.open();
    } else if (this.mapReturn === 'start') {
      this.phase = 'start';
      this.input.flush();
    } else {
      this.phase = 'playing';
      this.hud.show();
      this.input.mouseActive = true;
      this.input.flush();
      this.requestLock();
    }
  }

  private setCheckpoint(b: BuildingDef): void {
    const n = this.hf.normalAt(b.x, b.z);
    const dl = Math.hypot(n.x, n.z) || 1;
    const dx = n.x / dl;
    const dz = n.z / dl;
    const x = clamp(b.x + dx * (b.r + 3.5), -WORLD.half + 200, WORLD.half - 200);
    const z = clamp(b.z + dz * (b.r + 3.5), -WORLD.half + 200, WORLD.half - 200);
    this.checkpoint = { x, z, yaw: Math.atan2(dx, dz), name: b.name };
    this.hud.toast(`Point de reprise défini : ${b.name} (${Math.round(this.hf.heightAt(x, z))} m)`);
  }

  private useCheckpoint(): void {
    const cp = this.checkpoint;
    if (!cp) {
      this.hud.toast('Aucun refuge visité : appuyez sur E près d’un refuge');
      return;
    }
    this.resetSkierTo(cp.x, cp.z, cp.yaw);
    this.rig.reset();
    this.phase = 'playing';
    this.hud.show();
    this.input.mouseActive = true;
    this.input.flush();
    this.hud.toast(`Reprise au refuge : ${cp.name}`);
  }

  private restart(): void {
    const sp = this.spawn!;
    this.resetSkierTo(sp.x, sp.z, sp.yaw);
    this.state.distance = 0;
    this.state.maxSpeed = 0;
    this.state.crashes = 0;
    this.state.jumps = 0;
    this.state.landings = 0;
    this.rig.reset();
    this.phase = 'playing';
    this.hud.show();
    this.input.mouseActive = true;
    this.input.flush();
    this.requestLock();
    this.hud.toast(`Retour au départ : ${sp.massif} (${Math.round(sp.altitude)} m)`);
  }

  private applyCamera(mode: CameraMode): void {
    this.settings.data.camera = mode;
    this.rig.setMode(mode);
    this.skier.setFirstPerson(mode === 'fp');
  }

  private setCamera(mode: CameraMode): void {
    this.applyCamera(mode);
    this.settings.save();
    this.menu.setState(this.settings.data.camera, this.settings.data.quality, this.settings.data.sensitivity, this.checkpoint?.name ?? null);
    this.hud.toast(`Caméra : ${CAMERA_MODES.find((c) => c.id === mode)?.label}`);
  }

  private setQuality(q: QualityName): void {
    this.applyQuality(q, true);
    this.settings.save();
    this.menu.setState(this.settings.data.camera, this.settings.data.quality, this.settings.data.sensitivity, this.checkpoint?.name ?? null);
    this.hud.toast(`Qualité graphique : ${QUALITY_PRESETS[q].label}`);
  }

  private applyQuality(q: QualityName, notifyStreamer: boolean): void {
    this.settings.data.quality = q;
    const preset = QUALITY_PRESETS[q];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    this.renderer.shadowMap.enabled = preset.shadows;
    this.sky.setShadows(preset.shadows);
    this.scene.fog = new THREE.FogExp2(0xcbdcef, preset.fogDensity);
    this.streamer.quality = { ...preset.stream };
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m.needsUpdate = true;
      }
    });
    if (notifyStreamer) {
      this.streamer.update(this.rig.camera.position.x, this.rig.camera.position.z, this.elapsed + 1);
    }
    this.onResize();
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- debug

  /** Instantane pour le diagnostic et les verifications automatiques. */
  debug(): Record<string, unknown> {
    const cam = this.rig.camera;
    return {
      phase: this.phase,
      frames: this.frames,
      fps: Math.round(this.fps * 10) / 10,
      pos: { x: Math.round(this.state.pos.x * 100) / 100, y: Math.round(this.state.pos.y * 100) / 100, z: Math.round(this.state.pos.z * 100) / 100 },
      speedKmh: Math.round(this.state.speed * 3.6 * 10) / 10,
      yaw: Math.round(this.state.yaw * 1000) / 1000,
      mode: this.state.mode,
      snow: this.state.snow,
      distance: Math.round(this.state.distance * 10) / 10,
      crashes: this.state.crashes,
      jumps: this.state.jumps,
      landings: this.state.landings,
      cameraMode: this.rig.mode,
      cameraPos: { x: Math.round(cam.position.x), y: Math.round(cam.position.y), z: Math.round(cam.position.z) },
      tiles: this.streamer.tileCount,
      queued: this.streamer.queuedCount,
      pendingNear: this.streamer.pendingNear(this.state.pos.x, this.state.pos.z, 600),
      buildings: this.buildingDefs.length,
      checkpoint: this.checkpoint?.name ?? null,
      locked: this.input.locked,
    };
  }
}
