/**
 * Physique de ski — logique pure et testable, sans dépendance au rendu.
 * Modèle : gravité projetée sur la pente, carving (prise de carre), dérapage
 * contrôlé au freinage, saut, chute et relevé, poudreuse hors-piste.
 */
import { WORLD, clamp, lerp, heightAt, trailCenterX, trailDistance, trailYaw, isOutOfBounds } from './terrain';
import { DISCIPLINES, type DisciplineId, type DisciplineSpec } from './disciplines';

export interface PhysicsConditions {
  gripMul: number;
  dragMul: number;
  offTrailDragMul: number;
  maxSpeedMul: number;
}

export const DEFAULT_CONDITIONS: PhysicsConditions = { gripMul: 1, dragMul: 1, offTrailDragMul: 1, maxSpeedMul: 1 };

export type SkierStatus = 'ready' | 'skiing' | 'airborne' | 'crashed' | 'finished';

export interface PhysicsInput {
  steer: number;
  forward: number;
  brake: number;
  jump: boolean;
}

export const NEUTRAL_INPUT: PhysicsInput = { steer: 0, forward: 0, brake: 0, jump: false };

export interface SkiWorld {
  heightAt(x: number, z: number): number;
  trailCenterX(z: number): number;
  trailYaw(z: number): number;
  trailDistance(x: number, z: number): number;
  trailHalfWidth: number;
  playerStartZ: number;
  finishZ: number;
  startYaw: number;
  isOutOfBounds(x: number, z: number): boolean;
}

export const VALMONT_WORLD: SkiWorld = {
  heightAt,
  trailCenterX,
  trailYaw,
  trailDistance,
  trailHalfWidth: WORLD.trailHalfWidth,
  playerStartZ: WORLD.playerStartZ,
  finishZ: WORLD.finishZ,
  startYaw: trailYaw(WORLD.playerStartZ),
  isOutOfBounds,
};

export interface SkierState {
  status: SkierStatus;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  yaw: number;
  /** Temps de vol en cours (s). */
  airTime: number;
  /** Rotation accumulée en l'air (rad). */
  airSpin: number;
  /** Nombre de tours complets validés en l'air. */
  trickTurns: number;
  /** Dernier impact d'atterrissage (m/s). */
  lastImpact: number;
  /** Pression de carre lissée (0..1) pour l'animation et le HUD. */
  edge: number;
  /** Glissement latéral normalisé (0 = carve, 1 = dérapage critique). */
  slip: number;
  /** Position repliée dans les skis (0 = debout, 1 = recherche de vitesse). */
  tuck: number;
  /** Freinage lissé (0..1). */
  brakeAmount: number;
  offTrail: boolean;
  crashTime: number;
  crashSide: number;
  crashes: number;
  slipTimer: number;
  runTime: number;
  maxSpeed: number;
  finished: boolean;
}

export type CrashCause = 'slip' | 'landing' | 'obstacle';

export type PhysicsEvent =
  | { type: 'start' }
  | { type: 'jump' }
  | { type: 'trick'; turns: number }
  | { type: 'land'; impact: number; airTime: number; turns: number }
  | { type: 'crash'; cause: CrashCause }
  | { type: 'recover' }
  | { type: 'finish'; time: number; maxSpeed: number; crashes: number }
  | { type: 'reset' };

const GRAVITY = 9.81;
const GRAVITY_AIR = 12.0;
const BRAKE_DECEL = 8.2;
const ROLL_FRICTION = 0.22;
const DRAG_NORMAL = 0.0042;
const DRAG_TUCK = 0.0022;
const OFF_TRAIL_DRAG = 0.0052;
const AIR_STEER_RATE = 3.45;
const CRASH_RECOVER_TIME = 1.65;
const CRASH_MIN_TIME = 0.28;
const MAX_SPEED_MS = 46;

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export function createSkierState(world: SkiWorld = VALMONT_WORLD): SkierState {
  const z = world.playerStartZ;
  const x = world.trailCenterX(z);
  return {
    status: 'ready',
    x,
    y: world.heightAt(x, z),
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    speed: 0,
    yaw: world.startYaw,
    airTime: 0,
    airSpin: 0,
    trickTurns: 0,
    lastImpact: 0,
    edge: 0,
    slip: 0,
    tuck: 0,
    brakeAmount: 0,
    offTrail: false,
    crashTime: 0,
    crashSide: 1,
    crashes: 0,
    slipTimer: 0,
    runTime: 0,
    maxSpeed: 0,
    finished: false,
  };
}

/** Replace le skieur au départ, prêt à s'élancer. Réinitialise le chrono. */
export function restartRun(state: SkierState, world: SkiWorld = VALMONT_WORLD): void {
  const z = world.playerStartZ;
  const x = world.trailCenterX(z);
  state.status = 'ready';
  state.x = x;
  state.y = world.heightAt(x, z);
  state.z = z;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.speed = 0;
  state.yaw = world.startYaw;
  state.airTime = 0;
  state.airSpin = 0;
  state.trickTurns = 0;
  state.lastImpact = 0;
  state.edge = 0;
  state.slip = 0;
  state.tuck = 0;
  state.brakeAmount = 0;
  state.offTrail = false;
  state.crashTime = 0;
  state.crashSide = 1;
  state.crashes = 0;
  state.slipTimer = 0;
  state.runTime = 0;
  state.maxSpeed = 0;
  state.finished = false;
}

/** Repli sur la piste : au centre, à l'altitude courante, face à la descente. */
export function respawnOnTrail(state: SkierState, world: SkiWorld = VALMONT_WORLD): void {
  const z = clamp(state.z, world.playerStartZ + 6, world.finishZ - 14);
  const x = world.trailCenterX(z);
  state.status = 'skiing';
  state.z = z;
  state.x = x;
  state.y = world.heightAt(x, z);
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.speed = 0;
  state.yaw = world.trailYaw(z);
  state.airTime = 0;
  state.airSpin = 0;
  state.trickTurns = 0;
  state.crashTime = 0;
  state.slipTimer = 0;
  state.slip = 0;
  state.brakeAmount = 0;
  state.offTrail = false;
}

export class SkiPhysics {
  readonly world: SkiWorld;
  private discipline: DisciplineSpec = DISCIPLINES.alpine;
  private conditions: PhysicsConditions = { ...DEFAULT_CONDITIONS };
  private finishEnabled = true;
  private trailProbe: ((x: number, z: number) => boolean) | null = null;
  private groundOverride: ((x: number, z: number) => number) | null = null;

  /** Remplace la hauteur du terrain (halfpipe, kickers du snowpark). `null` = terrain naturel. */
  setGroundOverride(fn: ((x: number, z: number) => number) | null): void {
    this.groundOverride = fn;
  }

  /** Hauteur du sol physique courant (terrain ou module). */
  groundAt(x: number, z: number): number {
    return this.groundOverride ? this.groundOverride(x, z) : this.world.heightAt(x, z);
  }

  constructor(world: SkiWorld = VALMONT_WORLD) {
    this.world = world;
  }

  /** Change la discipline (physique et équipement). */
  setDiscipline(id: DisciplineId): void {
    this.discipline = DISCIPLINES[id] ?? DISCIPLINES.alpine;
  }

  getDiscipline(): DisciplineSpec {
    return this.discipline;
  }

  /** Applique les conditions de neige/météo (multiplicateurs de glisse). */
  setConditions(conditions: Partial<PhysicsConditions>): void {
    this.conditions = { ...DEFAULT_CONDITIONS, ...conditions };
  }

  /** Active ou non la ligne d'arrivée intégrée (celle de la Combe du Chamois). */
  setFinishEnabled(enabled: boolean): void {
    this.finishEnabled = enabled;
  }

  /** Sonde « sur une piste damée » du domaine (sinon, piste historique de la Combe). */
  setTrailProbe(probe: ((x: number, z: number) => boolean) | null): void {
    this.trailProbe = probe;
  }

  private isOffTrail(x: number, z: number): boolean {
    if (this.trailProbe) return !this.trailProbe(x, z);
    return this.world.trailDistance(x, z) > 0.5;
  }

  /** Fait chuter le skieur (obstacle, réception ratée, dérapage). */
  crashSkier(state: SkierState, side = 1, cause: CrashCause = 'obstacle'): PhysicsEvent | null {
    if (state.status === 'crashed' || state.status === 'finished' || state.status === 'ready') return null;
    this.enterCrash(state, side, cause);
    return { type: 'crash', cause };
  }

  private enterCrash(state: SkierState, side: number, cause: CrashCause): PhysicsEvent {
    state.status = 'crashed';
    state.crashes += 1;
    state.crashTime = 0;
    state.crashSide = side >= 0 ? 1 : -1;
    state.slipTimer = 0;
    state.vy = 0;
    state.y = this.groundAt(state.x, state.z);
    state.airTime = 0;
    return { type: 'crash', cause };
  }

  /** Avance la simulation d'un pas de temps (idéalement 1/120 s). */
  step(state: SkierState, input: PhysicsInput, dt: number): PhysicsEvent[] {
    const events: PhysicsEvent[] = [];
    if (dt <= 0 || state.status === 'finished') return events;
    dt = Math.min(dt, 1 / 30);

    const world = this.world;
    const steer = clamp(input.steer, -1, 1);
    const forward = clamp(input.forward, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const jump = input.jump === true;

    // ── Départ : le skieur reste retenu tant qu'il ne pousse pas ─────────────
    if (state.status === 'ready') {
      state.speed = 0;
      state.y = this.groundAt(state.x, state.z);
      state.tuck = damp(state.tuck, 0, 8, dt);
      const wantsStart = forward > 0.15 || brake > 0.15 || Math.abs(steer) > 0.25 || jump;
      if (!wantsStart) return events;
      state.status = 'skiing';
      const fx = Math.sin(state.yaw);
      const fz = Math.cos(state.yaw);
      const push = forward > 0.15 ? 2.7 : 1.6;
      state.vx += fx * push;
      state.vz += fz * push;
      events.push({ type: 'start' });
    }

    // ── Chute : glissade, puis relevé automatique ou accéléré par Saut ──────
    if (state.status === 'crashed') {
      state.runTime += dt;
      state.crashTime += dt;
      state.x += state.vx * dt;
      state.z += state.vz * dt;
      const ground = this.groundAt(state.x, state.z);
      state.y = ground;
      const decay = Math.exp(-4.6 * dt);
      state.vx *= decay;
      state.vz *= decay;
      state.speed = Math.hypot(state.vx, state.vz);
      state.tuck = damp(state.tuck, 0, 9, dt);
      state.edge = damp(state.edge, 0, 9, dt);
      state.brakeAmount = damp(state.brakeAmount, 0, 9, dt);
      state.slip = damp(state.slip, 0, 7, dt);

      if (world.isOutOfBounds(state.x, state.z)) {
        respawnOnTrail(state, world);
        events.push({ type: 'reset' });
        return events;
      }
      if (state.crashTime > CRASH_RECOVER_TIME || (state.crashTime > CRASH_MIN_TIME && jump)) {
        state.status = 'skiing';
        state.crashTime = 0;
        state.vx = 0;
        state.vz = 0;
        state.vy = 0;
        state.speed = 0;
        state.y = this.groundAt(state.x, state.z);
        state.yaw = world.trailYaw(clamp(state.z, world.playerStartZ, world.finishZ));
        state.slipTimer = 0;
        events.push({ type: 'recover' });
      }
      return events;
    }

    state.runTime += dt;

    const disc = this.discipline.physics;
    const cond = this.conditions;

    // ── Phase aérienne ───────────────────────────────────────────────────────
    if (state.status === 'airborne') {
      state.airTime += dt;
      const deltaYaw = steer * AIR_STEER_RATE * disc.airSteerMul * dt;
      state.yaw += deltaYaw;
      if (disc.canTrick) state.airSpin += deltaYaw;

      const turns = disc.canTrick ? Math.floor((Math.abs(state.airSpin) + 0.35) / (Math.PI * 2)) : 0;
      if (turns > state.trickTurns) {
        state.trickTurns = turns;
        events.push({ type: 'trick', turns });
      }

      const airDrag = Math.exp(-0.025 * dt);
      state.vx *= airDrag;
      state.vz *= airDrag;
      state.x += state.vx * dt;
      state.z += state.vz * dt;
      state.y += state.vy * dt;
      state.vy -= GRAVITY_AIR * dt;

      state.edge = damp(state.edge, 0, 4, dt);
      state.tuck = damp(state.tuck, forward > 0.2 ? 0.75 : 0.35, 6, dt);
      state.brakeAmount = damp(state.brakeAmount, 0, 8, dt);
      state.speed = Math.hypot(state.vx, state.vz);
      state.maxSpeed = Math.max(state.maxSpeed, state.speed * 3.6);
      state.offTrail = this.isOffTrail(state.x, state.z);

      const ground = this.groundAt(state.x, state.z);
      if (state.y <= ground && state.vy <= 0) {
        // Impact vertical relatif à la pente (et non au sol horizontal).
        const eg = 0.5;
        const lgx = (this.groundAt(state.x + eg, state.z) - this.groundAt(state.x - eg, state.z)) / (2 * eg);
        const lgz = (this.groundAt(state.x, state.z + eg) - this.groundAt(state.x, state.z - eg)) / (2 * eg);
        const groundRate = lgx * state.vx + lgz * state.vz;
        const impact = Math.max(0, -(state.vy - groundRate));
        const speed = Math.hypot(state.vx, state.vz);
        const fx = Math.sin(state.yaw);
        const fz = Math.cos(state.yaw);
        const along = speed > 0.05 ? (state.vx * fx + state.vz * fz) / speed : 1;
        const slipAngle = Math.acos(clamp(along, -1, 1));
        state.y = ground;
        state.vy = 0;
        state.lastImpact = impact;
        state.speed = speed;

        const trickGrace = turns >= 1 ? 0.4 : 0;
        const badLanding = (speed > 5.5 && slipAngle > Math.max(1.0, disc.slipThreshold + 0.08) + trickGrace) || impact > 15.5;
        if (badLanding) {
          const side = Math.sign(state.vx * Math.cos(state.yaw) - state.vz * Math.sin(state.yaw)) || state.crashSide;
          events.push(this.enterCrash(state, side, 'landing'));
          return events;
        }

        const flightTime = state.airTime;
        state.status = 'skiing';
        state.airTime = 0;
        state.airSpin = 0;
        state.trickTurns = 0;
        events.push({ type: 'land', impact, airTime: flightTime, turns });
        // Petite correction d'assiette si l'atterrissage est légèrement de travers.
        if (slipAngle > 0.25 && speed > 2) {
          const rx = Math.cos(state.yaw);
          const rz = -Math.sin(state.yaw);
          const vf = state.vx * fx + state.vz * fz;
          const vr = (state.vx * rx + state.vz * rz) * 0.45;
          state.vx = fx * vf + rx * vr;
          state.vz = fz * vf + rz * vr;
        }
      }
      return this.checkFinish(state, events);
    }

    // ── Ski au sol ───────────────────────────────────────────────────────────
    const speedBefore = Math.hypot(state.vx, state.vz);
    const speedNorm = clamp(speedBefore / 28, 0, 1);
    const authority = 0.35 + 0.65 * Math.min(1, speedBefore / 6);
    const brakeGrip = brake > 0.15;
    const turnRate = (1.7 - 0.5 * speedNorm) * authority * (brakeGrip ? 0.82 : 1) * disc.turnMul;
    state.yaw += steer * turnRate * dt;

    // Gravité projetée sur le plan tangent.
    const eps = 0.5;
    const gx = (this.groundAt(state.x + eps, state.z) - this.groundAt(state.x - eps, state.z)) / (2 * eps);
    const gz = (this.groundAt(state.x, state.z + eps) - this.groundAt(state.x, state.z - eps)) / (2 * eps);
    const metric = 1 + gx * gx + gz * gz;
    state.vx += (-GRAVITY * gx / metric) * dt;
    state.vz += (-GRAVITY * gz / metric) * dt;

    const fx = Math.sin(state.yaw);
    const fz = Math.cos(state.yaw);
    const rx = Math.cos(state.yaw);
    const rz = -Math.sin(state.yaw);
    let vf = state.vx * fx + state.vz * fz;
    let vr = state.vx * rx + state.vz * rz;

    const offTrail = this.isOffTrail(state.x, state.z);
    const tuck = brakeGrip ? 0 : clamp(forward, 0, 1);

    // Prise de carre : la glisse latérale est absorbée par les carres.
    let grip: number;
    if (brakeGrip) {
      grip = 0.72 + 0.5 * Math.abs(steer);
    } else {
      grip = 9.0 + 3.6 * Math.abs(steer);
    }
    if (offTrail) grip *= 0.72;
    grip *= disc.gripMul * cond.gripMul;
    vr *= Math.exp(-grip * dt);

    // Freinage : les skis en chasse-neige mordent la neige.
    if (brake > 0.01) {
      const decel = BRAKE_DECEL * brake * disc.brakeMul * (offTrail ? 0.85 : 1) * dt;
      if (Math.abs(vf) <= decel) vf = 0;
      else vf -= Math.sign(vf) * decel;
    }

    // Traînée aérodynamique + frottement de glisse + poudreuse hors-piste.
    const dragK =
      lerp(DRAG_NORMAL, DRAG_TUCK, tuck) * disc.dragMul * cond.dragMul +
      (brakeGrip ? 0.0018 * brake : 0) +
      (offTrail ? OFF_TRAIL_DRAG * disc.offTrailDragMul * cond.offTrailDragMul : 0);
    vf -= vf * Math.abs(vf) * dragK * dt;
    if (Math.abs(vf) > 0.12) vf -= Math.sign(vf) * ROLL_FRICTION * disc.rollFrictionMul * dt;
    else if (brakeGrip && Math.abs(vf) < 0.3) vf = 0;
    // Légère perte d'énergie en virage appuyé.
    if (Math.abs(steer) > 0.05 && Math.abs(vf) > 1) vf -= Math.sign(vf) * Math.abs(steer) * 0.28 * dt;

    state.vx = fx * vf + rx * vr;
    state.vz = fz * vf + rz * vr;

    // Limite de sécurité (discipline + météo).
    const maxSpeedMs = MAX_SPEED_MS * disc.maxSpeedMul * cond.maxSpeedMul;
    const rawSpeed = Math.hypot(state.vx, state.vz);
    if (rawSpeed > maxSpeedMs) {
      const k = maxSpeedMs / rawSpeed;
      state.vx *= k;
      state.vz *= k;
    }

    state.x += state.vx * dt;
    state.z += state.vz * dt;
    state.y = this.groundAt(state.x, state.z);
    state.speed = Math.hypot(state.vx, state.vz);
    state.maxSpeed = Math.max(state.maxSpeed, state.speed * 3.6);
    state.offTrail = this.isOffTrail(state.x, state.z);

    // ── Tremplin du snowpark : la pente se relève puis s'interrompt (lèvre) → décollage auto ──
    if (this.groundOverride && disc.canJump && state.speed > 7 && state.status === 'skiing') {
      const sp = Math.max(1, state.speed);
      const ux = state.vx / sp;
      const uz = state.vz / sp;
      const g0 = state.y;
      const back = 0.07;
      const gBack = this.groundAt(state.x - ux * sp * back, state.z - uz * sp * back);
      const slopeBack = (g0 - gBack) / (sp * back);
      const tn = 0.055;
      const tf = 0.22;
      const gNear = this.groundAt(state.x + ux * sp * tn, state.z + uz * sp * tn);
      const gFar = this.groundAt(state.x + ux * sp * tf, state.z + uz * sp * tf);
      const slopeNear = (gNear - g0) / (sp * tn);
      const slopeFar = (gFar - g0) / (sp * tf);
      if (slopeBack > 0.17 && slopeNear < slopeBack * 0.45 && slopeFar < 0.05) {
        const pop = clamp(slopeBack * sp * 0.3 + (disc.canTrick ? 3.1 : 2.0), 5.4, 6.6);
        state.vy = pop;
        state.y = g0 + 0.04;
        state.status = 'airborne';
        state.airTime = 0;
        state.airSpin = 0;
        state.trickTurns = 0;
        events.push({ type: 'jump' });
        return this.checkFinish(state, events);
      }
    }

    const slipAngle = Math.atan2(Math.abs(vr), Math.max(0.01, Math.abs(vf)));
    state.slip = clamp(slipAngle / 0.95, 0, 1);
    state.edge = damp(state.edge, Math.abs(steer), 11, dt);
    state.tuck = damp(state.tuck, tuck, 8, dt);
    state.brakeAmount = damp(state.brakeAmount, brake, 12, dt);

    // Dérapage critique (freinage appuyé en virage à vitesse élevée) → chute.
    if (slipAngle > disc.slipThreshold && state.speed > 6.2) {
      state.slipTimer += dt;
      if (state.slipTimer > 0.1) {
        events.push(this.enterCrash(state, Math.sign(steer) || 1, 'slip'));
        return events;
      }
    } else {
      state.slipTimer = Math.max(0, state.slipTimer - dt * 2);
    }

    // Saut.
    if (jump && disc.canJump) {
      state.vy = (5.4 + 0.06 * Math.min(state.speed, 28)) * disc.jumpMul;
      state.y = state.y + 0.04;
      state.status = 'airborne';
      state.airTime = 0;
      state.airSpin = 0;
      state.trickTurns = 0;
      events.push({ type: 'jump' });
      return this.checkFinish(state, events);
    }

    return this.checkFinish(state, events);
  }

  private checkFinish(state: SkierState, events: PhysicsEvent[]): PhysicsEvent[] {
    const world = this.world;
    if (
      this.finishEnabled &&
      (state.status === 'skiing' || state.status === 'airborne') &&
      !state.finished &&
      state.z >= world.finishZ &&
      world.trailDistance(state.x, state.z) <= world.trailHalfWidth + 14
    ) {
      state.finished = true;
      state.status = 'finished';
      state.speed = Math.hypot(state.vx, state.vz);
      events.push({ type: 'finish', time: state.runTime, maxSpeed: state.maxSpeed, crashes: state.crashes });
      return events;
    }
    if (world.isOutOfBounds(state.x, state.z)) {
      respawnOnTrail(state, world);
      events.push({ type: 'reset' });
    }
    return events;
  }
}
