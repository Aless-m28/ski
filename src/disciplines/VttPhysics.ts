import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du VTT (descente tout-terrain) : controleur independant.
 * Traction par pedalees, freins, derapage en travers (S / Ctrl), suspensions,
 * sauts (Espace) avec rotation en l'air et score de tricks (temps de vol, rotation).
 * Terrain : terre / piste damee = bonne adherence ; glace = glisse ; poudreuse = tres lente.
 * Une pente trop raide (au-dela de ~66 degres) fait chuter.
 */

export type VttMode = 'ground' | 'air' | 'crashed';

export interface VttState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  edge: number;
  slopeAngle: number;
  slopeDir: Vec3;
  grounded: boolean;
  airTime: number;
  airStartY: number;
  airPeak: number;
  mode: VttMode;
  crashTimer: number;
  crashReason: string;
  crashSpin: number;
  jumpCooldown: number;
  jumpLatch: boolean;
  slip: number;
  carve: number;
  snow: SnowType;
  speed: number;
  distance: number;
  maxSpeed: number;
  lean: number;
  pitch: number;
  lastImpact: number;
  jumps: number;
  landings: number;
  crashes: number;
  rotation: number;
  trickScore: number;
  trickPending: number;
  sliding: boolean;
  /** Compression des suspensions 0..1 (0 = detendu). */
  suspension: number;
  agl: number;
}

export const VTT = {
  g: 9.81,
  pedalAccel: 4.4,
  maxPedal: 11.5,
  brakeDecel: 8.5,
  skidDecel: 5.2,
  turnSlow: 1.5,
  turnFast: 0.95,
  edgeRate: 7,
  airTurn: 2.8,
  airDrag: 0.0045,
  jumpSpeed: 4.9,
  jumpCooldown: 0.35,
  crashImpact: 12.5,
  maxSlope: 1.15,
  recoverDelay: 0.3,
  autoRecover: 3,
} as const;

const LIMIT = 24000 - 150;

export function createVttState(): VttState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    edge: 0,
    slopeAngle: 0,
    slopeDir: { x: 0, y: 0, z: 1 },
    grounded: true,
    airTime: 0,
    airStartY: 0,
    airPeak: 0,
    mode: 'ground',
    crashTimer: 0,
    crashReason: '',
    crashSpin: 0,
    jumpCooldown: 0,
    jumpLatch: false,
    slip: 0,
    carve: 1,
    snow: 'packed',
    speed: 0,
    distance: 0,
    maxSpeed: 0,
    lean: 0,
    pitch: 0,
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    rotation: 0,
    trickScore: 0,
    trickPending: 0,
    sliding: false,
    suspension: 0,
    agl: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 0, z: 1 };
const nxt: Vec3 = { x: 0, y: 0, z: 1 };

export class VttPhysics implements Controller<VttState> {
  readonly id = 'vtt' as const;
  readonly state: VttState = createVttState();
  private stats: [number, number, number] = [0.4, 0.4, 0.4];
  public probe: CollisionProbe | null;
  private grace = 0;

  constructor(public terrain: TerrainLike, probe: CollisionProbe | null = null) {
    this.probe = probe;
  }

  setStats(stats: readonly [number, number, number]): void {
    this.stats = [clamp(stats[0], 0, 1), clamp(stats[1], 0, 1), clamp(stats[2], 0, 1)];
  }

  /** [moteur, freestyle, stabilite]. */
  private get engineMul(): number {
    return 0.85 + 0.3 * this.stats[0];
  }
  private get freeMul(): number {
    return 0.85 + 0.3 * this.stats[1];
  }
  private get stabMul(): number {
    return 0.85 + 0.3 * this.stats[2];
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
    s.edge = 0;
    s.grounded = true;
    s.mode = 'ground';
    s.airTime = 0;
    s.airPeak = 0;
    s.crashTimer = 0;
    s.crashReason = '';
    s.crashSpin = 0;
    this.grace = 0;
    s.jumpCooldown = 0;
    s.jumpLatch = false;
    s.slip = 0;
    s.carve = 1;
    s.speed = speed;
    s.lean = 0;
    s.pitch = 0;
    s.lastImpact = 0;
    s.rotation = 0;
    s.sliding = false;
    s.suspension = 0;
    s.agl = 0;
  }

  private recover(s: VttState): void {
    this.grace = 0.7;
    this.terrain.normalAt(s.pos.x, s.pos.z, nrm);
    const sinSlope = Math.hypot(nrm.x, nrm.z);
    if (sinSlope > 0.03) s.yaw = Math.atan2(nrm.x, nrm.z);
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.pos.y = this.terrain.heightAt(s.pos.x, s.pos.z);
    s.mode = 'ground';
    s.grounded = true;
    s.airTime = 0;
    s.airPeak = 0;
    s.crashTimer = 0;
    s.crashSpin = 0;
    s.crashReason = '';
    s.edge = 0;
    s.slip = 0;
    s.carve = 1;
    s.lean = 0;
    s.pitch = 0;
    s.jumpCooldown = 0.25;
    s.jumpLatch = false;
    s.speed = 0;
    s.rotation = 0;
    s.sliding = false;
    s.suspension = 0;
  }

  private crash(s: VttState, reason: string, spin: number): void {
    s.mode = 'crashed';
    s.grounded = true;
    s.crashTimer = 0;
    s.crashReason = reason;
    s.crashSpin = spin;
    s.crashes++;
    s.vel.x *= -0.2;
    s.vel.z *= -0.2;
    s.vel.y = 0;
    s.airTime = 0;
    s.slip = 0;
    s.sliding = false;
    s.rotation = 0;
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const g = VTT.g;
    const steerIn = clamp(input.steer, -1, 1);
    const jumpPressed = input.jump && !s.jumpLatch;
    s.jumpLatch = input.jump;
    s.jumpCooldown = Math.max(0, s.jumpCooldown - dt);
    s.snow = ctx.snow;
    const probe = this.probe ?? ctx.probe;
    if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);
    s.suspension = damp(s.suspension, 0, 8, dt);

    // --------------------------------------------------------------- chute
    if (s.mode === 'crashed') {
      s.crashTimer += dt;
      s.crashSpin *= Math.exp(-1.6 * dt);
      s.yaw = wrapAngle(s.yaw + s.crashSpin * dt);
      const hs = Math.hypot(s.vel.x, s.vel.z);
      if (hs > 1e-4) {
        const k = Math.max(0, hs - 7 * dt) / hs;
        s.vel.x *= k;
        s.vel.z *= k;
      } else {
        s.vel.x = 0;
        s.vel.z = 0;
      }
      s.vel.y = 0;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y = T.heightAt(s.pos.x, s.pos.z);
      s.speed = Math.hypot(s.vel.x, s.vel.z);
      s.edge = damp(s.edge, 0, 6, dt);
      s.lean = damp(s.lean, 1.35, 5, dt);
      s.pitch = damp(s.pitch, 0, 5, dt);
      s.agl = 0;
      if ((input.recover && s.crashTimer >= VTT.recoverDelay) || s.crashTimer >= VTT.autoRecover) this.recover(s);
      return;
    }

    const n = T.normalAt(s.pos.x, s.pos.z, nrm);
    const sinSlope = Math.hypot(n.x, n.z);
    const ny = Math.max(0.1, n.y);
    s.slopeAngle = Math.acos(clamp(n.y, -1, 1));
    if (sinSlope > 1e-5) {
      s.slopeDir.x = (n.x * n.y) / sinSlope;
      s.slopeDir.y = -(1 - n.y * n.y) / sinSlope;
      s.slopeDir.z = (n.z * n.y) / sinSlope;
    } else {
      s.slopeDir.x = 0;
      s.slopeDir.y = 0;
      s.slopeDir.z = 1;
    }

    s.agl = Math.max(0, s.pos.y - T.heightAt(s.pos.x, s.pos.z));

    // ------------------------------------------------------------- en l'air
    if (s.mode === 'air') {
      s.airTime += dt;
      const spinRate = VTT.airTurn * (0.7 + 0.6 * this.stats[1]);
      const dYaw = -steerIn * spinRate * dt;
      s.yaw = wrapAngle(s.yaw + dYaw);
      s.rotation += Math.abs(dYaw);
      s.vel.y -= g * dt;
      const sp = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      const dk = 1 - VTT.airDrag * sp * dt;
      s.vel.x *= dk;
      s.vel.y *= dk;
      s.vel.z *= dk;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);
      s.airPeak = Math.max(s.airPeak, s.pos.y - gh);
      s.edge = damp(s.edge, 0, 5, dt);
      s.lean = damp(s.lean, steerIn * 0.25, 4, dt);
      const hsp = Math.hypot(s.vel.x, s.vel.z);
      s.pitch = damp(s.pitch, Math.atan2(s.vel.y, Math.max(2, hsp)) * 0.42, 6, dt);
      s.agl = Math.max(0, s.pos.y - gh);

      if (s.pos.y <= gh) {
        const ln = T.normalAt(s.pos.x, s.pos.z, nxt);
        const vn = s.vel.x * ln.x + s.vel.y * ln.y + s.vel.z * ln.z;
        const impact = -vn;
        s.lastImpact = impact;
        s.pos.y = gh;
        if (impact > VTT.crashImpact * this.stabMul && this.grace <= 0) {
          this.crash(s, 'Réception trop lourde', steerIn >= 0 ? 2.2 : -2.2);
          s.speed = Math.hypot(s.vel.x, s.vel.z);
          return;
        }
        if (vn < 0) {
          s.vel.x -= ln.x * vn;
          s.vel.y -= ln.y * vn;
          s.vel.z -= ln.z * vn;
        }
        const absorb = 1 - clamp(impact * 0.02, 0, 0.22);
        s.vel.x *= absorb;
        s.vel.y *= absorb;
        s.vel.z *= absorb;
        s.suspension = clamp(impact / 9, 0.2, 1);
        // Score : temps de vol + rotations (le 180 et plus comptent).
        if (s.airTime > 0.18) {
          const gained = (s.airTime * 14 + (s.rotation * 57.2958) * 0.5) * this.freeMul;
          s.trickPending = Math.round(gained * 10) / 10;
          s.trickScore += s.trickPending;
        }
        s.rotation = 0;
        s.mode = 'ground';
        s.grounded = true;
        s.airTime = 0;
        s.airPeak = 0;
        s.landings++;
        s.jumpCooldown = Math.max(s.jumpCooldown, 0.12);
        s.pitch = 0;
      }
    } else {
      // ------------------------------------------------------------- au sol
      const speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      const slide = input.brake || input.back;
      s.sliding = slide;
      // Adherence selon la surface : terre / damee = 1, glace = faible, poudreuse = tres faible.
      const ice = s.snow === 'ice';
      const powderMul = s.snow === 'powder' ? 0.4 : 1;
      const gripMul = ice ? 0.28 : powderMul;
      const tooSteep = s.slopeAngle > 0.95;

      // Direction : plus vif a basse vitesse, plus stable a haute vitesse.
      const speedF = clamp(speed / 10, 0, 1);
      let turn = (VTT.turnSlow + (VTT.turnFast - VTT.turnSlow) * speedF) * (0.85 + 0.3 * this.stats[0]);
      if (slide) turn *= 0.78;
      s.yaw = wrapAngle(s.yaw - steerIn * turn * dt);

      const edgeTarget = slide ? 0 : steerIn * (0.35 + 0.65 * clamp(speed / 9, 0, 1));
      s.edge = damp(s.edge, edgeTarget, VTT.edgeRate, dt);

      const hx = Math.sin(s.yaw);
      const hz = Math.cos(s.yaw);
      const fn = hx * n.x + hz * n.z;
      let fx = hx - n.x * fn;
      let fy = -n.y * fn;
      let fz = hz - n.z * fn;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      const lx = n.y * fz - n.z * fy;
      const ly = n.z * fx - n.x * fz;
      const lz = n.x * fy - n.y * fx;

      const vn = s.vel.x * n.x + s.vel.y * n.y + s.vel.z * n.z;
      s.vel.x -= n.x * vn;
      s.vel.y -= n.y * vn;
      s.vel.z -= n.z * vn;
      let vf = s.vel.x * fx + s.vel.y * fy + s.vel.z * fz;
      let vl = s.vel.x * lx + s.vel.y * ly + s.vel.z * lz;

      // 1. Gravite projetee.
      const gt = g * sinSlope * dt;
      vf += (s.slopeDir.x * fx + s.slopeDir.y * fy + s.slopeDir.z * fz) * gt;
      vl += (s.slopeDir.x * lx + s.slopeDir.y * ly + s.slopeDir.z * lz) * gt;

      // 2. Pedalees (pas de traction dans une pente trop raide ni dans la poudreuse profonde).
      const pedal = input.forward && !tooSteep && s.snow !== 'powder';
      if (pedal && vf < VTT.maxPedal) {
        vf += VTT.pedalAccel * this.engineMul * (1 - vf / VTT.maxPedal) * dt;
      }

      // 3. Freins et derapage.
      const brakeDecel = input.brake ? VTT.brakeDecel : slide ? VTT.skidDecel : 0;
      if (brakeDecel > 0 && Math.abs(vf) > 0.01) {
        const dv = Math.min(Math.abs(vf), brakeDecel * dt);
        vf -= Math.sign(vf) * dv;
      }

      // 4. Accroche laterale (freins = moins d'accroche pour deraper).
      let grip = (0.35 + 0.65 * Math.abs(s.edge)) * gripMul;
      if (slide) grip *= 0.35;
      if (tooSteep) grip *= 0.4;
      const gripAccel = 9.5 * ny * grip * (0.9 + 0.2 * this.stats[2]);
      vl -= clamp(vl, -gripAccel * dt, gripAccel * dt);

      // 5. Frottement au sol.
      const fricK = s.snow === 'powder' ? 0.16 : ice ? 0.012 : 0.035;
      const fricDecel = fricK * g * ny * dt * 1.6;
      const slow = fricDecel + (ice ? 0 : Math.min(Math.abs(vl) * 0.3 * dt, 2.5 * dt));
      if (Math.abs(vf) <= slow) vf = 0;
      else vf -= Math.sign(vf) * slow;

      const stopAngle = Math.atan(fricK * 1.6);
      if (s.slopeAngle < stopAngle && Math.hypot(vf, vl) < 1.2) {
        vf = 0;
        vl = 0;
      }

      s.vel.x = fx * vf + lx * vl;
      s.vel.y = fy * vf + ly * vl;
      s.vel.z = fz * vf + lz * vl;

      s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.slip = vl;
      s.carve = clamp(1 - Math.abs(vl) / (2.2 + 0.1 * Math.abs(vf)), 0, 1);
      s.lean = damp(s.lean, -s.edge * 0.55 * clamp(s.speed / 6, 0, 1) - clamp(vl * 0.05, -0.35, 0.35), 8, dt);
      s.pitch = damp(s.pitch, 0, 8, dt);

      const ox = s.pos.x;
      const oz = s.pos.z;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);

      if (s.pos.y > gh + 0.4) {
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airStartY = s.pos.y;
        s.airPeak = s.pos.y - gh;
        s.rotation = 0;
      } else {
        s.pos.y = gh;
        s.grounded = true;
        s.distance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
        if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
      }

      // Pente trop raide : la roue arriere decroche.
      if (s.slopeAngle > VTT.maxSlope && this.grace <= 0 && s.mode === 'ground') {
        this.crash(s, 'Pente trop raide', steerIn >= 0 ? 2.4 : -2.4);
        return;
      }

      // Saut (ollie) : la suspension se detend.
      if (jumpPressed && s.mode === 'ground' && s.jumpCooldown <= 0) {
        const jv = VTT.jumpSpeed + (this.stats[1] - 0.4) * 1.4;
        s.vel.x += n.x * jv;
        s.vel.y += n.y * jv;
        s.vel.z += n.z * jv;
        s.pos.y += 0.05;
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airStartY = s.pos.y;
        s.airPeak = 0;
        s.jumps++;
        s.jumpCooldown = VTT.jumpCooldown;
        s.rotation = 0;
        s.suspension = 1;
        s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      }
    }

    // ------------------------------------------------------------ obstacles
    if (probe && this.grace <= 0) {
      const hit = probe(s.pos.x, s.pos.z, s.pos.y + 0.8, 0.55);
      if (hit) {
        const spin = s.slip > 0 ? 2.6 : -2.6;
        const label = hit.label ?? (hit.kind === 'tree' ? 'Arbre' : hit.kind === 'rock' ? 'Rocher' : 'Bâtiment');
        this.crash(s, label, spin);
      }
    }

    s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
    s.agl = Math.max(0, s.pos.y - T.heightAt(s.pos.x, s.pos.z));
  }

  view(): RigState {
    const s = this.state;
    return {
      pos: s.pos,
      yaw: s.yaw,
      speed: s.speed,
      mode: s.mode,
      grounded: s.grounded,
      lean: s.lean,
      edge: s.edge,
      slip: s.slip,
      carve: s.carve,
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
      deploy: 0,
      climb: s.vel.y,
      agl: s.agl,
    };
  }
}
