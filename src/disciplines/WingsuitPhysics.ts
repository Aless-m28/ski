import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du wingsuit.
 * - Au sol : le joueur court sur la passerelle de decollage ; des que le sol se
 *   derobe sous ses pieds, il passe en vol et les ailes se deploient (deploy 0 -> 1).
 * - En vol : portance et trainee calculees a partir de l'angle d'attaque alpha.
 *   forward = plonger (accelerer), back = cabrer (ralentir), steer = incliner
 *   (virage). Atterrissage uniquement dans une zone de pose, sinon chute.
 */

export type WingsuitMode = 'ground' | 'flying' | 'crashed';

export interface WingsuitState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  /** Inclinaison laterale (rad, > 0 = virage a droite). */
  bank: number;
  /** Angle d'attaque (rad). */
  alpha: number;
  /** Deploiement des ailes 0..1. */
  deploy: number;
  mode: WingsuitMode;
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
  /** Vitesse horizontale au sol (m/s). */
  runSpeed: number;
}

export const WING = {
  g: 9.81,
  fixedDt: 1 / 120,
  kD: 0.0324,
  alphaBase: 0.1,
  alphaDive: -0.08,
  alphaFlare: 0.42,
  alphaMin: -0.14,
  alphaMax: 0.5,
  alphaRate: 3.0,
  bankRate: 4.0,
  deployTime: 0.55,
  runAccel: 6.0,
  runMax: 7.0,
  runFriction: 3.2,
  runTurn: 0.9,
  airResponse: 1.1,
  crashDelay: 0.25,
  crashAuto: 2.5,
} as const;

const LIMIT = 24000 - 150;

export function createWingsuitState(): WingsuitState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    bank: 0,
    alpha: WING.alphaBase,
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
  };
}

const nrm: Vec3 = { x: 0, y: 1, z: 0 };
const airOut: Vec3 = { x: 0, y: 0, z: 0 };

export class WingsuitPhysics implements Controller<WingsuitState> {
  readonly id = 'wingsuit' as const;
  readonly state: WingsuitState = createWingsuitState();
  /** [portance, vitesse, maniabilite] 0..1. */
  private stats: [number, number, number] = [0.4, 0.35, 0.4];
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
    s.alpha = WING.alphaBase;
    s.deploy = 0;
    s.mode = 'ground';
    s.grounded = true;
    s.airTime = 0;
    s.crashTimer = 0;
    s.crashReason = '';
    s.lastImpact = 0;
    this.grace = 0;
    s.speed = speed;
    s.runSpeed = speed;
    s.agl = 0;
    s.climb = 0;
    s.pitch = 0;
    s.lean = 0;
    s.slip = 0;
    s.carve = 0;
    s.edge = 0;
  }

  private land(s: WingsuitState, gh: number, impact: number): void {
    s.pos.y = gh;
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.mode = 'ground';
    s.grounded = true;
    s.airTime = 0;
    s.lastImpact = impact;
    s.landings++;
    s.deploy = 0.6;
    s.bank = 0;
    s.alpha = WING.alphaBase;
    s.runSpeed = 0;
    s.pitch = 0;
    s.lean = 0;
    s.speed = 0;
    s.climb = 0;
    s.agl = 0;
  }

  /** Ecarte le joueur de l'obstacle de la chute : point libre vers le bas de la pente (12 m max). */
  private nudgeDownhill(s: WingsuitState, probe: CollisionProbe | null): void {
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

  private recover(s: WingsuitState, probe: CollisionProbe | null = null): void {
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

  private crash(s: WingsuitState, reason: string): void {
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
    const g = WING.g;
    const steerIn = clamp(input.steer, -1, 1);
    const probe = this.probe ?? ctx.probe;
    s.snow = ctx.snow;
    if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);

    // Portance : 0.82..1.18 (profil plus ou moins porteur).
    const portMul = 0.82 + 0.36 * this.stats[0];
    const handleMul = 0.85 + 0.3 * this.stats[2];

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
      s.deploy = Math.max(0, s.deploy - dt * 3);
      if ((input.recover && s.crashTimer >= WING.crashDelay) || s.crashTimer >= WING.crashAuto) {
        this.recover(s, probe);
      }
      return;
    }

    const ghNow = T.heightAt(s.pos.x, s.pos.z);
    s.agl = Math.max(0, s.pos.y - ghNow);

    // -------------------------------------------------------------- au sol
    if (s.mode === 'ground') {
      T.normalAt(s.pos.x, s.pos.z, nrm);
      s.slopeAngle = Math.acos(clamp(nrm.y, -1, 1));
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      // Vitesse horizontale alignee sur le cap (course).
      let hs = s.vel.x * fx + s.vel.z * fz;
      if (input.forward) {
        hs += WING.runAccel * Math.max(0, 1 - Math.max(0, hs) / WING.runMax) * dt;
      } else {
        // Pas de poussee : on ralentit et on s'arrete (pas de glisse passive).
        hs = Math.abs(hs) <= WING.runFriction * dt ? 0 : hs - Math.sign(hs) * WING.runFriction * dt;
      }
      hs = clamp(hs, -2, WING.runMax);
      s.runSpeed = hs;
      s.yaw = wrapAngle(s.yaw - steerIn * WING.runTurn * clamp(Math.abs(hs) / 3, 0, 1) * dt);
      s.deploy = Math.max(0, s.deploy - dt * 2.5);
      s.vel.x = Math.sin(s.yaw) * hs;
      s.vel.z = Math.cos(s.yaw) * hs;
      s.vel.y = 0;
      s.speed = Math.abs(hs);
      s.bank = damp(s.bank, 0, 6, dt);
      s.alpha = WING.alphaBase;
      s.pitch = 0;
      s.lean = 0;

      const nx = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      const nz = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      const ghNew = T.heightAt(nx, nz);
      if (s.pos.y - ghNew > 0.6) {
        // Le sol se derobe (bord de la passerelle / falaise) : envol !
        s.pos.x = nx;
        s.pos.z = nz;
        s.vel.y = -1.5;
        s.mode = 'flying';
        s.grounded = false;
        s.airTime = 0;
        s.deploy = Math.max(s.deploy, 0.05);
        s.jumps++;
      } else {
        const stepped = Math.abs(ghNew - s.pos.y);
        s.pos.x = nx;
        s.pos.z = nz;
        s.pos.y = ghNew;
        s.distance += Math.hypot(s.vel.x * dt, s.vel.z * dt);
        if (stepped < 2) s.speed = Math.abs(hs);
      }
      if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
      return;
    }

    // -------------------------------------------------------------- en vol
    s.airTime += dt;
    s.deploy = Math.min(1, s.deploy + dt / WING.deployTime);

    // Angle d'attaque : plonger (forward) ou cabrer (back).
    let alphaTarget: number = WING.alphaBase;
    if (input.forward) alphaTarget = WING.alphaDive;
    else if (input.back) alphaTarget = WING.alphaFlare;
    s.alpha = clamp(damp(s.alpha, alphaTarget, WING.alphaRate, dt), WING.alphaMin, WING.alphaMax);

    // Vitesse relative a l'air (les courants verticaux modifient l'air relatif).
    let airY = 0;
    if (ctx.airAt(s.pos.x, s.pos.y, s.pos.z, airOut)) airY = airOut.y;
    if (Math.hypot(s.vel.x, s.vel.z) < 0.5) {
      // Depart presque a l'arret : on oriente vers l'avant et on laisse tomber.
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

    // Inclinaison et virage.
    s.bank = damp(s.bank, steerIn, WING.bankRate, dt);
    const turnRate = (0.55 + 0.45 * clamp(v / 40, 0, 1.5)) * handleMul;
    s.yaw = wrapAngle(s.yaw - steerIn * turnRate * dt);

    // Portance et trainee (alpha = 0.10 -> finesse ~2,7 ; plongee -> ~50 m/s ; cabrage -> ~15 m/s).
    const Cl = (0.25 + 2.4 * s.alpha) * portMul;
    const Cd = 0.12 + 0.24 * Cl * Cl;
    const kD = WING.kD * (1.15 - 0.3 * this.stats[1]);
    const liftFactor = 0.25 + 0.75 * s.deploy;

    // Direction de portance : "haut" perpendiculaire a la vitesse, inclinee par le bank.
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
    // side = vHat x u
    const sx = vy * uz - vz * uy;
    const sy = vz * ux - vx * uz;
    const sz = vx * uy - vy * ux;
    const cb = Math.cos(s.bank);
    const sb = Math.sin(s.bank);
    const ldx = ux * cb + sx * sb;
    const ldy = uy * cb + sy * sb;
    const ldz = uz * cb + sz * sb;

    const q = v * v;
    const aLift = kD * Cl * q * liftFactor;
    const aDrag = kD * Cd * q * (input.tuck ? 0.92 : 1);
    const ax = ldx * aLift - vx * aDrag;
    const ay = -g + ldy * aLift - vy * aDrag;
    const az = ldz * aLift - vz * aDrag;

    s.vel.x += ax * dt;
    s.vel.y += ay * dt;
    s.vel.z += az * dt;
    s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
    s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
    s.pos.y += s.vel.y * dt;

    const vg = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    const hsp = Math.hypot(s.vel.x, s.vel.z);
    s.speed = vg;
    s.climb = s.vel.y;
    s.pitch = Math.atan2(s.vel.y, Math.max(1.5, hsp));
    s.lean = -s.bank;
    s.edge = 0;
    s.slip = 0;
    s.carve = 0;
    if (vg > s.maxSpeed) s.maxSpeed = vg;

    // Obstacles (arbres, rochers, batiments) : collision en vol.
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
      if (ctx.landingRadiusAt(s.pos.x, s.pos.z) > 0 && s.vel.y > -WING.maxLandingSink) {
        this.land(s, gh, impact);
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
