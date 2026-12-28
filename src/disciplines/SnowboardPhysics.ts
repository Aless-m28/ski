import type { TerrainLike, Vec3 } from '../physics/Terrain';
import { SNOW, type SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du snowboard : controleur INDEPENDANT de celui du ski.
 * Une seule planche, un seul carre actif, virages qui demandent de la vitesse,
 * powerslide (frein), ollie, rotations en l'air, grabs et score de tricks.
 *
 * Convention : avant = (sin(yaw), 0, cos(yaw)) ; steer = +1 = virage a droite
 * (le yaw diminue) ; la normale du terrain pointe vers le haut.
 */

export type BoardMode = 'ground' | 'air' | 'crashed';

export interface BoardState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  edge: number;
  slopeAngle: number;
  slopeDir: Vec3;
  grounded: boolean;
  airTime: number;
  airPeak: number;
  airStartY: number;
  mode: BoardMode;
  crashTimer: number;
  crashReason: string;
  crashSpin: number;
  jumpCooldown: number;
  jumpLatch: boolean;
  slip: number;
  slipAngle: number;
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
  /** Rotation cumulee pendant le saut en cours (rad). */
  rotation: number;
  /** Score de tricks cumule. */
  trickScore: number;
  /** Dernier gain de tricks (saut pose proprement). */
  trickPending: number;
  /** Powerslide en cours. */
  sliding: boolean;
  agl: number;
}

export const BOARD = {
  g: 9.81,
  fixedDt: 1 / 120,
  dragBase: 0.0052,
  dragTuck: 0.0034,
  dragBrake: 0.012,
  jumpSpeed: 4.7,
  jumpCooldown: 0.4,
  turnSlow: 0.32,
  turnFast: 1.2,
  turnHighMin: 0.85,
  airTurn: 3.4,
  edgeRate: 6.5,
  flatGrip: 0.22,
  slideGrip: 0.35,
  slideDecel: 3.2,
  pushAccel: 1.5,
  skidScrub: 0.45,
  crashImpactSpeed: 12.5,
  recoverDelay: 0.25,
  autoRecover: 2.5,
} as const;

const LIMIT = 24000 - 150;

export function createBoardState(): BoardState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    edge: 0,
    slopeAngle: 0,
    slopeDir: { x: 0, y: 0, z: 1 },
    grounded: true,
    airTime: 0,
    airPeak: 0,
    airStartY: 0,
    mode: 'ground',
    crashTimer: 0,
    crashReason: '',
    crashSpin: 0,
    jumpCooldown: 0,
    jumpLatch: false,
    slip: 0,
    slipAngle: 0,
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
    agl: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 0, z: 1 };
const nxt: Vec3 = { x: 0, y: 0, z: 1 };

export class SnowboardPhysics implements Controller<BoardState> {
  readonly id = 'snowboard' as const;
  readonly state: BoardState = createBoardState();
  /** [maniabilite, freestyle, stabilite] 0..1. */
  private stats: [number, number, number] = [0.4, 0.4, 0.4];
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

  /** Multiplicateurs 0.85..1.15 a partir des statistiques. */
  private get handlingMul(): number {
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
    s.slipAngle = 0;
    s.carve = 1;
    s.speed = speed;
    s.lean = 0;
    s.pitch = 0;
    s.lastImpact = 0;
    s.rotation = 0;
    s.sliding = false;
    s.agl = 0;
  }

  /** Ecarte la planche de l'obstacle de la chute : point libre vers le bas de la pente (12 m max). */
  private nudgeDownhill(s: BoardState, probe: CollisionProbe | null): void {
    const T = this.terrain;
    if (!probe) return;
    const hitAt = (x: number, z: number): boolean => !!probe(x, z, T.heightAt(x, z) + 0.7, 0.4);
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

  private recover(s: BoardState, probe: CollisionProbe | null = null): void {
    this.nudgeDownhill(s, probe ?? this.probe);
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
    s.slipAngle = 0;
    s.carve = 1;
    s.lean = 0;
    s.pitch = 0;
    s.jumpCooldown = 0.25;
    s.jumpLatch = false;
    s.speed = 0;
    s.rotation = 0;
    s.sliding = false;
  }

  private crash(s: BoardState, reason: string, spin: number): void {
    s.mode = 'crashed';
    s.grounded = true;
    s.crashTimer = 0;
    s.crashReason = reason;
    s.crashSpin = spin;
    s.crashes++;
    s.vel.x *= -0.25;
    s.vel.z *= -0.25;
    s.vel.y = 0;
    s.airTime = 0;
    s.slip = 0;
    s.slipAngle = 0;
    s.carve = 0;
    s.sliding = false;
    s.rotation = 0;
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const props = SNOW[ctx.snow];
    const g = BOARD.g;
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
      s.agl = 0;
      if ((input.recover && s.crashTimer >= BOARD.recoverDelay) || s.crashTimer >= BOARD.autoRecover) {
        this.recover(s, probe);
      }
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

    const hx = Math.sin(s.yaw);
    const hz = Math.cos(s.yaw);

    s.agl = Math.max(0, s.pos.y - T.heightAt(s.pos.x, s.pos.z));

    // ------------------------------------------------------------- en l'air
    if (s.mode === 'air') {
      s.airTime += dt;
      const spinRate = BOARD.airTurn * (0.7 + 0.6 * this.stats[1]);
      const dYaw = -steerIn * spinRate * dt;
      s.yaw = wrapAngle(s.yaw + dYaw);
      s.rotation += Math.abs(dYaw);
      s.vel.y -= g * dt;
      const k = input.tuck ? BOARD.dragTuck : BOARD.dragBase;
      const sp = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      const dk = 1 - k * sp * dt;
      s.vel.x *= dk;
      s.vel.y *= dk;
      s.vel.z *= dk;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;

      const gh = T.heightAt(s.pos.x, s.pos.z);
      s.airPeak = Math.max(s.airPeak, s.pos.y - gh);
      s.edge = damp(s.edge, 0, 5, dt);
      s.lean = damp(s.lean, steerIn * 0.3, 4, dt);
      const hsp = Math.hypot(s.vel.x, s.vel.z);
      s.pitch = damp(s.pitch, Math.atan2(s.vel.y, Math.max(2, hsp)) * 0.5, 6, dt);
      s.agl = Math.max(0, s.pos.y - gh);

      if (s.pos.y <= gh) {
        const ln = T.normalAt(s.pos.x, s.pos.z, nxt);
        const vn = s.vel.x * ln.x + s.vel.y * ln.y + s.vel.z * ln.z;
        const impact = -vn;
        s.lastImpact = impact;
        let yawErr = 0;
        if (hsp > 2) {
          const velYaw = Math.atan2(s.vel.x, s.vel.z);
          yawErr = Math.abs(wrapAngle(velYaw - s.yaw));
        }
        // Reception tolerante : de face, ou en switch (planche a 180 deg).
        const badYaw = yawErr > 1.25 && yawErr < Math.PI - 0.45;
        const heavy = impact > BOARD.crashImpactSpeed * this.stabMul || (badYaw && impact > 2.5);
        s.pos.y = gh;
        if (heavy && this.grace <= 0) {
          this.crash(s, 'Réception ratée', steerIn >= 0 ? 2.4 : -2.4);
          s.pos.y = gh;
          s.speed = Math.hypot(s.vel.x, s.vel.z);
          return;
        }
        if (vn < 0) {
          s.vel.x -= ln.x * vn;
          s.vel.y -= ln.y * vn;
          s.vel.z -= ln.z * vn;
        }
        const absorb = 1 - clamp(impact * 0.02, 0, 0.24);
        s.vel.x *= absorb;
        s.vel.y *= absorb;
        s.vel.z *= absorb;
        // Score de tricks : rotations, temps de vol, grab (Maj en l'air).
        const grab = input.tuck ? 15 : 0;
        const gained = (s.rotation * 57.2958 * 0.6 + s.airTime * 10 + grab) * this.freeMul;
        if (gained > 0) {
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

      // Direction : la planche demande de la vitesse pour tourner.
      const speedF = clamp(speed / 12, 0, 1);
      const highCut = 1 - 0.45 * clamp((speed - 12) / 28, 0, 1);
      let turn = (BOARD.turnSlow + (BOARD.turnFast - BOARD.turnSlow) * speedF * highCut) * this.handlingMul;
      if (highCut < 1 && speed > 14) turn = Math.max(BOARD.turnHighMin, turn);
      if (slide) turn *= 0.8;
      if (input.tuck) turn *= 0.88;
      s.yaw = wrapAngle(s.yaw - steerIn * turn * dt);

      const edgeTarget = slide ? 0 : steerIn * (0.3 + 0.7 * clamp(speed / 12, 0, 1));
      s.edge = damp(s.edge, edgeTarget, BOARD.edgeRate, dt);

      // Base locale tangente au terrain.
      const fn = hx * n.x + hz * n.z;
      let fx = hx - n.x * fn;
      let fy = -n.y * fn;
      let fz = hz - n.z * fn;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      // laterale = n x forward
      const lx = n.y * fz - n.z * fy;
      const ly = n.z * fx - n.x * fz;
      const lz = n.x * fy - n.y * fx;

      const vn = s.vel.x * n.x + s.vel.y * n.y + s.vel.z * n.z;
      s.vel.x -= n.x * vn;
      s.vel.y -= n.y * vn;
      s.vel.z -= n.z * vn;
      let vf = s.vel.x * fx + s.vel.y * fy + s.vel.z * fz;
      let vl = s.vel.x * lx + s.vel.y * ly + s.vel.z * lz;

      // 1. Gravite projetee sur la pente.
      const gt = g * sinSlope * dt;
      vf += (s.slopeDir.x * fx + s.slopeDir.y * fy + s.slopeDir.z * fz) * gt;
      vl += (s.slopeDir.x * lx + s.slopeDir.y * ly + s.slopeDir.z * lz) * gt;

      // 2. Poussee (a basse vitesse seulement).
      if (input.forward && speed < 4.5) {
        vf += BOARD.pushAccel * (1 - speed / 4.5) * dt;
      }

      // 3. Resistance de l'air.
      const kDrag = input.brake ? BOARD.dragBrake : input.tuck ? BOARD.dragTuck : BOARD.dragBase;
      const dragK = 1 - kDrag * speed * dt;
      vf *= dragK;
      vl *= dragK;

      // 4. Accroche laterale du carre (planche a plat = peu d'accroche).
      let gripMul = BOARD.flatGrip + (1 - BOARD.flatGrip) * Math.abs(s.edge);
      if (slide) gripMul *= BOARD.slideGrip;
      const gripAccel = props.edgeGrip * g * ny * gripMul * (0.9 + 0.2 * this.stats[2]);
      vl -= clamp(vl, -gripAccel * dt, gripAccel * dt);

      // 5. Frottement de la neige (une planche a plat frotte plus que deux skis).
      const frictionMul = 1.18 * (input.tuck ? 0.95 : 1) * (slide ? 1.5 : 1);
      const fricDecel = props.friction * frictionMul * g * ny * dt;

      // 6. Derapage : la vitesse laterale gratte la neige.
      const scrub = Math.min(Math.abs(vf), Math.abs(vl) * BOARD.skidScrub * props.skidBrake * dt);

      // 7. Powerslide (frein) : la planche se met en travers.
      const slideDecel = slide
        ? Math.min(Math.abs(vf), BOARD.slideDecel * props.brakeEfficiency * clamp(speed / 3, 0, 1) * dt)
        : 0;

      const slow = fricDecel + scrub + slideDecel;
      if (Math.abs(vf) <= slow) vf = 0;
      else vf -= Math.sign(vf) * slow;

      // 8. Jamais de glisse sur le plat.
      const stopAngle = Math.atan(props.friction * frictionMul * 0.95);
      if (s.slopeAngle < stopAngle && Math.hypot(vf, vl) < 1.3) {
        vf = 0;
        vl = 0;
      }

      s.vel.x = fx * vf + lx * vl;
      s.vel.y = fy * vf + ly * vl;
      s.vel.z = fz * vf + lz * vl;

      s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.slip = vl;
      s.slipAngle = Math.atan2(Math.abs(vl), Math.abs(vf) + 0.01);
      s.carve = clamp(1 - Math.abs(vl) / (1.9 + 0.1 * Math.abs(vf)), 0, 1);
      s.lean = damp(s.lean, -s.edge * 0.5 * clamp(s.speed / 6, 0, 1), 8, dt);
      s.pitch = damp(s.pitch, 0, 8, dt);

      const ox = s.pos.x;
      const oz = s.pos.z;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);

      if (s.pos.y > gh + 0.35) {
        // Le sol se derobe : on decolle (bosse, tremplin, crete).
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

      // Ollie.
      if (jumpPressed && s.mode === 'ground' && s.jumpCooldown <= 0) {
        const pop = (4.2 + 0.5 * s.edge * s.edge + (this.stats[1] - 0.4) * 1.2) * 1.0;
        const jv = Math.max(3.4, Math.min(BOARD.jumpSpeed + 0.6, pop));
        s.vel.x += n.x * jv;
        s.vel.y += n.y * jv;
        s.vel.z += n.z * jv;
        s.pos.y += 0.04;
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airStartY = s.pos.y;
        s.airPeak = 0;
        s.jumps++;
        s.jumpCooldown = BOARD.jumpCooldown;
        s.rotation = 0;
        s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      }
    }

    // ------------------------------------------------------------ obstacles
    if (probe && this.grace <= 0) {
      const hit = probe(s.pos.x, s.pos.z, s.pos.y + 0.7, 0.4);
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
