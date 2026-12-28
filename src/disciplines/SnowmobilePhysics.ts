import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du snowmobile : vehicule chenille.
 * - Moteur (forward) : acceleration jusqu'a ~26 m/s, y compris sur le plat.
 * - Sans gaz : le moteur freine et le vehicule s'arrete (pas de roulage libre).
 * - back : frein, puis marche arriere a l'arret.
 * - Direction : seulement en mouvement, inversee en marche arriere.
 * - Les chenilles accrochent : peu de derive laterale. La pente aide ou freine
 *   selon l'alignement du cap.
 */

export type MotoMode = 'ground' | 'air' | 'crashed';

export interface MotoState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  /** Vitesse longitudinale (m/s, < 0 en marche arriere). */
  forwardSpeed: number;
  steering: number;
  mode: MotoMode;
  grounded: boolean;
  slopeAngle: number;
  snow: SnowType;
  speed: number;
  distance: number;
  maxSpeed: number;
  crashTimer: number;
  crashReason: string;
  lastImpact: number;
  crashes: number;
  jumps: number;
  landings: number;
  lean: number;
  pitch: number;
  agl: number;
  airTime: number;
}

export const MOTO = {
  g: 9.81,
  fixedDt: 1 / 120,
  engineAccel: 5.2,
  maxSpeed: 26,
  reverseMax: 4,
  reverseAccel: 3.0,
  brakeDecel: 7.0,
  engineBrake: 1.2,
  friction: 0.05,
  lateralGrip: 8.0,
  steerRate: 1.35,
  drag: 0.0012,
  crashDelay: 0.5,
  crashAuto: 3.0,
  airLandCrash: 14,
} as const;

const LIMIT = 24000 - 150;

export function createMotoState(): MotoState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    forwardSpeed: 0,
    steering: 0,
    mode: 'ground',
    grounded: true,
    slopeAngle: 0,
    snow: 'packed',
    speed: 0,
    distance: 0,
    maxSpeed: 0,
    crashTimer: 0,
    crashReason: '',
    lastImpact: 0,
    crashes: 0,
    jumps: 0,
    landings: 0,
    lean: 0,
    pitch: 0,
    agl: 0,
    airTime: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 1, z: 0 };

export class SnowmobilePhysics implements Controller<MotoState> {
  readonly id = 'snowmobile' as const;
  readonly state: MotoState = createMotoState();
  /** [moteur, adherence, stabilite] 0..1. */
  private stats: [number, number, number] = [0.42, 0.48, 0.5];
  public probe: CollisionProbe | null;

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
    s.forwardSpeed = speed;
    s.steering = 0;
    s.mode = 'ground';
    s.grounded = true;
    s.speed = Math.abs(speed);
    s.crashTimer = 0;
    s.crashReason = '';
    s.lastImpact = 0;
    s.lean = 0;
    s.pitch = 0;
    s.agl = 0;
    s.airTime = 0;
  }

  private crash(s: MotoState, reason: string): void {
    s.mode = 'crashed';
    s.grounded = true;
    s.crashTimer = 0;
    s.crashReason = reason;
    s.crashes++;
    s.vel.x *= 0.1;
    s.vel.z *= 0.1;
    s.vel.y = 0;
    s.forwardSpeed = 0;
    s.speed = 0;
    s.lean = 0;
    s.pitch = 0;
    s.steering = 0;
  }

  private recover(s: MotoState): void {
    s.mode = 'ground';
    s.grounded = true;
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.forwardSpeed = 0;
    s.speed = 0;
    s.crashTimer = 0;
    s.crashReason = '';
    s.steering = 0;
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const g = MOTO.g;
    const steerIn = clamp(input.steer, -1, 1);
    const probe = this.probe ?? ctx.probe;
    s.snow = ctx.snow;

    const motorMul = 0.85 + 0.3 * this.stats[0];
    const gripMul = 0.85 + 0.3 * this.stats[1];

    // --------------------------------------------------------------- chute
    if (s.mode === 'crashed') {
      s.crashTimer += dt;
      s.pos.y = T.heightAt(s.pos.x, s.pos.z);
      s.speed = 0;
      s.agl = 0;
      if ((input.recover && s.crashTimer >= MOTO.crashDelay) || s.crashTimer >= MOTO.crashAuto) {
        this.recover(s);
      }
      return;
    }

    const n = T.normalAt(s.pos.x, s.pos.z, nrm);
    s.slopeAngle = Math.acos(clamp(n.y, -1, 1));
    const ny = Math.max(0.25, n.y);
    s.agl = Math.max(0, s.pos.y - T.heightAt(s.pos.x, s.pos.z));

    // ------------------------------------------------------------- en l'air
    if (s.mode === 'air') {
      s.airTime += dt;
      s.vel.y -= g * dt;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);
      s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.pitch = damp(s.pitch, Math.atan2(s.vel.y, Math.max(2, Math.hypot(s.vel.x, s.vel.z))) * 0.4, 5, dt);
      s.agl = Math.max(0, s.pos.y - gh);
      if (s.pos.y <= gh) {
        const impact = -s.vel.y;
        s.pos.y = gh;
        s.lastImpact = impact;
        if (impact > MOTO.airLandCrash) {
          this.crash(s, 'Réception ratée');
          return;
        }
        s.mode = 'ground';
        s.grounded = true;
        s.landings++;
        s.airTime = 0;
        s.pitch = 0;
      }
      return;
    }

    // -------------------------------------------------------------- au sol
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    const rx = -fz;
    const rz = fx;
    let vF = s.vel.x * fx + s.vel.z * fz;
    let vL = s.vel.x * rx + s.vel.z * rz;
    const vMax = MOTO.maxSpeed * (0.9 + 0.2 * this.stats[0]);

    // Moteur.
    if (input.forward) {
      if (vF < 0) {
        vF = Math.min(0, vF + MOTO.brakeDecel * dt);
      } else {
        vF += MOTO.engineAccel * motorMul * Math.max(0, 1 - vF / vMax) * dt;
      }
    }
    // Frein / marche arriere.
    if (input.back || input.brake) {
      if (vF > 0.3) {
        vF = Math.max(0, vF - MOTO.brakeDecel * dt);
      } else if (input.back) {
        vF = Math.max(-MOTO.reverseMax, vF - MOTO.reverseAccel * dt);
      } else if (vF < 0) {
        vF = Math.min(0, vF + MOTO.brakeDecel * dt);
      }
    }
    // Sans gaz : frein moteur.
    if (!input.forward) {
      const eb = MOTO.engineBrake * dt;
      if (Math.abs(vF) <= eb) vF = 0;
      else vF -= Math.sign(vF) * eb;
    }

    // Pente : composante de la gravite le long du cap.
    const slopeAcc = (g * (n.x * fx + n.z * fz)) / ny;
    vF += slopeAcc * dt;

    // Trainee.
    vF *= 1 - MOTO.drag * Math.abs(vF) * dt;

    // Arret sur le plat sans gaz (le vehicule ne roule pas tout seul).
    if (!input.forward && !input.back) {
      const stopAngle = Math.atan(MOTO.friction);
      if (s.slopeAngle < stopAngle && Math.abs(vF) < 0.6) vF = 0;
    }

    // Direction : uniquement en mouvement, inversee en marche arriere.
    const steerFactor = clamp(vF / 5, -1, 1);
    s.yaw = wrapAngle(s.yaw - steerIn * MOTO.steerRate * gripMul * steerFactor * dt);
    s.steering = damp(s.steering, steerIn, 8, dt);

    // Adherence laterale des chenilles : la derive est vite reabsorbee.
    vL *= Math.exp(-MOTO.lateralGrip * dt);

    s.vel.x = fx * vF + rx * vL;
    s.vel.z = fz * vF + rz * vL;
    s.vel.y = 0;
    s.forwardSpeed = vF;

    const ox = s.pos.x;
    const oz = s.pos.z;
    s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
    s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
    const gh = T.heightAt(s.pos.x, s.pos.z);

    if (s.pos.y > gh + 0.6 && Math.abs(vF) > 6) {
      // Bonus de crete : le vehicule quitte le sol.
      s.mode = 'air';
      s.grounded = false;
      s.airTime = 0;
      s.vel.y = 1.2;
      s.jumps++;
    } else {
      s.pos.y = gh;
      s.grounded = true;
      s.distance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
    }

    s.speed = Math.hypot(s.vel.x, s.vel.z);
    if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
    s.lean = damp(s.lean, -s.steering * 0.25 * clamp(Math.abs(vF) / 10, 0, 1), 6, dt);
    s.pitch = damp(s.pitch, 0, 8, dt);
    s.agl = Math.max(0, s.pos.y - gh);

    // Obstacles.
    const hit = probe ? probe(s.pos.x, s.pos.z, s.pos.y + 1.0, 1.0) : null;
    if (hit) {
      const label = hit.label ?? (hit.kind === 'tree' ? 'Arbre' : hit.kind === 'rock' ? 'Rocher' : 'Bâtiment');
      this.crash(s, `Collision : ${label}`);
    }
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
      edge: clamp(s.steering, -1, 1),
      slip: 0,
      carve: 1,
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
