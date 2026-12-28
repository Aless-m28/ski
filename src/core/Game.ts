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
import { PostFX } from '../render/PostFX';
import { createSnowTexture } from '../render/Textures';
import { createBuildings } from '../render/Buildings';
import { CameraRig } from '../render/CameraRig';
import { SnowSpray } from '../render/Particles';
import { PlayerView } from '../render/PlayerView';
import { WorldFeatureViews } from '../render/WorldFeatureViews';
import { LiftViews } from '../render/LiftViews';
import { Hud } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { MapView } from '../ui/MapView';
import { buildDestinations, sortDestinations, type MapDest } from '../ui/Destinations';
import { QUALITY_PRESETS, Settings, keyLabel, nextCameraMode, type CameraMode, type QualityName } from './Settings';
import { clamp, damp } from '../world/Random';
import { DISCIPLINE_IDS, NEUTRAL_INPUT, type DisciplineId, type PlayerInput, type RigState, type StepContext } from '../disciplines/types';
import { DisciplineManager } from '../disciplines/DisciplineManager';
import { SnowboardPhysics } from '../disciplines/SnowboardPhysics';
import { DISCIPLINE_META, EquipmentStore, Progress, itemById } from '../equipment/Equipment';
import { ActivityRunner, buildActivities, type ActivityDef, type ActivityEvent } from '../activities/Activities';
import { buildLifts, LiftSystem, LIFT_KIND_LABEL, type LiftDef } from '../world/Lifts';
import { updateDestBanner, embarkLift, stepLiftRide, teleportTo } from './GameActions';
import { placeAt, startGame, requestLock, openMenu, closeMenu, openMap, closeMap, setCheckpoint, useCheckpoint, restart, openTrail } from './UiFlow';
import { applyCamera, setCamera, setQuality, applyQuality, onResize, updateWorldStreaming } from './Presentation';
import { handleActivityEvents, onFlightLanded, startActivity, stopActivity } from './ActivityFlow';
import { debugSnapshot } from './DebugSnapshot';
import { updateDisciplineHud, updateActivityHud, updateTrailHud, refreshMenu } from './HudSync';
import { buildTrails, trailDest, type TrailsNetwork, type TrailDef } from '../world/Trails';
import { buildResorts, buildTrailRefuges, resortBuildingDefs, resortDest, type ResortDef, type TrailRefuge } from '../world/Resorts';
import { ResortViews } from '../render/ResortViews';
import { TrailViews } from '../render/TrailViews';
import { NpcViews } from '../render/NpcViews';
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
 * equipement, remontees, teleportation, rendu (ciel, post-traitement), entrees
 * et interface.
 * Cycle de vie : chargement -> accueil -> jeu <-> menu / carte.
 */
export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly hf = new Heightfield();
  readonly biome = new Biome(this.hf);
  readonly props: WorldProps;
  readonly streamer: TerrainStreamer;
  readonly sky: Sky;
  readonly posts: PostFX;
  readonly settings = new Settings();
  readonly input: Input;
  readonly hud = new Hud();
  readonly menu: Menu;
  readonly map: MapView;
  readonly rig: CameraRig;
  readonly player: PlayerView;
  readonly spray: SnowSpray;
  readonly featureViews: WorldFeatureViews;

  // Monde enrichi (sites, modules, courants), remontees et disciplines.
  readonly features: WorldFeatures;
  readonly ramps: RampField;
  readonly terrain: FeatureTerrain;
  readonly dm: DisciplineManager;
  readonly activities: ActivityDef[];
  readonly runner = new ActivityRunner();
  readonly progress = new Progress();
  readonly equip: EquipmentStore;
  readonly lifts: LiftDef[];
  readonly liftSys: LiftSystem;
  readonly liftViews: LiftViews;
  readonly mapDests: MapDest[];
  readonly trails: TrailsNetwork;
  readonly resorts: ResortDef[];
  readonly trailRefuges: TrailRefuge[];
  readonly trailViews: TrailViews;
  readonly resortViews: ResortViews;
  readonly npcViews: NpcViews;
  /** Piste sous le joueur (HUD), null hors-piste ou en remontee. */
  currentTrail: TrailDef | null = null;

  readonly spawn: SpawnPoint;
  sites: BuildingSite[] = [];
  buildingDefs: BuildingDef[] = [];
  checkpoint: Checkpoint | null = null;
  nearBuilding: BuildingDef | null = null;
  nearLift: { lift: LiftDef; side: 'bottom' | 'top'; dist: number } | null = null;

  phase: Phase = 'loading';
  mapReturn: 'playing' | 'menu' | 'start' = 'playing';
  last = 0;
  elapsed = 0;
  acc = 0;
  hudTimer = 0;
  frameMs = 16;
  fps = 60;
  wasLocked = false;
  steer = 0;
  pendingJump = false;
  frames = 0;
  lastDisc: DisciplineId = 'ski';
  activityClearIn = 0;
  /** Duree d'affichage du bandeau d'arrivee apres une teleportation. */
  destBannerT = 0;
  teleporting = false;

  // Contexte partage des pas de physique (reutilise, sans allocation par pas).
  readonly stepCtx: StepContext;
  readonly airScratch: Vec3 = { x: 0, y: 0, z: 0 };
  readonly frameInput: PlayerInput = { ...NEUTRAL_INPUT };
  readonly rideView: RigState;

  readonly loadingEl = byId('loading');
  readonly loadingFill = byId('loading-fill');
  readonly loadingText = byId('loading-text');
  readonly startEl = byId('start');
  readonly startInfo = byId('start-info');
  readonly fadeEl = byId('fade');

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
    // Remontees, reseau de pistes (250+), stations / villages, refuges de bord de piste.
    this.lifts = buildLifts(this.hf, this.spawn);
    this.trails = buildTrails(this.hf, this.lifts, this.spawn);
    this.resorts = buildResorts(this.hf, this.lifts);
    this.trailRefuges = buildTrailRefuges(this.hf, this.trails);
    this.props.setTrails(this.trails);
    // Pistes damees : bande lissee + corduroy dans le shader du terrain.
    const groomTracks = this.trails.trails
      .filter((t) => t.type === 'groomed' || t.type === 'mogul')
      .map((t) => ({ points: t.points, discipline: 'trail', halfWidth: t.width / 2 + 1.5 }));
    this.streamer = new TerrainStreamer(this.scene, this.hf, this.biome, this.props, snowTex, QUALITY_PRESETS[this.settings.data.quality].stream, {
      areas: this.features.areas,
      tracks: [...this.features.tracks, ...groomTracks],
    });
    this.sky = new Sky(this.scene);
    this.sky.setShadows(true);

    // Joueur, camera, particules, disciplines.
    const probe = (x: number, z: number, y: number, r: number) => this.props.probe(x, z, y, r);
    this.dm = new DisciplineManager(this.terrain, probe, this.features);
    this.rig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight), this.terrain);
    this.rig.sensitivity = this.settings.data.sensitivity;
    this.player = new PlayerView(this.scene, this.terrain);
    this.spray = new SnowSpray(this.scene);
    this.featureViews = new WorldFeatureViews(this.scene, this.hf, this.features);
    this.posts = new PostFX(this.renderer, this.scene, this.rig.camera);

    // Remontees mecaniques (gares, lignes, porteurs), balisage, stations et PNJ.
    this.liftSys = new LiftSystem(this.lifts);
    this.liftViews = new LiftViews(this.scene, this.hf, this.lifts);
    this.trailViews = new TrailViews(this.scene, this.hf, this.trails, this.activities.map((a) => ({ x: a.site.x, z: a.site.z, yaw: a.site.yaw, discipline: a.discipline })));
    this.resortViews = new ResortViews(this.scene, this.resorts, this.trailRefuges);
    this.npcViews = new NpcViews(this.scene, this.hf, this.lifts, this.trails, this.resorts);
    // Destinations : points d'interet, stations et villages, puis une entree par piste.
    this.mapDests = sortDestinations([
      ...buildDestinations(this.hf, this.features, { defs: this.lifts }, this.spawn, this.activities),
      ...this.resorts.map(resortDest),
      ...this.trails.trails.map(trailDest),
    ]);

    this.rideView = this.dm.view();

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
      onTrailMap: (id) => this.openTrail(id, false),
      onTrailGo: (id) => this.openTrail(id, true),
    });
    this.map = new MapView(this.hf, () => this.closeMap(), (dest) => this.teleportTo(dest));
    this.map.setTrails(this.trails.trails);
    this.map.setLifts(this.lifts);
    this.map.setResorts(this.resorts);
    this.map.setDestinations(this.mapDests);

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
          const built = createBuildings(this.sites);
          this.scene.add(built.group);
          // Collisions : refuges + batiments des stations + refuges de bord de piste.
          this.buildingDefs = [...built.defs, ...resortBuildingDefs(this.resorts), ...this.trailRefuges.map((r) => r.def)];
          this.props.setBuildings(this.buildingDefs);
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
    this.liftViews.update(0, 0);
    this.trailViews.update(0, 0);
    this.resortViews.update(0);
    this.npcViews.update(0, 0);

    const slope = (this.hf.slopeAngle(sp.x, sp.z) * 180) / Math.PI;
    this.startInfo.textContent = `${sp.massif} · ${Math.round(sp.altitude).toLocaleString('fr-FR')} m · pente ${slope.toFixed(0)}° · domaine de ${WORLD.size / 1000} km · ${MASSIFS.length} massifs · ${DISCIPLINE_IDS.length} disciplines · ${this.lifts.length} remontées · ${this.trails.trails.length} pistes · ${this.resorts.length} stations`;

    this.loadingEl.classList.add('hidden');
    this.startEl.classList.remove('hidden');
    this.phase = 'start';
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------------ boucle

  readonly loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const dtRaw = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(dtRaw, 0, 0.1);
    this.elapsed += dt;
    if (dtRaw > 0 && dtRaw < 0.5) this.frameMs += (dtRaw * 1000 - this.frameMs) * 0.06;
    this.fps = 1000 / Math.max(1, this.frameMs);
    this.frames++;
    this.step(dt, now / 1000);
    // Rendu : post-traitement (bloom, SMAA, vignette, ACES) ou rendu direct selon le preset.
    this.renderer.autoClear = true;
    this.posts.render(dt);
  };

  step(dt: number, time: number): void {
    if (this.phase === 'loading') return;
    this.sky.tick(time);
    this.liftViews.update(dt, time);
    this.trailViews.update(dt, time);
    this.resortViews.update(time);
    this.npcViews.update(dt, time);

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

    // Touche V (ou C) : cycle des cameras pendant la partie.
    if (this.phase === 'playing') {
      const vPressed = this.input.consumePressed('KeyV');
      const cPressed = this.input.consumePressed('KeyC');
      if (vPressed || cPressed) this.setCamera(nextCameraMode(this.rig.mode));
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

    // ------------------------------------------------------- remontee en cours
    const ride = this.liftSys.ride();
    if (ride) {
      this.stepLiftRide(ride, dt, time);
      return;
    }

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
    this.nearLift = v.mode === 'ground' ? this.liftSys.nearest(v.pos.x, v.pos.z, 11) : null;
    if (this.input.consumePressed('KeyE')) {
      if (this.nearLift) this.embarkLift(this.nearLift.lift, this.nearLift.side);
      else if (this.nearBuilding) this.setCheckpoint(this.nearBuilding);
      else this.hud.toast('Aucune remontée ni refuge à proximité', 1800);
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
    this.player.setAnimInput({ steer: inp.steer, forward: inp.forward, back: inp.back, tuck: inp.tuck, brake: inp.brake, jump: inp.jump });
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
      else if (this.nearLift) hint = `E — Embarquer : ${this.nearLift.lift.name} (${LIFT_KIND_LABEL[this.nearLift.lift.kind]})`;
      else if (this.nearBuilding) hint = `E — Définir « ${this.nearBuilding.name} » comme point de reprise`;
      else if (this.dm.current === 'wingsuit' && v.mode === 'ground') hint = 'W — Courir vers le vide pour décoller';
      else if (this.dm.current === 'paraglider' && v.mode === 'ground') {
        hint = v.deploy > 0.05 ? 'W — Continuer à courir pour gonfler la voile' : 'W — Courir pour gonfler la voile et décoller';
      } else if (this.dm.current === 'snowmobile' && v.mode === 'ground' && v.speed < 0.5) {
        hint = 'W — Accélérer · S — Frein / marche arrière';
      } else if (v.mode === 'ground' && v.speed < 1.4 && groundSpray) {
        hint = 'W — Pousser pour démarrer';
      }
      this.hud.setLift(null);
      this.hud.update(v, {
        massif: `${this.hf.massifNameAt(v.pos.x, v.pos.z)} · ${Math.round(this.fps)} i/s`,
        camera: this.rig.mode,
        hint,
        checkpointName: this.checkpoint?.name ?? null,
      });
      this.updateDisciplineHud();
      this.updateActivityHud();
      updateTrailHud(this);
      this.updateDestBanner(dt);
      this.map.updateMarker({
        x: v.pos.x,
        z: v.pos.z,
        yaw: v.yaw,
        altitude: v.pos.y,
        massif: this.hf.massifNameAt(v.pos.x, v.pos.z),
      });
    }
    // Bandeau d'arrivee : decompte a chaque image.
    if (this.destBannerT > 0) {
      this.destBannerT -= dt;
      if (this.destBannerT <= 0) this.hud.setDest(null);
    }
  }

  // ------------------------------------------------------------------ remontees / carte (voir GameActions)

  updateDisciplineHud(): void { updateDisciplineHud(this); }
  updateActivityHud(): void { updateActivityHud(this); }
  updateTrailHud(): void { updateTrailHud(this); }

  // --------------------------------------------------------------- disciplines

  trySwitch(to: DisciplineId): void {
    if (this.phase !== 'playing') return;
    if (this.liftSys.ride()) {
      this.hud.toast('Descente de la remontée en cours — E pour descendre', 1800);
      return;
    }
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

  handleEquip(itemId: string): void {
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

  handleRebind(d: DisciplineId, code: string): void {
    const res = this.settings.setKey(d, code);
    if (!res.ok) this.hud.toast(res.reason ?? 'Touche refusée', 2400);
    else this.hud.toast(`${DISCIPLINE_META[d].name} : touche ${keyLabel(code)}`, 2000);
    this.refreshMenu();
  }

  /** Applique les stats et couleurs des equipements a toutes les disciplines. */
  applyEquipment(): void {
    for (const d of DISCIPLINE_IDS) {
      this.dm.setStats(d, this.equip.stats(d));
      this.player.setPalette(d, this.equip.equippedItem(d).palette);
    }
  }

  refreshMenu(): void { refreshMenu(this); }

  // ------------------------------------------------- actions (voir UiFlow)
  placeAt(id: DisciplineId, x: number, z: number, yaw: number, speed = 0): void { placeAt(this, id, x, z, yaw, speed); }
  startGame(): void { startGame(this); }
  requestLock(): void { requestLock(this); }
  openMenu(): void { openMenu(this); }
  closeMenu(relock = true): void { closeMenu(this, relock); }
  openMap(from: 'playing' | 'menu' | 'start'): void { openMap(this, from); }
  closeMap(): void { closeMap(this); }
  setCheckpoint(b: BuildingDef): void { setCheckpoint(this, b); }
  useCheckpoint(): void { useCheckpoint(this); }
  restart(): void { restart(this); }
  openTrail(trailId: string, go: boolean): void { openTrail(this, trailId, go); }

  // ------------------------------------------- delegations (voir GameActions, Presentation, ActivityFlow, DebugSnapshot)

  updateDestBanner(dt: number): void { updateDestBanner(dt, this); }
  embarkLift(lift: LiftDef, side: 'bottom' | 'top'): void { embarkLift(lift, side, this); }
  stepLiftRide(ride: NonNullable<ReturnType<LiftSystem['ride']>>, dt: number, time: number): void { stepLiftRide(ride, dt, time, this); }
  teleportTo(dest: MapDest): void { teleportTo(dest, this); }
  applyCamera(mode: CameraMode): void { applyCamera(mode, this); }
  setCamera(mode: CameraMode): void { setCamera(mode, this); }
  setQuality(q: QualityName): void { setQuality(q, this); }
  applyQuality(q: QualityName, notifyStreamer: boolean): void { applyQuality(q, notifyStreamer, this); }
  onResize(): void { onResize(this); }
  updateWorldStreaming(): void { updateWorldStreaming(this); }
  handleActivityEvents(events: ActivityEvent[]): void { handleActivityEvents(events, this); }
  onFlightLanded(at: { x: number; z: number }): void { onFlightLanded(at, this); }
  startActivity(id: string): void { startActivity(id, this); }
  stopActivity(): void { stopActivity(this); }
  debug(): Record<string, unknown> { return debugSnapshot(this); }
}

void SnowboardPhysics;
