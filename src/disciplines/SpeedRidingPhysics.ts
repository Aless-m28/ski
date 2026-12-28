import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du speed riding : skis + petite voile.
 * Au sol : ski classique (carres, pente, frein). Espace = courte prise d'air
 * (la voile s'ouvre, `deploy` = 1). En l'air : finesse moderee, le vent porte ;
 * l'atterrissage n'est valide que sur une pente suffisante (sinon chute).
 * Poser sur du plat (pente < ~9 degres) = crash.
 */

export type SpeedRidingMode = 'ground' | 'air' | 'crashed';

export interface SpeedRidingState {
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
  mode: SpeedRidingMode;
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
  deploy: number;
  agl: number;
  /** Pente du terrain au point de pose (rad). */
  landingSlope: number;
}

export const SR = {
  g: 9.81,
  takeoffSpeed: 5.5,
  jumpSpeed: 3.2,
  jumpCooldown: 0.6,
  wingMinSpeed: 7,
  glideSink: 2.6,
  diveAccel: 4.2,
  flareDrag: 0.02,
  flareSink: 2.2,
  airTurn: 1.05,
  groundTurnSlow: 0.9,
  groundTurnFast: 1.55,
  airDrag: 0.003,
  groundDrag: 0.0045,
  edgeRate: 7,
  crashImpact: 13,
  flatLandingSlope: 0.16,
  recoverDelay: 0.3,
  autoRecover: 3,
} as const;

const LIMIT = 24000 - 150;

export function createSpeedRidingState(): SpeedRidingState {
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
    deploy: 0,
    agl: 0,
    landingSlope: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 0, z: 1 };
const nxt: Vec3 = { x: 0, y: 0, z: 1 };

export class SpeedRidingPhysics implements Controller<SpeedRidingState> {
  readonly id = 'speedriding' as const;
  readonly state: SpeedRidingState = createSpeedRidingState();
  private stats: [number, number, number] = [0.4, 0.4, 0.4];
  public probe: CollisionProbe | null;
  private grace = 0;

  constructor(public terrain: TerrainLike, probe: CollisionProbe | null = null) {
    this.probe = probe;
  }

  setStats(stats: readonly [number, number, number]): void {
    this.stats = [clamp(stats[0], 0, 1), clamp(stats[1], 0, 1), clamp(stats[2], 0, 1)];
  }

  /** [portance, vitesse, maniabilite]. */
  private get liftMul(): number {
    return 0.85 + 0.3 * this.stats[0];
  }
  private get handlingMul(): number {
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
    s.deploy = 0;
    s.agl = 0;
    s.landingSlope = 0;
  }

  private recover(s: SpeedRidingState): void {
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
    s.jumpCooldown = 0.3;
    s.jumpLatch = false;
    s.speed = 0;
    s.deploy = 0;
  }

  private crash(s: SpeedRidingState, reason: string, spin: number): void {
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
    s.deploy = 0;
  }

  private takeoff(s: SpeedRidingState, n: Vec3, push: number): void {
    s.vel.x += n.x * push;
    s.vel.y += n.y * push;
    s.vel.z += n.z * push;
    s.pos.y += 0.04;
    s.mode = 'air';
    s.grounded = false;
    s.airTime = 0;
    s.airStartY = s.pos.y;
    s.airPeak = 0;
    s.jumps++;
    s.jumpCooldown = SR.jumpCooldown;
    s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const g = SR.g;
    const steerIn = clamp(input.steer, -1, 1);
    const jumpPressed = input.jump && !s.jumpLatch;
    s.jumpLatch = input.jump;
    s.jumpCooldown = Math.max(0, s.jumpCooldown - dt);
    s.snow = ctx.snow;
    const probe = this.probe ?? ctx.probe;
    if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);

    // --------------------------------------------------------------- chute
    if (s.mode === 'crashed') {
      s.crashTimer += dt;
      s.crashSpin *= Math.exp(-1.6 * dt);
      s.yaw = wrapAngle(s.yaw + s.crashSpin * dt);
      const hs = Math.hypot(s.vel.x, s.vel.z);
      if (hs > 1e-4) {
        const k = Math.max(0, hs - 6.5 * dt) / hs;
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
      s.lean = damp(s.lean, 1.3, 5, dt);
      s.pitch = damp(s.pitch, 0, 5, dt);
      s.deploy = damp(s.deploy, 0, 6, dt);
      s.agl = 0;
      if ((input.recover && s.crashTimer >= SR.recoverDelay) || s.crashTimer >= SR.autoRecover) this.recover(s);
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
    const gh = T.heightAt(s.pos.x, s.pos.z);
    s.agl = Math.max(0, s.pos.y - gh);

    // ------------------------------------------------------------- en l'air
    if (s.mode === 'air') {
      s.airTime += dt;
      s.deploy = damp(s.deploy, 1, 7, dt);
      const sp = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      // Virage : la voile s'incline, le cap tourne.
      const turnRate = SR.airTurn * (0.7 + 0.5 * this.stats[2]) * clamp(sp / 12, 0.35, 1.15) * (0.85 + 0.3 * this.stats[1]);
      s.yaw = wrapAngle(s.yaw - steerIn * turnRate * dt);
      s.edge = damp(s.edge, steerIn * 0.8, 5, dt);
      s.lean = damp(s.lean, -steerIn * 0.55, 5, dt);

      // Trainee.
      const flare = input.brake || input.back;
      const k = flare ? SR.flareDrag : SR.airDrag;
      const dk = 1 - k * sp * dt;
      s.vel.x *= dk;
      s.vel.y *= dk;
      s.vel.z *= dk;

      // Portance : sous la vitesse minimale la voile decroche, sinon la chute est limitee.
      const wing = clamp((sp - SR.wingMinSpeed) / 6, 0, 1) * this.liftMul;
      const dive = input.forward || input.tuck ? 1 : 0;
      let ay = -g * (1 - 0.74 * wing) + (dive ? SR.diveAccel : 0) - (flare ? SR.flareSink : 0);
      // Le vent (horizontal) pousse la voile.
      if (ctx.wind) {
        s.vel.x += (ctx.wind.x - s.vel.x) * 0.08 * dt;
        s.vel.z += (ctx.wind.z - s.vel.z) * 0.08 * dt;
      }
      if (dive && sp > 8) {
        const hx = Math.sin(s.yaw);
        const hz = Math.cos(s.yaw);
        s.vel.x += hx * SR.diveAccel * dt;
        s.vel.z += hz * SR.diveAccel * dt;
      }
      s.vel.y += ay * dt;

      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const hsp = Math.hypot(s.vel.x, s.vel.z);
      s.pitch = damp(s.pitch, Math.atan2(s.vel.y, Math.max(2, hsp)) * 0.5, 5, dt);
      const gh2 = T.heightAt(s.pos.x, s.pos.z);
      s.airPeak = Math.max(s.airPeak, s.pos.y - gh2);
      s.agl = Math.max(0, s.pos.y - gh2);

      if (s.pos.y <= gh2) {
        const ln = T.normalAt(s.pos.x, s.pos.z, nxt);
        const vn = s.vel.x * ln.x + s.vel.y * ln.y + s.vel.z * ln.z;
        const impact = -vn;
        s.lastImpact = impact;
        const lslope = Math.acos(clamp(ln.y, -1, 1));
        s.landingSlope = lslope;
        s.pos.y = gh2;
        if (this.grace <= 0) {
          // Pose sur du plat (ou pente trop faible) : la voile ne freine pas, crash.
          if (lslope < SR.flatLandingSlope && s.airTime > 0.3) {
            this.crash(s, 'Atterrissage sur le plat', steerIn >= 0 ? 2.2 : -2.2);
            s.speed = Math.hypot(s.vel.x, s.vel.z);
            return;
          }
          if (impact > SR.crashImpact * (0.85 + 0.3 * this.stats[0])) {
            this.crash(s, 'Réception trop lourde', steerIn >= 0 ? 2.2 : -2.2);
            s.speed = Math.hypot(s.vel.x, s.vel.z);
            return;
          }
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
        s.mode = 'ground';
        s.grounded = true;
        s.airTime = 0;
        s.airPeak = 0;
        s.landings++;
        s.pitch = 0;
        s.deploy = damp(s.deploy, 0, 8, dt);
      }
    } else {
      // ------------------------------------------------------------- au sol
      const speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.deploy = damp(s.deploy, 0, 8, dt);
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

      const fricK = s.snow === 'powder' ? 0.07 : s.snow === 'ice' ? 0.016 : 0.04;
      const edgeGrip = s.snow === 'powder' ? 0.75 : s.snow === 'ice' ? 0.45 : 1.2;
      const brake = input.brake;
      const slide = input.back;

      // Direction : skis courts, virage net a basse vitesse, stable a haute vitesse.
      const speedF = clamp(speed / 10, 0, 1);
      const turn = (SR.groundTurnSlow + (SR.groundTurnFast - SR.groundTurnSlow) * (1 - speedF * 0.6)) * this.handlingMul;
      s.yaw = wrapAngle(s.yaw - steerIn * turn * dt);
      const edgeTarget = slide ? 0 : steerIn * (0.3 + 0.7 * clamp(speed / 9, 0, 1));
      s.edge = damp(s.edge, edgeTarget, SR.edgeRate, dt);

      // Gravite projetee.
      const gt = g * sinSlope * dt;
      vf += (s.slopeDir.x * fx + s.slopeDir.y * fy + s.slopeDir.z * fz) * gt;
      vl += (s.slopeDir.x * lx + s.slopeDir.y * ly + s.slopeDir.z * lz) * gt;

      // Poussee / freinage.
      if (input.forward && speed < 5) vf += 2.4 * (1 - speed / 5) * dt;
      const brakeDecel = brake ? 6.5 : slide ? 3.2 : 0;
      if (brakeDecel > 0 && Math.abs(vf) > 0.01) {
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), brakeDecel * dt);
      }

      // Trainee.
      const kDrag = brake ? 0.012 : input.tuck ? 0.0034 : SR.groundDrag;
      const dk = 1 - kDrag * speed * dt;
      vf *= dk;
      vl *= dk;

      // Accroche des carres.
      let grip = 0.2 + 0.8 * Math.abs(s.edge);
      if (slide) grip *= 0.4;
      const gripAccel = edgeGrip * g * ny * grip * (0.9 + 0.2 * this.stats[2]);
      vl -= clamp(vl, -gripAccel * dt, gripAccel * dt);

      const fricDecel = fricK * g * ny * dt * (slide ? 1.4 : 1);
      const slow = fricDecel + Math.min(Math.abs(vf), Math.abs(vl) * 0.45 * dt);
      if (Math.abs(vf) <= slow) vf = 0;
      else vf -= Math.sign(vf) * slow;

      const stopAngle = Math.atan(fricK * 0.95);
      if (s.slopeAngle < stopAngle && Math.hypot(vf, vl) < 1.2) {
        vf = 0;
        vl = 0;
      }

      s.vel.x = fx * vf + lx * vl;
      s.vel.y = fy * vf + ly * vl;
      s.vel.z = fz * vf + lz * vl;

      s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.slip = vl;
      s.carve = clamp(1 - Math.abs(vl) / (2.0 + 0.1 * Math.abs(vf)), 0, 1);
      s.lean = damp(s.lean, -s.edge * 0.5 * clamp(s.speed / 6, 0, 1), 8, dt);
      s.pitch = damp(s.pitch, 0, 8, dt);

      const ox = s.pos.x;
      const oz = s.pos.z;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh3 = T.heightAt(s.pos.x, s.pos.z);

      if (s.pos.y > gh3 + 0.35) {
        // Relief qui se derobe : on decolle voile ouverte.
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airStartY = s.pos.y;
        s.airPeak = s.pos.y - gh3;
      } else {
        s.pos.y = gh3;
        s.grounded = true;
        s.distance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
        if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
      }

      // Courte prise d'air : saut avec la voile.
      if (jumpPressed && s.mode === 'ground' && s.jumpCooldown <= 0) {
        if (s.speed >= SR.takeoffSpeed) {
          s.vel.x += n.x * 0; // la vitesse horizontale est conservee
          const push = SR.jumpSpeed * (0.8 + 0.4 * this.stats[0]);
          this.takeoff(s, n, push);
          s.vel.x += Math.sin(s.yaw) * 1.5;
          s.vel.z += Math.cos(s.yaw) * 1.5;
        } else {
          // Trop lent : petit bond sur place, la voile ne porte pas.
          this.takeoff(s, n, 2.2);
          s.jumpCooldown = SR.jumpCooldown;
        }
      }
    }

    // ------------------------------------------------------------ obstacles
    if (probe && this.grace <= 0) {
      const hit = probe(s.pos.x, s.pos.z, s.pos.y + 0.7, 0.45);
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
      deploy: s.deploy,
      climb: s.vel.y,
      agl: s.agl,
    };
  }
}
