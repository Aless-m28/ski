import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du parapente.
 * - Au sol : le joueur court face a la pente et gonfle progressivement la voile
 *   (deploy 0 -> 1 en ~1,5 s). Quand la voile est gonflee, qu'il a assez de
 *   vitesse et que le sol se derobe devant lui, il decolle.
 * - En vol : portance/trainee (finesse elevee), virage aux commandes, freins
 *   (back) pour ralentir, barre (forward) pour accelerer, thermiques et
 *   subsidence via ctx.airAt. Atterrissage uniquement dans une zone de pose.
 */

export type ParagliderMode = 'ground' | 'flying' | 'crashed';

export interface ParagliderState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  /** Inclinaison laterale (rad, > 0 = virage a droite). */
  bank: number;
  /** Angle d'attaque (rad). */
  alpha: number;
  /** Gonflage de la voile 0..1. */
  deploy: number;
  mode: ParagliderMode;
  grounded: boolean;
  airTime: number;
  crashTimer: number;
  crashReason: string;
  lastImpact: number;
  jumps: number;
  landings: number;
  crashes: number;
  distance: number;
  maxSpeed: number;
  speed: number;
  agl: number;
  climb: number;
  pitch: number;
  lean: number;
  slopeAngle: number;
  snow: SnowType;
  slip: number;
  carve: number;
  edge: number;
  /** Vitesse de course au sol (m/s). */
  runSpeed: number;
  /** Horloge interne pour la turbulence deterministe. */
  t: number;
}

export const PG = {
  g: 9.81,
  fixedDt: 1 / 120,
  kD: 0.0778,
  alphaBase: 0.0,
  alphaBrake: 0.38,
  alphaBar: -0.25,
  alphaMin: -0.32,
  alphaMax: 0.45,
  alphaRate: 3.2,
  bankRate: 3.0,
  inflateTime: 1.5,
  runAccel: 4.5,
  runMax: 5.5,
  runFriction: 2.0,
  runTurn: 0.8,
  launchSpeed: 4.0,
  launchBoost: 9.0,
  launchDeploy: 0.85,
  launchSlope: 0.24,
  airResponse: 1.8,
  turbulence: 0.32,
  maxLandingSink: 9.0,
  crashDelay: 0.25,
  crashAuto: 2.5,
} as const;

const LIMIT = 24000 - 150;

export function createParagliderState(): ParagliderState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    bank: 0,
    alpha: PG.alphaBase,
    deploy: 0,
    mode: 'ground',
    grounded: true,
    airTime: 0,
    crashTimer: 0,
    crashReason: '',
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    distance: 0,
    maxSpeed: 0,
    speed: 0,
    agl: 0,
    climb: 0,
    pitch: 0,
    lean: 0,
    slopeAngle: 0,
    snow: 'packed',
    slip: 0,
    carve: 0,
    edge: 0,
    runSpeed: 0,
    t: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 1, z: 0 };
const airOut: Vec3 = { x: 0, y: 0, z: 0 };

export class ParagliderPhysics implements Controller<ParagliderState> {
  readonly id = 'paraglider' as const;
  readonly state: ParagliderState = createParagliderState();
  /** [finesse, stabilite, vitesse] 0..1. */
  private stats: [number, number, number] = [0.45, 0.5, 0.4];
  public probe: CollisionProbe | null;
  /** Court delai apres un releve pendant lequel aucune chute ne peut etre declenchee. */
  private grace = 0;

  constructor(
    public terrain: TerrainLike,
    probe: CollisionProbe | null = null,
  ) {
    this.probe = probe;
  }

  setStats(stats: readonly [number, number, number]): void {
    this.stats = [clamp(stats[0], 0, 1), clamp(stats[1], 0, 1), clamp(stats[2], 0, 1)];
  }

  place(x: number, z: number, yaw: number, speed = 0): void {
    const s = this.state;
    s.pos.x = clamp(x, -LIMIT, LIMIT);
    s.pos.z = clamp(z, -LIMIT, LIMIT);
    s.pos.y = this.terrain.heightAt(s.pos.x, s.pos.z);
    s.vel.x = Math.sin(yaw) * speed;
    s.vel.y = 0;
    s.vel.z = Math.cos(yaw) * speed;
    s.yaw = wrapAngle(yaw);
    s.bank = 0;
    s.alpha = PG.alphaBase;
    s.deploy = 0;
    s.mode = 'ground';
    s.grounded = true;
    s.airTime = 0;
    s.crashTimer = 0;
    s.crashReason = '';
    s.lastImpact = 0;
    s.speed = speed;
    s.runSpeed = speed;
    s.agl = 0;
    s.climb = 0;
    s.pitch = 0;
    s.lean = 0;
    s.slip = 0;
    s.carve = 0;
    s.edge = 0;
    s.t = 0;
  }

  /**
   * Deploiement en vol (depassement depuis une autre discipline aerienne) :
   * la voile part a moitie gonflee puis s'ouvre progressivement (deploy 0.3 -> 1).
   */
  placeInAir(x: number, y: number, z: number, vx: number, vy: number, vz: number, yaw: number): void {
    const s = this.state;
    s.pos.x = clamp(x, -LIMIT, LIMIT);
    s.pos.y = y;
    s.pos.z = clamp(z, -LIMIT, LIMIT);
    s.vel.x = vx * 0.6;
    s.vel.y = Math.min(vy, -1);
    s.vel.z = vz * 0.6;
    s.yaw = wrapAngle(yaw);
    s.bank = 0;
    s.alpha = PG.alphaBase;
    s.deploy = 0.3;
    s.mode = 'flying';
    s.grounded = false;
    s.airTime = 0;
    s.crashTimer = 0;
    this.grace = 0;
    s.crashReason = '';
    s.lastImpact = 0;
    s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    s.runSpeed = 0;
    s.agl = 0;
    s.climb = s.vel.y;
    s.pitch = 0;
    s.lean = 0;
    s.slip = 0;
    s.carve = 0;
    s.edge = 0;
    s.t = 0;
  }

  private land(s: ParagliderState, gh: number, impact: number): void {
    s.pos.y = gh;
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.mode = 'ground';
    s.grounded = true;
    s.airTime = 0;
    s.lastImpact = impact;
    s.landings++;
    s.bank = 0;
    s.alpha = PG.alphaBase;
    s.runSpeed = 0;
    s.pitch = 0;
    s.lean = 0;
    s.speed = 0;
    s.climb = 0;
    s.agl = 0;
  }

  /** Ecarte le joueur de l'obstacle de la chute : point libre vers le bas de la pente (12 m max). */
  private nudgeDownhill(s: ParagliderState, probe: CollisionProbe | null): void {
    const T = this.terrain;
    if (!probe) return;
    const hitAt = (x: number, z: number): boolean => !!probe(x, z, T.heightAt(x, z) + 0.7, 0.5);
    const n = T.normalAt(s.pos.x, s.pos.z, nrm);
    let dx = n.x;
    let dz = n.z;
    let dl = Math.hypot(dx, dz);
    if (dl < 1e-4) {
      dx = Math.sin(s.yaw);
      dz = Math.cos(s.yaw);
      dl = 1;
    }
    dx /= dl;
    dz /= dl;
    // Un obstacle peut etre juste devant (le vehicule s arrete au contact) : on recule aussi
    // quand le point courant est libre mais qu un obstacle est proche vers le bas de la pente.
    const blocked = (x: number, z: number): boolean => hitAt(x, z) || hitAt(x + dx * 0.75, z + dz * 0.75) || hitAt(x + dx * 1.5, z + dz * 1.5);
    if (!blocked(s.pos.x, s.pos.z)) return;
    const x0 = s.pos.x;
    const z0 = s.pos.z;
    for (const a of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ux = dx * ca - dz * sa;
      const uz = dx * sa + dz * ca;
      for (let d = 1; d <= 12; d += 0.5) {
        const nx = clamp(x0 + ux * d, -LIMIT, LIMIT);
        const nz = clamp(z0 + uz * d, -LIMIT, LIMIT);
        if (!hitAt(nx, nz) && !hitAt(nx + ux * 0.7, nz + uz * 0.7)) {
          s.pos.x = nx;
          s.pos.z = nz;
          s.pos.y = T.heightAt(nx, nz);
          return;
        }
      }
    }
    s.pos.x = clamp(x0 + dx * 2, -LIMIT, LIMIT);
    s.pos.z = clamp(z0 + dz * 2, -LIMIT, LIMIT);
    s.pos.y = T.heightAt(s.pos.x, s.pos.z);
  }

  private recover(s: ParagliderState, probe: CollisionProbe | null = null): void {
    s.mode = 'ground';
    s.grounded = true;
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.crashTimer = 0;
    s.crashReason = '';
    s.runSpeed = 0;
    s.deploy = 0;
    s.bank = 0;
    s.speed = 0;
    s.climb = 0;
    s.pitch = 0;
    s.lean = 0;
    this.nudgeDownhill(s, probe ?? this.probe);
    const n = this.terrain.normalAt(s.pos.x, s.pos.z, nrm);
    if (Math.hypot(n.x, n.z) > 0.05) s.yaw = Math.atan2(n.x, n.z);
    this.grace = 0.7;
  }

  private crash(s: ParagliderState, reason: string): void {
    s.mode = 'crashed';
    s.grounded = true;
    s.crashTimer = 0;
    s.crashReason = reason;
    s.crashes++;
    s.vel.x *= 0.15;
    s.vel.y = 0;
    s.vel.z *= 0.15;
    s.airTime = 0;
    s.deploy = 0;
    s.bank = 0;
    s.speed = 0;
    s.climb = 0;
    s.pitch = 0;
    s.lean = 0;
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const g = PG.g;
    const steerIn = clamp(input.steer, -1, 1);
    const probe = this.probe ?? ctx.probe;
    s.snow = ctx.snow;
    s.t += dt;
    if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);

    // --------------------------------------------------------------- chute
    if (s.mode === 'crashed') {
      s.crashTimer += dt;
      s.vel.x *= 1 - 4 * dt;
      s.vel.z *= 1 - 4 * dt;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y = T.heightAt(s.pos.x, s.pos.z);
      s.speed = 0;
      s.agl = 0;
      s.deploy = Math.max(0, s.deploy - dt * 2);
      if ((input.recover && s.crashTimer >= PG.crashDelay) || s.crashTimer >= PG.crashAuto) {
        this.recover(s, probe);
      }
      return;
    }

    // -------------------------------------------------------------- au sol
    if (s.mode === 'ground') {
      T.normalAt(s.pos.x, s.pos.z, nrm);
      s.slopeAngle = Math.acos(clamp(nrm.y, -1, 1));
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      let hs = s.vel.x * fx + s.vel.z * fz;
      if (input.forward) {
        hs += PG.runAccel * Math.max(0, 1 - Math.max(0, hs) / PG.runMax) * dt;
        s.deploy = Math.min(1, s.deploy + dt / PG.inflateTime);
      } else {
        // La voile se degonfle et le joueur ralentit jusqu'a l'arret.
        s.deploy = Math.max(0, s.deploy - dt / PG.inflateTime);
        hs = Math.abs(hs) <= PG.runFriction * dt ? 0 : hs - Math.sign(hs) * PG.runFriction * dt;
      }
      hs = clamp(hs, -1.5, PG.runMax);
      s.runSpeed = hs;
      s.yaw = wrapAngle(s.yaw - steerIn * PG.runTurn * clamp(Math.abs(hs) / 2.5, 0, 1) * dt);
      s.vel.x = Math.sin(s.yaw) * hs;
      s.vel.z = Math.cos(s.yaw) * hs;
      s.vel.y = 0;
      s.speed = Math.abs(hs);
      s.bank = damp(s.bank, 0, 6, dt);
      s.alpha = PG.alphaBase;
      s.pitch = 0;
      s.lean = 0;

      const nx = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      const nz = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      const ghNew = T.heightAt(nx, nz);
      const curGh = T.heightAt(s.pos.x, s.pos.z);
      s.pos.x = nx;
      s.pos.z = nz;
      s.pos.y = ghNew;
      s.agl = 0;
      s.distance += Math.hypot(s.vel.x * dt, s.vel.z * dt);
      if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;

      // Decollage : voile gonflee + vitesse suffisante + pente ou vide devant.
      const ghAhead = T.heightAt(nx + fx * 4, nz + fz * 4);
      const dropAhead = ghAhead < curGh - 0.15 || s.slopeAngle > PG.launchSlope;
      if (s.deploy >= PG.launchDeploy && hs >= PG.launchSpeed && dropAhead) {
        // La voile gonflee tracte le pilote jusqu'a sa vitesse de vol (~9 m/s).
        const launchV = Math.max(hs, PG.launchBoost);
        s.vel.x = fx * launchV;
        s.vel.z = fz * launchV;
        s.vel.y = 2.0;
        s.speed = launchV;
        s.mode = 'flying';
        s.grounded = false;
        s.airTime = 0;
        s.jumps++;
        s.alpha = 0.12;
        s.bank = 0;
        s.climb = s.vel.y;
        s.agl = Math.max(0, s.pos.y - ghAhead);
      }
      return;
    }

    // -------------------------------------------------------------- en vol
    s.airTime += dt;
    s.deploy = Math.min(1, s.deploy + dt / 0.3);

    let alphaTarget: number = PG.alphaBase;
    if (input.back || input.brake) alphaTarget = PG.alphaBrake;
    else if (input.forward) alphaTarget = PG.alphaBar;
    s.alpha = clamp(damp(s.alpha, alphaTarget, PG.alphaRate, dt), PG.alphaMin, PG.alphaMax);

    // Vitesse relative a l'air (thermiques et subsidence = air vertical).
    let airY = 0;
    if (ctx.airAt(s.pos.x, s.pos.y, s.pos.z, airOut)) airY = airOut.y;
    if (Math.hypot(s.vel.x, s.vel.z) < 0.5) {
      s.vel.x = Math.sin(s.yaw) * 2;
      s.vel.z = Math.cos(s.yaw) * 2;
    }
    // Vent horizontal : la vitesse relative a l'air en tient compte (derive).
    const wX = ctx.wind ? ctx.wind.x : 0;
    const wZ = ctx.wind ? ctx.wind.z : 0;
    const avx = s.vel.x - wX;
    const avy = s.vel.y - airY;
    const avz = s.vel.z - wZ;
    const v = Math.max(0.5, Math.hypot(avx, avy, avz));
    const vx = avx / v;
    const vy = avy / v;
    const vz = avz / v;

    // Virage : le pilote incline la voile, la portance inclinee fait tourner la trajectoire.
    // (Le cap est ensuite aligne sur la vitesse reelle : la voile ne glisse pas en crabe.)
    s.bank = damp(s.bank, steerIn * 0.6, PG.bankRate, dt);

    // Portance et trainee.
    const Cl = 1.25 + 1.0 * s.alpha;
    const finesseMul = 1.15 - 0.3 * this.stats[0];
    const Cd = (0.055 + 0.055 * Cl * Cl) * finesseMul;
    const kD = PG.kD * (1.15 - 0.3 * this.stats[2]);

    const dotUp = vy;
    let ux = -vx * dotUp;
    let uy = 1 - vy * dotUp;
    let uz = -vz * dotUp;
    const ul = Math.hypot(ux, uy, uz);
    if (ul < 1e-4) {
      ux = 0;
      uy = 1;
      uz = 0;
    } else {
      ux /= ul;
      uy /= ul;
      uz /= ul;
    }
    const sx = vy * uz - vz * uy;
    const sy = vz * ux - vx * uz;
    const sz = vx * uy - vy * ux;
    const cb = Math.cos(s.bank);
    const sb = Math.sin(s.bank);
    const ldx = ux * cb + sx * sb;
    const ldy = uy * cb + sy * sb;
    const ldz = uz * cb + sz * sb;

    const q = v * v;
    const aLift = kD * Cl * q * s.deploy;
    const aDrag = kD * Cd * q;
    let ax = ldx * aLift - vx * aDrag;
    let ay = -g + ldy * aLift - vy * aDrag;
    let az = ldz * aLift - vz * aDrag;

    // Turbulence deterministe (attenuee par la stabilite de la voile).
    const turb = PG.turbulence * (1.15 - 0.3 * this.stats[1]);
    ax += turb * (Math.sin(s.t * 1.7 + s.pos.x * 0.05) + 0.5 * Math.sin(s.t * 3.1 + s.pos.z * 0.07));
    az += turb * (Math.cos(s.t * 1.3 + s.pos.z * 0.06) + 0.5 * Math.sin(s.t * 2.7 + s.pos.x * 0.08));

    s.vel.x += ax * dt;
    s.vel.y += ay * dt;
    s.vel.z += az * dt;
    s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
    s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
    s.pos.y += s.vel.y * dt;
    {
      const hsTurn = Math.hypot(s.vel.x, s.vel.z);
      if (hsTurn > 1.5) s.yaw = Math.atan2(s.vel.x, s.vel.z);
    }

    const vg = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    const hsp = Math.hypot(s.vel.x, s.vel.z);
    s.speed = vg;
    s.climb = s.vel.y;
    s.pitch = Math.atan2(s.vel.y, Math.max(1.5, hsp));
    s.lean = -s.bank;
    s.edge = 0;
    s.slip = 0;
    s.carve = 0;
    s.distance += hsp * dt;
    if (vg > s.maxSpeed) s.maxSpeed = vg;

    // Obstacles.
    const hit = probe && this.grace <= 0 ? probe(s.pos.x, s.pos.z, s.pos.y + 0.7, 0.5) : null;
    if (hit) {
      const label = hit.label ?? (hit.kind === 'tree' ? 'Arbre' : hit.kind === 'rock' ? 'Rocher' : 'Bâtiment');
      this.crash(s, `Collision : ${label}`);
      s.pos.y = T.heightAt(s.pos.x, s.pos.z);
      return;
    }

    // Contact avec le sol.
    const gh = T.heightAt(s.pos.x, s.pos.z);
    s.agl = Math.max(0, s.pos.y - gh);
    if (s.pos.y <= gh) {
      const impact = -s.vel.y;
      if (this.grace > 0 || (ctx.landingRadiusAt(s.pos.x, s.pos.z) > 0 && s.vel.y > -PG.maxLandingSink)) {
        this.land(s, gh, impact);
      } else if (ctx.landingRadiusAt(s.pos.x, s.pos.z) > 0) {
        this.crash(s, 'Atterrissage trop dur');
        s.lastImpact = impact;
        s.pos.y = gh;
      } else {
        this.crash(s, 'Atterrissage hors zone');
        s.lastImpact = impact;
        s.pos.y = gh;
      }
    }
  }

  view(): RigState {
    const s = this.state;
    return {
      pos: s.pos,
      yaw: s.yaw,
      speed: s.mode === 'ground' ? Math.abs(s.runSpeed) : s.speed,
      mode: s.mode,
      grounded: s.mode === 'ground',
      lean: s.lean,
      edge: 0,
      slip: 0,
      carve: 0,
      pitch: s.pitch,
      slopeAngle: s.slopeAngle,
      snow: s.snow,
      crashTimer: s.crashTimer,
      crashReason: s.crashReason,
      lastImpact: s.lastImpact,
      jumps: s.jumps,
      landings: s.landings,
      crashes: s.crashes,
      distance: s.distance,
      maxSpeed: s.maxSpeed,
      deploy: s.deploy,
      climb: s.climb,
      agl: s.agl,
    };
  }
}
