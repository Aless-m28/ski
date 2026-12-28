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
import { TouchControls } from '../input/TouchControls';
import { ContactShadow } from '../render/ContactShadow';
import { NightLights } from '../render/NightLights';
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
import { QUALITY_PRESETS, Settings, nextCameraMode, type CameraMode, type QualityName } from './Settings';
import { actionLabel, padButtonLabel, type ActionId, type KeyboardLayout } from './Actions';
import { GpsViews } from '../render/GpsViews';
import { Minimap } from '../ui/Minimap';
import type { SaveStore } from '../progression/SaveStore';
import { clamp, damp } from '../world/Random';
import { DISCIPLINE_IDS, NEUTRAL_INPUT, type DisciplineId, type PlayerInput, type RigState, type StepContext } from '../disciplines/types';
import { DisciplineManager } from '../disciplines/DisciplineManager';
import { DISCIPLINE_META, EquipmentStore, Progress, itemById } from '../equipment/Equipment';
import { ActivityRunner, buildActivities, type ActivityDef, type ActivityEvent } from '../activities/Activities';
import { buildLifts, LiftSystem, LIFT_KIND_LABEL, type LiftDef } from '../world/Lifts';
import { updateDestBanner, embarkLift, stepLiftRide, teleportTo } from './GameActions';
import { placeAt, startGame, requestLock, openMenu, closeMenu, openMap, closeMap, setCheckpoint, useCheckpoint, restart, openTrail } from './UiFlow';
import { applyCamera, setCamera, setQuality, applyQuality, onResize, updateWorldStreaming } from './Presentation';
import { handleActivityEvents, onFlightLanded, startActivity, stopActivity } from './ActivityFlow';
import { applyLook, trackMetric } from './ProgressionFlow';
import { ZONE_LEVEL } from '../progression/Progression';
import { resolveLook, lookItem } from '../character/Look';
import { LookPreview } from '../ui/LookPreview';
import { debugSnapshot } from './DebugSnapshot';
import { updateDisciplineHud, updateActivityHud, updateTrailHud, refreshMenu } from './HudSync';
import { buildTrails, trailDest, type TrailsNetwork, type TrailDef } from '../world/Trails';
import { buildResorts, buildTrailRefuges, resortBuildingDefs, resortDest, type ResortDef, type TrailRefuge } from '../world/Resorts';
import { ResortViews } from '../render/ResortViews';
import { TrailViews } from '../render/TrailViews';
import { NpcViews } from '../render/NpcViews';
import type { Vec3 } from '../physics/Terrain';
import { camBlockedAt, buildPanelObstacles, shortPadName, saveExport, saveImport, toggleGuideFlow, guideToFlow, stopGuideFlow, updateGpsFlow } from './GameExtras';
import { WeatherSim } from './Weather';
import { WeatherFx } from '../render/WeatherFx';
import { AudioEngine } from '../audio/AudioEngine';
import { PerfMeter } from './PerfMeter';
import { bindAudio, effectiveSnow, initAtmosphere, updateAtmosphere, updateAtmosphereUi, weatherAuto, weatherPick, timeDynamic, setHour, setHeadlamp, setMix, setMute, startPerfTest } from './Atmosphere';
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
  readonly minimap: Minimap;
  readonly gpsViews: GpsViews;
  readonly save: SaveStore;
  readonly rig: CameraRig;
  readonly player: PlayerView;
  readonly spray: SnowSpray;
  readonly touch: TouchControls;
  readonly contactShadow: ContactShadow;
  readonly nightLights: NightLights;
  readonly weather = new WeatherSim(9);
  readonly perf = new PerfMeter();
  readonly audio = new AudioEngine();
  readonly weatherFx: WeatherFx;
  fogBase = 0.0001;
  readonly featureViews: WorldFeatureViews;
  readonly lookPreview: LookPreview;
  readonly features: WorldFeatures;
  readonly ramps: RampField;
  readonly terrain: FeatureTerrain;
  readonly dm: DisciplineManager;
  readonly activities: ActivityDef[];
  readonly runner = new ActivityRunner();
  readonly progress: Progress;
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
  /** Destination du GPS (guidage actif), ou null. */
  guide: { dest: MapDest } | null = null;
  /** Trace du dernier parcours (GPS) : points monde x/z. */
  gpsTrace: Array<{ x: number; z: number }> = [];
  private lastPadConnected = false;
  private lastPadName = '';
  private lastRigMode = 'ground';
  /** Volumes des panneaux de piste (depart, bifurcation) pour la collision camera. */
  camObstacles: Array<{ x: number; z: number; r: number; y: number; h: number }> = [];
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
  private lastJumps = 0;
  private lastDist = 0;
  private pendingDist = 0;
  private trailRun: { id: string; dist: number; done: boolean } | null = null;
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
  constructor(canvas: HTMLCanvasElement, save: SaveStore) {
    this.save = save;
    this.progress = new Progress(save.storage());
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(0xbfd6ee);
    this.spawn = this.hf.findSpawn();
    this.features = buildWorldFeatures(this.hf, this.spawn);
    this.ramps = new RampField(this.features.ramps);
    this.terrain = new FeatureTerrain(this.hf, this.ramps);
    this.activities = buildActivities(this.hf, this.features, this.spawn);
    const snowTex = createSnowTexture();
    this.props = new WorldProps(this.hf, this.biome);
    this.props.addClearing(this.spawn.x, this.spawn.z, 24);
    this.lifts = buildLifts(this.hf, this.spawn);
    this.trails = buildTrails(this.hf, this.lifts, this.spawn);
    this.resorts = buildResorts(this.hf, this.lifts);
    this.trailRefuges = buildTrailRefuges(this.hf, this.trails);
    this.props.setTrails(this.trails);
    const groomTracks = this.trails.trails
      .filter((t) => t.type === 'groomed' || t.type === 'mogul')
      .map((t) => ({ points: t.points, discipline: 'trail', halfWidth: t.width / 2 + 1.5 }));
    this.streamer = new TerrainStreamer(this.scene, this.hf, this.biome, this.props, snowTex, QUALITY_PRESETS[this.settings.data.quality].stream, {
      areas: this.features.areas,
      tracks: [...this.features.tracks, ...groomTracks],
    });
    this.sky = new Sky(this.scene);
    this.sky.setShadows(true);
    const probe = (x: number, z: number, y: number, r: number) => this.props.probe(x, z, y, r);
    this.dm = new DisciplineManager(this.terrain, probe, this.features);
    this.rig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight), this.terrain);
    this.rig.sensitivity = this.settings.data.sensitivity;
    this.rig.blocker = (x, y, z) => this.camBlocked(x, y, z);
    this.player = new PlayerView(this.scene, this.terrain);
    this.spray = new SnowSpray(this.scene);
    this.contactShadow = new ContactShadow(this.scene, this.terrain);
    this.nightLights = new NightLights(this.scene);
    this.nightLights.setSites([
      ...this.resorts.map((r) => ({ x: r.x, y: this.hf.heightAt(r.x, r.z), z: r.z })),
      ...this.trailRefuges.map((r) => ({ x: r.x, y: r.y, z: r.z })),
    ]);
    this.featureViews = new WorldFeatureViews(this.scene, this.hf, this.features);
    this.posts = new PostFX(this.renderer, this.scene, this.rig.camera);
    this.weatherFx = new WeatherFx(this.scene);
    this.liftSys = new LiftSystem(this.lifts);
    this.liftViews = new LiftViews(this.scene, this.hf, this.lifts);
    this.trailViews = new TrailViews(this.scene, this.hf, this.trails, this.activities.map((a) => ({ x: a.site.x, z: a.site.z, yaw: a.site.yaw, discipline: a.discipline })));
    this.resortViews = new ResortViews(this.scene, this.resorts, this.trailRefuges);
    this.npcViews = new NpcViews(this.scene, this.hf, this.lifts, this.trails, this.resorts);
    this.camObstacles = buildPanelObstacles(this.hf, this.trails);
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
        const has = this.features.currentAt(x, y, z, out);
        if (!has) {
          out.x = 0;
          out.y = 0;
          out.z = 0;
        }
        return has;
      },
      wind: { x: 0, z: 0 },
      landingRadiusAt: (x, z) => {
        const zone = this.features.landingAt(x, z);
        if (!zone) return 0;
        if (this.progress.level() < (ZONE_LEVEL[zone.id] ?? 0)) return 0;
        return zone.r;
      },
    };
    void this.airScratch;
    this.equip = new EquipmentStore(this.progress, save.equipKey(), (json) => save.mirrorEquip(json));
    this.applyEquipment();
    applyLook(this);
    this.input = new Input(canvas, this.settings);
    this.touch = new TouchControls(this.input, { onCycleDiscipline: () => this.cycleDiscipline() });
    this.input.onGamepadChange = (kind, name) => {
      if (kind === 'connected') {
        this.lastPadConnected = true;
        this.lastPadName = name;
        this.hud.toast(`Manette connectée : ${shortPadName(name)} — stick gauche pour diriger, stick droit pour la caméra`, 3600);
      } else {
        this.lastPadConnected = false;
        this.hud.toast('Manette déconnectée', 2200);
      }
      this.refreshMenu();
    };
    this.hud.onStopGps = () => this.stopGuide();
    this.menu = new Menu({
      onResume: () => this.closeMenu(),
      onCamera: (m) => this.setCamera(m),
      onQuality: (q) => this.setQuality(q),
      onSensitivity: (v) => {
        this.settings.data.sensitivity = v;
        this.rig.sensitivity = v;
        this.settings.save();
      },
      onInvertY: (v) => {
        this.settings.data.invertY = v;
        this.settings.save();
        this.hud.toast(`Axe Y souris : ${v ? 'inversé' : 'normal'}`, 1600);
      },
      onMinimap: (v) => {
        this.settings.data.minimap = v;
        this.settings.save();
        this.minimap.setVisible(v && this.phase === 'playing');
        this.hud.toast(`Mini-carte : ${v ? 'affichée' : 'masquée'} (N)`, 1600);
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
      onActionKey: (id, slot, code) => this.handleActionKey(id, slot, code),
      onActionClear: (id, slot) => {
        this.settings.clearActionKey(id, slot);
        this.input.flush();
        this.refreshMenu();
      },
      onResetBindings: () => {
        this.settings.resetBindings();
        this.input.flush();
        this.hud.toast('Touches remises par défaut', 1800);
        this.refreshMenu();
      },
      onLayout: (l) => this.handleLayout(l),
      onPadEnabled: (v) => {
        this.settings.data.gamepad.enabled = v;
        this.settings.save();
        this.input.flush();
        this.hud.toast(`Manette : ${v ? 'activée' : 'désactivée'}`, 1600);
        this.refreshMenu();
      },
      onPadDeadzone: (v) => {
        this.settings.data.gamepad.deadzone = v;
        this.settings.save();
      },
      onPadSensitivity: (v) => {
        this.settings.data.gamepad.sensitivity = v;
        this.settings.save();
      },
      onPadInvert: (v) => {
        this.settings.data.gamepad.invertY = v;
        this.settings.save();
      },
      onPadVibrate: (v) => {
        this.settings.data.gamepad.vibrate = v;
        this.settings.save();
        if (v) this.input.rumble(0.4, 0.2, 120);
      },
      onPadKey: (id, slot, button) => this.handlePadKey(id, slot, button),
      onPadClear: (id, slot) => {
        this.settings.clearPadKey(id, slot);
        this.input.flush();
        this.refreshMenu();
      },
      onPadReset: () => {
        this.settings.resetPadBindings();
        this.input.flush();
        this.hud.toast('Boutons de la manette réinitialisés', 1800);
        this.refreshMenu();
      },
      onTrailMap: (id) => this.openTrail(id, false),
      onTrailGo: (id) => this.openTrail(id, true),
      onTrailGuide: (id) => this.guideTo(`piste-${id}`, true),
      onActGuide: (id) => this.guideTo(`act-${id}`, true),
      onLook: (id) => this.handleLook(id),
      onLookDisc: (d) => {
        this.menu.lookDisc = d;
        this.syncLookPreview();
      },
      onProfileCreate: (name) => this.handleProfileCreate(name),
      onProfileSwitch: (id) => this.handleProfileSwitch(id),
      onProfileDelete: (id) => this.handleProfileDelete(id),
      onExport: () => this.exportSave(),
      onImportText: (text) => this.importSave(text),
      onWeatherAuto: (v) => weatherAuto(this, v),
      onWeather: (id) => weatherPick(this, id),
      onTimeDynamic: (v) => timeDynamic(this, v),
      onHour: (h) => setHour(this, h),
      onHeadlamp: (v) => setHeadlamp(this, v),
      onMix: (b, v) => setMix(this, b, v),
      onMute: (v) => setMute(this, v),
      onPerfTest: () => startPerfTest(this),
    });
    this.map = new MapView(
      this.hf,
      () => this.closeMap(),
      (dest) => this.teleportTo(dest),
      (dest) => this.toggleGuide(dest),
    );
    this.map.setTrails(this.trails.trails);
    this.map.setLifts(this.lifts);
    this.map.setResorts(this.resorts);
    this.map.setDestinations(this.mapDests);
    this.minimap = new Minimap(this.map);
    this.gpsViews = new GpsViews(this.scene);
    this.lookPreview = new LookPreview(byId<HTMLCanvasElement>('look-preview'), this.dm.view(), this.equip);
    this.syncLookPreview();
    byId('btn-start').addEventListener('click', () => this.startGame());
    byId('btn-start-map').addEventListener('click', () => this.openMap('start'));
    canvas.addEventListener('click', () => {
      if (this.phase === 'playing' && !this.input.locked) this.requestLock();
    });
        window.addEventListener('resize', () => this.onResize());
    bindAudio(this);
    initAtmosphere(this);
    this.placeAt('ski', this.spawn.x, this.spawn.z, this.spawn.yaw);
    this.onResize();
    this.applyQuality(this.settings.data.quality, false);
    this.refreshMenu();
  }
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
  readonly loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const dtRaw = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(dtRaw, 0, 0.1);
    this.elapsed += dt;
    this.perf.sample(dtRaw);
    this.frameMs = this.perf.frameMs;
    this.fps = this.perf.fps;
    this.frames++;
    this.step(dt, now / 1000);
    this.renderer.autoClear = true;
    this.posts.render(dt);
    if (this.phase === 'menu' && this.menu.visible && this.menu.activeTab === 'looks') this.lookPreview.render(dt);
  };
  step(dt: number, time: number): void {
    if (this.phase === 'loading') return;
    this.input.update(dt);
    const padOn = this.input.padConnected;
    if (padOn !== this.lastPadConnected) {
      this.lastPadConnected = padOn;
      if (padOn && this.lastPadName === '') {
        this.lastPadName = this.input.pad.activeId ?? 'Manette';
        this.hud.toast(`Manette détectée : ${shortPadName(this.lastPadName)} — stick gauche pour diriger, stick droit pour la caméra`, 3600);
      }
      this.lastPadName = padOn ? this.input.pad.activeId ?? '' : '';
      this.refreshMenu();
    }
    this.sky.tick(time);
    updateAtmosphere(this, dt);
    this.liftViews.update(dt, time);
    this.trailViews.update(dt, time);
    this.resortViews.update(time);
    this.npcViews.update(dt, time);
    if (this.input.actionPressed('menu')) {
      if (this.phase === 'playing') this.openMenu();
      else if (this.phase === 'menu') this.closeMenu();
    }
    if (this.input.actionPressed('map')) {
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
    if (this.phase === 'playing') {
      if (this.input.actionPressed('camera')) this.setCamera(nextCameraMode(this.rig.mode));
      if (this.input.actionPressed('minimap')) {
        this.settings.data.minimap = !this.settings.data.minimap;
        this.settings.save();
        this.minimap.setVisible(this.settings.data.minimap);
        this.hud.toast(`Mini-carte : ${this.settings.data.minimap ? 'affichée' : 'masquée'} (N)`, 1500);
      }
    }
    if (this.phase === 'playing') {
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
    const ride = this.liftSys.ride();
    if (ride) {
      this.stepLiftRide(ride, dt, time);
      return;
    }
    if (this.input.actionPressed('jump')) this.pendingJump = true;
    this.input.actionPressed('forward');
    const left = this.input.actionDown('left');
    const right = this.input.actionDown('right');
    const keySteer = (right ? 1 : 0) - (left ? 1 : 0);
    const vSteer = this.input.virtualSteer;
    const targetSteer = Math.abs(this.input.padSteer) > 0.05 ? this.input.padSteer : Math.abs(vSteer) > 0.05 ? vSteer : keySteer;
    this.steer = damp(this.steer, clamp(targetSteer, -1, 1), 11, dt);
    const inp = this.frameInput;
    inp.steer = this.steer;
    inp.forward = this.input.actionDown('forward');
    inp.back = this.input.actionDown('back');
    inp.tuck = this.input.actionDown('tuck');
    inp.brake = this.input.actionDown('brake');
    inp.jump = this.input.actionDown('jump') || this.pendingJump;
    inp.recover = this.input.actionDown('recover');
    for (const id of DISCIPLINE_IDS) {
      if (this.input.actionPressed(`disc:${id}` as ActionId)) this.trySwitch(id);
    }
    this.acc += dt;
    const fixed = PHYS.fixedDt;
    let n = 0;
    const events: ActivityEvent[] = [];
    let landedAt: { x: number; z: number } | null = null;
    while (this.acc >= fixed && n < 12) {
      const cur = this.dm.view();
      this.stepCtx.snow = effectiveSnow(this, this.biome.snowAt(cur.pos.x, cur.pos.z));
      const before = cur;
      this.dm.step(inp, fixed, this.stepCtx);
      const after = this.dm.view();
      let landed: { x: number; z: number } | null = null;
      const wasAir =
        before.mode === 'flying' || (this.dm.current === 'speedriding' && before.mode === 'air');
      if (wasAir && after.mode !== 'flying' && after.mode !== 'air') {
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
    // Alpinisme : le sommet est valide en arrivant a pied / en escalade.
    if (this.dm.current === 'alpinism' && v.mode === 'ground') {
      const sz = this.features.landingAt(v.pos.x, v.pos.z);
      if (sz && sz.summit && !this.progress.data.visited.includes(sz.id)) this.onFlightLanded({ x: v.pos.x, z: v.pos.z });
    }
    if (v.mode === 'crashed' && this.lastRigMode !== 'crashed') this.input.rumble(0.55, 0.3, 220);
    this.lastRigMode = v.mode;
    if (this.lastDisc !== this.dm.current) {
      this.lastDisc = this.dm.current;
      this.rig.reset();
      this.spray.reset();
    }
    this.trackRun(v, dt);
    this.nearBuilding = this.props.nearestBuilding(v.pos.x, v.pos.z, 12);
    this.nearLift = v.mode === 'ground' ? this.liftSys.nearest(v.pos.x, v.pos.z, 11) : null;
    if (this.input.actionPressed('interact')) {
      if (this.nearLift) this.embarkLift(this.nearLift.lift, this.nearLift.side);
      else if (this.nearBuilding) this.setCheckpoint(this.nearBuilding);
      else this.hud.toast('Aucune remontée ni refuge à proximité', 1800);
    }
    const mouse = this.input.consumeMouse();
    if (mouse.dx !== 0 || mouse.dy !== 0) this.rig.addMouse(mouse.dx, mouse.dy);
    const wheel = this.input.consumeWheel();
    if (wheel !== 0) this.rig.addZoom(wheel);
    this.rig.update(v, dt, time);
    this.updateGps(v, dt, time);
    const tr = this.dm.transition;
    if (tr) this.player.setTransition(tr.from, tr.to, clamp(tr.t, 0, 1));
    else this.player.setTransition(null, null, 0);
    this.player.setAnimInput({ steer: inp.steer, forward: inp.forward, back: inp.back, tuck: inp.tuck, brake: inp.brake, jump: inp.jump });
    this.player.update(this.dm.current, v, dt);
    this.contactShadow.update(v, dt);
    this.nightLights.update(time, this.sky.look.night, v.pos.x, v.pos.z);
    const groundSpray = this.dm.current === 'ski' || this.dm.current === 'snowboard' || this.dm.current === 'sled';
    this.spray.update(v, groundSpray && inp.brake, dt, this.terrain);
    this.featureViews.update(time);
    this.updateWorldStreaming();
    if (this.runner.run && this.runner.run.status !== 'running') {
      this.activityClearIn -= dt;
      if (this.activityClearIn <= 0) this.stopActivity();
    }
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
      } else if (this.dm.current === 'alpinism' && v.mode === 'ground') {
        const a = this.dm.controllers.alpinism.state as { climbing: boolean; stamina: number };
        hint = `${a.climbing ? 'W — Grimper prise par prise' : 'W — Marcher vers la voie / le sommet'} · Endurance ${Math.round(a.stamina)} %`;
      } else if (this.dm.current === 'speedriding' && v.mode === 'air') {
        hint = 'Espace — Nouvelle prise d’air · posez-vous sur une pente';
      } else if (this.dm.current === 'speedriding' && v.mode === 'ground' && v.speed < 4) {
        hint = 'W — Pousser pour prendre de la vitesse, puis Espace pour la prise d’air';
      } else if (this.dm.current === 'skating' && v.mode === 'ground' && v.speed < 1.4) {
        hint = 'W — Pousser · A/D — Virages sur carres · Espace — Saut · S/Ctrl — Dérapage';
      } else if (this.dm.current === 'vtt' && v.mode === 'ground' && v.speed < 1.4) {
        hint = 'W — Pédaler · A/D — Diriger · Espace — Saut · S/Ctrl — Dérapage';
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
      updateAtmosphereUi(this);
      this.updateActivityHud();
      updateTrailHud(this);
      this.updateDestBanner(dt);
      this.minimap.setVisible(this.settings.data.minimap);
      if (this.settings.data.minimap) {
        this.minimap.update({ x: v.pos.x, z: v.pos.z, yaw: v.yaw }, this.guide ? { x: this.guide.dest.x, z: this.guide.dest.z } : null);
      }
      this.map.updateMarker({
        x: v.pos.x,
        z: v.pos.z,
        yaw: v.yaw,
        altitude: v.pos.y,
        massif: this.hf.massifNameAt(v.pos.x, v.pos.z),
      });
    }
    if (this.destBannerT > 0) {
      this.destBannerT -= dt;
      if (this.destBannerT <= 0) this.hud.setDest(null);
    }
  }
  updateDisciplineHud(): void { updateDisciplineHud(this); }
  updateActivityHud(): void { updateActivityHud(this); }
  updateTrailHud(): void { updateTrailHud(this); }
  /** Bouton tactile « Disc. » : passe a la discipline suivante disponible. */
  cycleDiscipline(): void {
    const id = this.dm.current;
    const idx = DISCIPLINE_IDS.indexOf(id);
    for (let k = 1; k <= DISCIPLINE_IDS.length; k++) {
      const next = DISCIPLINE_IDS[(idx + k) % DISCIPLINE_IDS.length];
      const chk = this.dm.canSwitch(next);
      if (chk.ok) {
        this.trySwitch(next);
        return;
      }
    }
    const next = DISCIPLINE_IDS[(idx + 1) % DISCIPLINE_IDS.length];
    const chk = this.dm.canSwitch(next);
    this.hud.toast(chk.reason ?? 'Changement impossible', 1800);
  }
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
    if (chk.launch) {
      const req = ZONE_LEVEL[chk.launch.id] ?? 0;
      if (req > 0 && this.progress.level() < req) {
        this.hud.toast(`Zone verrouillée : niveau ${req} requis (${chk.launch.name})`, 2800);
        return;
      }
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
  /** Achat / equipement d'un element d'apparence (onglet Tenues). */
  handleLook(id: string): void {
    const it = lookItem(id);
    if (!it) return;
    if (!this.progress.isLookOwned(id)) {
      const res = this.progress.buyLook(id);
      if (!res.ok) {
        this.hud.toast(res.reason ?? 'Tenue indisponible', 2800);
        this.refreshMenu();
        return;
      }
      this.hud.toast(`Acheté : ${it.name}`, 2000);
    }
    if (this.progress.equipLook(id)) {
      applyLook(this);
      this.hud.toast(`Équipé : ${it.name}`, 2000);
    }
    this.refreshMenu();
    this.syncLookPreview();
  }
  /** Met a jour l'apercu 3D du menu (tenue equipee, discipline affichee). */
  syncLookPreview(): void {
    this.lookPreview.setLook(resolveLook(this.progress.lookEquipped()));
    this.lookPreview.setDiscipline(this.menu.lookDisc);
    this.lookPreview.setEquipment(this.equip);
    this.lookPreview.render(0.016);
  }
  /**
   * Obstacle pour la camera : terrain, batiments, pylones, gares amont, arbres,
   * rochers et panneaux de piste. Chaque volume est elargi d'environ 1 m : un
   * point libre est donc a au moins 1 m de la surface de l'objet.
   * Les gares aval sont des zones sans collision de camera (quai ouvert) : le
   * joueur y arrive cote exterieur, face a la pente, et la camera reste degagee.
   */
  camBlocked(x: number, y: number, z: number): boolean {
    return camBlockedAt(this, x, y, z);
  }
  /** Suivi de progression : sauts, distance parcourue, pistes decouvertes. */
  private trackRun(v: RigState, dt: number): void {
    if (v.jumps < this.lastJumps) this.lastJumps = v.jumps;
    if (v.jumps > this.lastJumps) {
      const d = v.jumps - this.lastJumps;
      this.lastJumps = v.jumps;
      trackMetric(this, 'jumps', d);
    }
    if (v.distance < this.lastDist) {
      this.lastDist = v.distance;
      this.pendingDist = 0;
    }
    const dd = v.distance - this.lastDist;
    this.lastDist = v.distance;
    if (v.mode === 'ground' && dd > 0 && dd < 60) {
      this.pendingDist += dd;
      if (this.pendingDist >= 25) {
        const n = Math.round(this.pendingDist);
        this.pendingDist = 0;
        trackMetric(this, 'distance', n);
      }
    }
    const lastPt = this.gpsTrace[this.gpsTrace.length - 1];
    if (!lastPt || Math.hypot(v.pos.x - lastPt.x, v.pos.z - lastPt.z) >= 25) {
      this.gpsTrace.push({ x: v.pos.x, z: v.pos.z });
      if (this.gpsTrace.length > 5000) this.gpsTrace.shift();
      if (this.map.visible) this.map.setTrace(this.gpsTrace);
    }
    const hit = v.mode === 'crashed' ? null : this.trails.trailAt(v.pos.x, v.pos.z, 1.5);
    if (!hit) {
      this.trailRun = null;
      return;
    }
    if (!this.trailRun || this.trailRun.id !== hit.trail.id) {
      this.trailRun = { id: hit.trail.id, dist: 0, done: false };
    }
    if (this.trailRun.done) return;
    this.trailRun.dist += Math.max(0, dd);
    if (this.trailRun.dist >= 40 || (this.trailRun.dist > 0 && dt < 0.2 && this.trailRun.dist >= 40)) {
      this.trailRun.done = true;
      const res = this.progress.discoverTrail(hit.trail.id, v.maxSpeed);
      if (res.first) this.hud.toast(`Piste découverte : ${hit.trail.name} · +${res.xp} XP`, 2400);
      trackMetric(this, 'trails', 1);
    }
  }
  handleActionKey(id: ActionId, slot: number, code: string): void {
    const res = this.settings.setActionKey(id, slot, code);
    if (!res.ok) this.hud.toast(res.reason ?? 'Touche refusée', 3000);
    else this.hud.toast(`${actionLabel(id)} : ${this.settings.keyLabel(code)}`, 2200);
    this.input.flush();
    this.refreshMenu();
  }
  handleLayout(l: KeyboardLayout): void {
    this.settings.setLayout(l);
    this.hud.toast(`Profil clavier : ${l.toUpperCase()} — libellés des touches mis à jour`, 2200);
    this.refreshMenu();
  }
  handlePadKey(id: ActionId, slot: number, button: number): void {
    const res = this.settings.setPadKey(id, slot, button);
    if (!res.ok) this.hud.toast(res.reason ?? 'Bouton refusé', 3000);
    else this.hud.toast(`${actionLabel(id)} (manette) : ${padButtonLabel(button)}`, 2200);
    this.input.flush();
    this.refreshMenu();
  }
  /** Texte d'etat de la manette pour le menu. */
  padStatusText(): string {
    if (!this.settings.data.gamepad.enabled) return 'Manette désactivée';
    const id = this.input?.pad?.activeId ?? null;
    if (id) return `Connectée : ${shortPadName(id)}`;
    const n = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? Array.from(navigator.getGamepads()).filter(Boolean).length : 0;
    return n > 0 ? `${n} manette(s) détectée(s) — appuyez sur un bouton pour l’activer` : 'Aucune manette détectée (branchez-la puis appuyez sur un bouton)';
  }
  /** Active le guidage vers une destination (ou l'arrete si elle est deja guidee). */
  toggleGuide(dest: MapDest, closeMenuAfter = false): void {
    toggleGuideFlow(this, dest, closeMenuAfter);
  }
  /** Active le guidage vers une destination par son id. */
  guideTo(destId: string, closeMenuAfter = false): void {
    guideToFlow(this, destId, closeMenuAfter);
  }
  stopGuide(silent = false): void {
    stopGuideFlow(this, silent);
  }
  /** Mise a jour du GPS (HUD, fleche de bord, reperes au sol). */
  updateGps(v: RigState, _dt: number, time: number): void {
    updateGpsFlow(this, v, time);
  }
  /** Dernier export (nom du fichier, contenu JSON) — utilise par les tests et l'interface. */
  lastExport: { name: string; text: string } | null = null;
  exportSave(): void {
    saveExport(this);
  }
  importSave(text: string): void {
    saveImport(this, text);
  }
  handleProfileCreate(name: string): void {
    void this.save.createProfile(name).then((p) => {
      this.menu.setSaveNote(`Profil créé : « ${p.name} ». Cliquez sur « Charger » pour l’utiliser (la page se recharge).`);
      this.refreshMenu();
    });
  }
  handleProfileSwitch(id: string): void {
    const p = this.save.profiles().find((x) => x.id === id);
    if (!p) return;
    if (!window.confirm(`Charger le profil « ${p.name} » ?\n\nLa page va se recharger. La progression actuelle est déjà enregistrée dans le profil actif.`)) return;
    void this.save
      .flush()
      .then(() => this.save.switchProfile(id))
      .then((res) => {
        if (res.ok) window.location.reload();
        else {
          this.menu.setSaveNote(`Changement refusé : ${res.reason ?? 'erreur'}`);
          this.hud.toast(res.reason ?? 'Changement impossible', 2600);
        }
      });
  }
  handleProfileDelete(id: string): void {
    const p = this.save.profiles().find((x) => x.id === id);
    if (!p) return;
    if (!window.confirm(`Supprimer définitivement le profil « ${p.name} » et sa progression ?`)) return;
    void this.save.deleteProfile(id).then((res) => {
      if (!res.ok) {
        this.menu.setSaveNote(`Suppression refusée : ${res.reason ?? 'erreur'}`);
        return;
      }
      this.menu.setSaveNote(`Profil supprimé : « ${p.name} ».`);
      this.refreshMenu();
    });
  }
  /** Applique les stats et couleurs des equipements a toutes les disciplines. */
  applyEquipment(): void {
    for (const d of DISCIPLINE_IDS) {
      this.dm.setStats(d, this.equip.stats(d));
      this.player.setPalette(d, this.equip.equippedItem(d).palette);
    }
  }
  refreshMenu(): void { refreshMenu(this); }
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
