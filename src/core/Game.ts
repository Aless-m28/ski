import * as THREE from 'three';
import { Heightfield, type BuildingSite, type SpawnPoint } from '../world/Heightfield';
import { Biome } from '../world/Biome';
import { WorldProps, type BuildingDef } from '../world/WorldProps';
import { TerrainStreamer } from '../world/TerrainStreamer';
import { MASSIFS, WORLD } from '../world/WorldConfig';
import { buildWorldFeatures, type WorldFeatures } from '../world/WorldFeatures';
import { RampField } from '../world/RampField';
import { FeatureTerrain } from '../world/FeatureTerrain';
import { PHYS } from '../physics/SkiPhysics';
import { Input } from '../input/Input';
import { Sky } from '../render/Sky';
import { createSnowTexture } from '../render/Textures';
import { createBuildings } from '../render/Buildings';
import { CameraRig } from '../render/CameraRig';
import { SnowSpray } from '../render/Particles';
import { PlayerView } from '../render/PlayerView';
import { WorldFeatureViews } from '../render/WorldFeatureViews';
import { Hud, type DisciplineChip } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { MapView } from '../ui/MapView';
import { CAMERA_MODES, QUALITY_PRESETS, Settings, keyLabel, type CameraMode, type QualityName } from './Settings';
import { clamp, damp } from '../world/Random';
import { DISCIPLINE_IDS, NEUTRAL_INPUT, type DisciplineId, type PlayerInput, type RigState, type StepContext } from '../disciplines/types';
import { DisciplineManager } from '../disciplines/DisciplineManager';
import { SnowboardPhysics, type BoardState } from '../disciplines/SnowboardPhysics';
import { DISCIPLINE_META, EquipmentStore, Progress, itemById } from '../equipment/Equipment';
import { ActivityRunner, buildActivities, type ActivityDef, type ActivityEvent } from '../activities/Activities';
import type { SkiState } from '../physics/SkiPhysics';
import type { Vec3 } from '../physics/Terrain';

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
 * Orchestrateur du jeu : monde, streaming, disciplines, physique, activites,
 * equipement, rendu, entrees et interface.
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
  private readonly player: PlayerView;
  private readonly spray: SnowSpray;
  private readonly featureViews: WorldFeatureViews;

  // Monde enrichi (sites, modules, courants) et disciplines.
  private readonly features: WorldFeatures;
  private readonly ramps: RampField;
  private readonly terrain: FeatureTerrain;
  private readonly dm: DisciplineManager;
  private readonly activities: ActivityDef[];
  private readonly runner = new ActivityRunner();
  private readonly progress = new Progress();
  private readonly equip: EquipmentStore;

  private readonly spawn: SpawnPoint;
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
  private lastDisc: DisciplineId = 'ski';
  private activityClearIn = 0;

  // Contexte partage des pas de physique (reutilise, sans allocation par pas).
  private readonly stepCtx: StepContext;
  private readonly airScratch: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly frameInput: PlayerInput = { ...NEUTRAL_INPUT };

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

    // Monde : relief, sites et modules physiques.
    this.spawn = this.hf.findSpawn();
    this.features = buildWorldFeatures(this.hf, this.spawn);
    this.ramps = new RampField(this.features.ramps);
    this.terrain = new FeatureTerrain(this.hf, this.ramps);
    this.activities = buildActivities(this.hf, this.features, this.spawn);

    const snowTex = createSnowTexture();
    this.props = new WorldProps(this.hf, this.biome);
    this.streamer = new TerrainStreamer(this.scene, this.hf, this.biome, this.props, snowTex, QUALITY_PRESETS[this.settings.data.quality].stream);
    this.sky = new Sky(this.scene);
    this.sky.sun.shadow.mapSize.set(2048, 2048);

    // Joueur, camera, particules, disciplines.
    const probe = (x: number, z: number, y: number, r: number) => this.props.probe(x, z, y, r);
    this.dm = new DisciplineManager(this.terrain, probe, this.features);
    this.rig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight), this.terrain);
    this.rig.sensitivity = this.settings.data.sensitivity;
    this.player = new PlayerView(this.scene, this.terrain);
    this.spray = new SnowSpray(this.scene);
    this.featureViews = new WorldFeatureViews(this.scene, this.hf, this.features);

    this.stepCtx = {
      terrain: this.terrain,
      snow: 'packed',
      probe,
      airAt: (x, y, z, out) => {
        out.x = 0;
        out.y = 0;
        out.z = 0;
        return this.features.currentAt(x, y, z, out);
      },
      landingRadiusAt: (x, z) => this.features.landingAt(x, z)?.r ?? 0,
    };
    void this.airScratch;

    // Progression et equipement (localStorage).
    this.equip = new EquipmentStore(this.progress);
    this.applyEquipment();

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
      onEquip: (id) => this.handleEquip(id),
      onStartActivity: (id) => this.startActivity(id),
      onStopActivity: () => {
        this.stopActivity();
        this.refreshMenu();
      },
      onKey: (d, code) => this.handleRebind(d, code),
    });
    this.map = new MapView(this.hf, () => this.closeMap());

    byId('btn-start').addEventListener('click', () => this.startGame());
    byId('btn-start-map').addEventListener('click', () => this.openMap('start'));
    canvas.addEventListener('click', () => {
      if (this.phase === 'playing' && !this.input.locked) this.requestLock();
    });
    window.addEventListener('resize', () => this.onResize());

    // Placement initial : ski au depart.
    this.placeAt('ski', this.spawn.x, this.spawn.z, this.spawn.yaw);

    this.onResize();
    this.applyQuality(this.settings.data.quality, false);
    this.refreshMenu();
  }

  // ------------------------------------------------------------------ boot

  async boot(): Promise<void> {
    const sp = this.spawn;
    const steps: Array<[string, () => void]> = [
      ['Analyse des massifs…', () => undefined],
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
      ['Taille des premières pentes…', () => this.streamer.preload(sp.x, sp.z, 400)],
      ['Extension du domaine…', () => this.streamer.preload(sp.x, sp.z, 900)],
      ['Derniers raccords…', () => this.streamer.preload(sp.x, sp.z, 1500)],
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

    this.placeAt('ski', sp.x, sp.z, sp.yaw);
    // Camera cinematique pour l'ecran d'accueil.
    this.rig.setMode('cinematic');
    const v = this.dm.view();
    this.rig.update(v, 0.016, 0);
    this.player.update('ski', v, 0.016);
    this.featureViews.update(0);

    const slope = (this.hf.slopeAngle(sp.x, sp.z) * 180) / Math.PI;
    this.startInfo.textContent = `${sp.massif} · ${Math.round(sp.altitude).toLocaleString('fr-FR')} m · pente ${slope.toFixed(0)}° · domaine de ${WORLD.size / 1000} km · ${MASSIFS.length} massifs · ${DISCIPLINE_IDS.length} disciplines`;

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
      const v = this.dm.view();
      this.rig.update(v, dt, time);
      this.player.update('ski', v, dt);
      this.updateWorldStreaming();
      return;
    }

    if (this.phase !== 'playing') return;

    // ------------------------------------------------------------- entrees
    if (this.input.consumePressed('Space')) this.pendingJump = true;
    const left = this.input.isDown('KeyA') || this.input.isDown('ArrowLeft');
    const right = this.input.isDown('KeyD') || this.input.isDown('ArrowRight');
    const brakeKey = this.input.isDown('ControlLeft') || this.input.isDown('ControlRight') || this.input.isDown('KeyX');
    this.steer = damp(this.steer, (right ? 1 : 0) - (left ? 1 : 0), 11, dt);
    const inp = this.frameInput;
    inp.steer = this.steer;
    inp.forward = this.input.isDown('KeyW') || this.input.isDown('ArrowUp');
    inp.back = this.input.isDown('KeyS') || this.input.isDown('ArrowDown');
    inp.tuck = this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight');
    inp.brake = brakeKey;
    inp.jump = this.input.isDown('Space') || this.pendingJump;
    inp.recover = this.input.isDown('KeyR');

    // Changement de discipline (raccourcis personnalisables).
    for (const id of DISCIPLINE_IDS) {
      if (this.input.consumePressed(this.settings.data.keys[id])) this.trySwitch(id);
    }

    // ------------------------------------------------------------ physique
    this.acc += dt;
    const fixed = PHYS.fixedDt;
    let n = 0;
    const events: ActivityEvent[] = [];
    let landedAt: { x: number; z: number } | null = null;
    while (this.acc >= fixed && n < 12) {
      const cur = this.dm.view();
      this.stepCtx.snow = this.biome.snowAt(cur.pos.x, cur.pos.z);
      const before = cur;
      this.dm.step(inp, fixed, this.stepCtx);
      const after = this.dm.view();
      let landed: { x: number; z: number } | null = null;
      if (before.mode === 'flying' && after.mode !== 'flying') {
        landed = { x: before.pos.x, z: before.pos.z };
        landedAt = landed;
      }
      if (this.runner.run) {
        const evs = this.runner.update(fixed, after, this.dm.trickScore(), landed);
        for (let i = 0; i < evs.length; i++) events.push(evs[i]);
      }
      this.acc -= fixed;
      n++;
    }
    if (n >= 12) this.acc = 0;
    this.pendingJump = false;

    if (landedAt) this.onFlightLanded(landedAt);
    if (events.length > 0) this.handleActivityEvents(events);

    const v = this.dm.view();
    if (this.lastDisc !== this.dm.current) {
      this.lastDisc = this.dm.current;
      this.rig.reset();
      this.spray.reset();
    }

    // --------------------------------------------------------- interaction
    this.nearBuilding = this.props.nearestBuilding(v.pos.x, v.pos.z, 12);
    if (this.input.consumePressed('KeyE')) {
      if (this.nearBuilding) this.setCheckpoint(this.nearBuilding);
      else this.hud.toast('Aucun refuge à proximité', 1800);
    }

    // -------------------------------------------------------------- camera
    const mouse = this.input.consumeMouse();
    if (mouse.dx !== 0 || mouse.dy !== 0) this.rig.addMouse(mouse.dx, mouse.dy);
    const wheel = this.input.consumeWheel();
    if (wheel !== 0) this.rig.addZoom(wheel);
    this.rig.update(v, dt, time);
    const tr = this.dm.transition;
    if (tr) this.player.setTransition(tr.from, tr.to, clamp(tr.t, 0, 1));
    else this.player.setTransition(null, null, 0);
    this.player.update(this.dm.current, v, dt);
    const groundSpray = this.dm.current === 'ski' || this.dm.current === 'snowboard' || this.dm.current === 'sled';
    this.spray.update(v, groundSpray && inp.brake, dt, this.terrain);
    this.featureViews.update(time);
    this.updateWorldStreaming();

    // Nettoyage de l'affichage d'une activite terminee.
    if (this.runner.run && this.runner.run.status !== 'running') {
      this.activityClearIn -= dt;
      if (this.activityClearIn <= 0) this.stopActivity();
    }

    // ---------------------------------------------------------------- HUD
    this.hudTimer += dt;
    if (this.hudTimer >= 0.08) {
      this.hudTimer = 0;
      let hint = '';
      if (v.mode === 'crashed') hint = 'R — Se relever';
      else if (this.nearBuilding) hint = `E — Définir « ${this.nearBuilding.name} » comme point de reprise`;
      else if (this.dm.current === 'wingsuit' && v.mode === 'ground') hint = 'W — Courir vers le vide pour décoller';
      else if (this.dm.current === 'paraglider' && v.mode === 'ground') {
        hint = v.deploy > 0.05 ? 'W — Continuer à courir pour gonfler la voile' : 'W — Courir pour gonfler la voile et décoller';
      } else if (this.dm.current === 'snowmobile' && v.mode === 'ground' && v.speed < 0.5) {
        hint = 'W — Accélérer · S — Frein / marche arrière';
      } else if (v.mode === 'ground' && v.speed < 1.4 && groundSpray) {
        hint = 'W — Pousser pour démarrer';
      }
      this.hud.update(v, {
        massif: `${this.hf.massifNameAt(v.pos.x, v.pos.z)} · ${Math.round(this.fps)} i/s`,
        camera: this.rig.mode,
        hint,
        checkpointName: this.checkpoint?.name ?? null,
      });
      this.updateDisciplineHud();
      this.updateActivityHud();
      this.map.updateMarker({
        x: v.pos.x,
        z: v.pos.z,
        yaw: v.yaw,
        altitude: v.pos.y,
        massif: this.hf.massifNameAt(v.pos.x, v.pos.z),
      });
    }
  }

  private updateDisciplineHud(): void {
    const chips: DisciplineChip[] = [];
    for (const id of DISCIPLINE_IDS) {
      const chk = this.dm.canSwitch(id);
      chips.push({
        id,
        key: keyLabel(this.settings.data.keys[id]),
        name: DISCIPLINE_META[id].short,
        state: id === this.dm.current ? 'current' : chk.ok ? 'ok' : 'blocked',
        reason: chk.reason,
      });
    }
    this.hud.setDisciplines(this.dm.current, chips, this.equip.equippedItem(this.dm.current).name);
  }

  private updateActivityHud(): void {
    const run = this.runner.run;
    if (!run) {
      this.hud.setActivity(null);
      return;
    }
    const v = this.dm.view();
    const rec = this.progress.record(run.def.id);
    const recTxt = rec.bestTime > 0 ? `record ${rec.bestTime.toFixed(1)} s` : 'aucun record';
    if (run.status === 'running') {
      this.hud.setActivity({
        name: run.def.name,
        progress: this.runner.progressText(v, this.dm.trickScore()),
        info: `${run.time.toFixed(1)} s · ${recTxt} · +${run.def.credits} crédits`,
      });
    } else if (run.status === 'done') {
      this.hud.setActivity({
        name: `${run.def.name} — réussi !`,
        progress: `${run.finalTime.toFixed(1)} s`,
        info: `+${run.def.credits} crédits${run.reason ? ' · ' + run.reason : ''}`,
      });
    } else {
      this.hud.setActivity({ name: `${run.def.name} — échoué`, progress: run.reason || 'Échec', info: 'Relancez l’activité depuis le menu (Tab)' });
    }
  }

  private updateWorldStreaming(): void {
    const cam = this.rig.camera;
    this.streamer.update(cam.position.x, cam.position.z, this.elapsed);
    this.sky.update(cam, 0, 0, 0);
    const v = this.dm.view();
    this.sky.update(cam, v.pos.x, v.pos.y, v.pos.z);
  }

  // --------------------------------------------------------------- activites

  private handleActivityEvents(events: ActivityEvent[]): void {
    const run = this.runner.run;
    if (!run) return;
    for (const e of events) {
      if (e.type === 'gate') {
        this.featureViews.setNextGate(run.gateIndex);
        this.hud.toast(`Porte ${run.gateIndex}/${run.def.gates.length}`, 900);
      } else if (e.type === 'done') {
        const def = run.def;
        const isRecord = this.progress.submit(def.id, e.time ?? run.time, def.credits);
        this.activityClearIn = 4;
        let msg = `Activité réussie : ${def.name} (${(e.time ?? run.time).toFixed(1)} s) · +${def.credits} crédits${isRecord ? ' · Nouveau record !' : ''}`;
        if (def.unlockItem) {
          const it = itemById(def.unlockItem);
          if (this.equip.grant(def.unlockItem)) msg += ` · Équipement débloqué : ${it.name}`;
        }
        this.applyEquipment();
        this.hud.toast(msg, 4800);
        this.refreshMenu();
      } else if (e.type === 'failed') {
        run.status = 'failed';
        run.reason = e.reason ?? 'Échec';
        this.activityClearIn = 3.5;
        this.hud.toast(`Activité échouée : ${e.reason ?? 'échec'}`, 3200);
        this.refreshMenu();
      }
    }
  }

  private onFlightLanded(at: { x: number; z: number }): void {
    const zone = this.features.landingAt(at.x, at.z);
    if (!zone) return;
    if (zone.summit) {
      const first = this.progress.visit(zone.id);
      let msg = first ? `Sommet atteint en vol : ${zone.name} !` : `Posé au sommet : ${zone.name}`;
      if (zone.unlockItem) {
        const it = itemById(zone.unlockItem);
        if (this.equip.grant(zone.unlockItem)) msg += ` · Équipement débloqué : ${it.name}`;
      }
      this.applyEquipment();
      this.hud.toast(msg, 4600);
      this.refreshMenu();
    } else {
      this.hud.toast(`Posé : ${zone.name}`, 2200);
    }
  }

  private startActivity(id: string): void {
    const def = this.activities.find((a) => a.id === id);
    if (!def) return;
    this.runner.stop();
    this.activityClearIn = 0;
    this.placeAt(def.discipline, def.site.x, def.site.z, def.site.yaw);
    this.applyEquipment();
    this.runner.start(def, this.dm.view(), this.dm.trickScore());
    this.featureViews.setActivity(def);
    this.featureViews.setNextGate(0);
    this.menu.close();
    this.phase = 'playing';
    this.hud.show();
    this.input.mouseActive = true;
    this.input.flush();
    this.wasLocked = false;
    this.applyCamera(this.settings.data.camera);
    this.requestLock();
    this.hud.toast(`Activité : ${def.name} — ${def.description}`, 4600);
  }

  private stopActivity(): void {
    this.runner.stop();
    this.activityClearIn = 0;
    this.featureViews.setActivity(null);
    this.hud.setActivity(null);
  }

  // --------------------------------------------------------------- disciplines

  private trySwitch(to: DisciplineId): void {
    if (this.phase !== 'playing') return;
    const chk = this.dm.canSwitch(to);
    if (!chk.ok) {
      this.hud.toast(chk.reason ?? 'Changement impossible', 1800);
      return;
    }
    if (this.runner.run) this.stopActivity();
    if (this.dm.beginSwitch(to, chk.launch ?? null)) {
      this.hud.toast(`${DISCIPLINE_META[to].name}…`, 1100);
    }
  }

  private handleEquip(itemId: string): void {
    const item = itemById(itemId);
    if (!this.equip.isOwned(itemId)) {
      const res = this.equip.buy(itemId);
      if (!res.ok) {
        this.hud.toast(res.reason ?? 'Objet indisponible', 2600);
        this.refreshMenu();
        return;
      }
      this.hud.toast(`Acheté : ${item.name}`, 2200);
    }
    if (this.equip.equip(itemId)) {
      this.applyEquipment();
      this.hud.toast(`Équipé : ${item.name}`, 2200);
    }
    this.refreshMenu();
  }

  private handleRebind(d: DisciplineId, code: string): void {
    const res = this.settings.setKey(d, code);
    if (!res.ok) this.hud.toast(res.reason ?? 'Touche refusée', 2400);
    else this.hud.toast(`${DISCIPLINE_META[d].name} : touche ${keyLabel(code)}`, 2000);
    this.refreshMenu();
  }

  /** Applique les stats et couleurs des equipements a toutes les disciplines. */
  private applyEquipment(): void {
    for (const d of DISCIPLINE_IDS) {
      this.dm.setStats(d, this.equip.stats(d));
      this.player.setPalette(d, this.equip.equippedItem(d).palette);
    }
  }

  private refreshMenu(): void {
    this.menu.setState(this.settings.data.camera, this.settings.data.quality, this.settings.data.sensitivity, this.checkpoint?.name ?? null);
    this.menu.setKeys(this.settings.data.keys);
    this.menu.setEquipment(this.equip);
    const run = this.runner.run;
    this.menu.setActivities(this.activities, this.progress, run?.def.id ?? null, run?.status ?? null);
  }

  // ---------------------------------------------------------------- actions

  private placeAt(id: DisciplineId, x: number, z: number, yaw: number, speed = 0): void {
    this.dm.place(id, x, z, yaw, speed);
    this.lastDisc = id;
    this.acc = 0;
    this.steer = 0;
    this.pendingJump = false;
    this.spray.reset();
    this.rig.reset();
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
    this.hud.toast('ZQSD pour diriger · 1-6 pour changer de discipline · Tab pour le menu', 4600);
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
    this.refreshMenu();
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
    const v = this.dm.view();
    this.map.updateMarker({
      x: v.pos.x,
      z: v.pos.z,
      yaw: v.yaw,
      altitude: v.pos.y,
      massif: this.hf.massifNameAt(v.pos.x, v.pos.z),
    });
  }

  private closeMap(): void {
    if (this.phase !== 'map') return;
    this.map.close();
    if (this.mapReturn === 'menu') {
      this.phase = 'menu';
      this.input.flush();
      this.refreshMenu();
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
    this.stopActivity();
    this.placeAt(this.dm.current, cp.x, cp.z, cp.yaw);
    this.phase = 'playing';
    this.hud.show();
    this.input.mouseActive = true;
    this.input.flush();
    this.hud.toast(`Reprise au refuge : ${cp.name}`);
  }

  private restart(): void {
    const sp = this.spawn;
    this.stopActivity();
    this.placeAt('ski', sp.x, sp.z, sp.yaw);
    const s = this.dm.controllers.ski.state as SkiState;
    s.distance = 0;
    s.maxSpeed = 0;
    s.crashes = 0;
    s.jumps = 0;
    s.landings = 0;
    const b = this.dm.controllers.snowboard.state as BoardState;
    b.trickScore = 0;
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
    this.player.setFirstPerson(mode === 'fp');
  }

  private setCamera(mode: CameraMode): void {
    this.applyCamera(mode);
    this.settings.save();
    this.refreshMenu();
    this.hud.toast(`Caméra : ${CAMERA_MODES.find((c) => c.id === mode)?.label}`);
  }

  private setQuality(q: QualityName): void {
    this.applyQuality(q, true);
    this.settings.save();
    this.refreshMenu();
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
    const v: RigState = this.dm.view();
    const run = this.runner.run;
    const canSwitch: Record<string, { ok: boolean; reason?: string }> = {};
    for (const id of DISCIPLINE_IDS) canSwitch[id] = this.dm.canSwitch(id);
    return {
      phase: this.phase,
      frames: this.frames,
      fps: Math.round(this.fps * 10) / 10,
      pos: { x: Math.round(v.pos.x * 100) / 100, y: Math.round(v.pos.y * 100) / 100, z: Math.round(v.pos.z * 100) / 100 },
      speedKmh: Math.round(v.speed * 3.6 * 10) / 10,
      yaw: Math.round(v.yaw * 1000) / 1000,
      mode: v.mode,
      snow: v.snow,
      distance: Math.round(v.distance * 10) / 10,
      crashes: v.crashes,
      jumps: v.jumps,
      landings: v.landings,
      agl: Math.round(v.agl * 10) / 10,
      climb: Math.round(v.climb * 10) / 10,
      deploy: Math.round(v.deploy * 100) / 100,
      trickScore: this.dm.trickScore(),
      discipline: this.dm.current,
      transition: this.dm.transition
        ? { from: this.dm.transition.from, to: this.dm.transition.to, t: Math.round(this.dm.transition.t * 100) / 100, swapped: this.dm.transition.swapped }
        : null,
      equipment: this.equip.equippedItem(this.dm.current).name,
      equipmentId: this.equip.equippedItem(this.dm.current).id,
      stats: this.equip.stats(this.dm.current),
      credits: this.progress.data.credits,
      canSwitch,
      keys: { ...this.settings.data.keys },
      activity: run
        ? {
            id: run.def.id,
            discipline: run.def.discipline,
            name: run.def.name,
            status: run.status,
            gateIndex: run.gateIndex,
            gates: run.def.gates.length,
            time: Math.round(run.time * 10) / 10,
            progress: this.runner.progressText(v, this.dm.trickScore()),
          }
        : null,
      features: {
        launchSites: this.features.launchSites.map((s) => ({ id: s.id, name: s.name, x: Math.round(s.x), y: Math.round(s.y), z: Math.round(s.z), r: s.r })),
        landingZones: this.features.landingZones.map((l) => ({ id: l.id, name: l.name, x: Math.round(l.x), y: Math.round(l.y), z: Math.round(l.z), r: l.r, summit: l.summit })),
        airCurrents: this.features.airCurrents.map((c) => ({ id: c.id, strength: c.strength })),
        ramps: this.features.ramps.map((r) => r.id),
        tracks: this.features.tracks.map((t) => ({ id: t.id, points: t.points.length })),
        areas: this.features.areas.map((a) => a.id),
      },
      nearLaunch: {
        wingsuit: this.features.launchAt(v.pos.x, v.pos.z, 'wingsuit')?.name ?? null,
        paraglider: this.features.launchAt(v.pos.x, v.pos.z, 'paraglider')?.name ?? null,
      },
      nearLanding: this.features.landingAt(v.pos.x, v.pos.z)?.name ?? null,
      activities: this.activities.length,
      cameraMode: this.rig.mode,
      cameraPos: { x: Math.round(cam.position.x), y: Math.round(cam.position.y), z: Math.round(cam.position.z) },
      tiles: this.streamer.tileCount,
      queued: this.streamer.queuedCount,
      pendingNear: this.streamer.pendingNear(v.pos.x, v.pos.z, 600),
      buildings: this.buildingDefs.length,
      checkpoint: this.checkpoint?.name ?? null,
      locked: this.input.locked,
    };
  }
}

void SnowboardPhysics;
