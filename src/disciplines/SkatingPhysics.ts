import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import type { WorldFeatures } from '../world/WorldFeatures';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique du patinage sur glace (lac gele, piste de glace).
 * Glisse quasi sans frottement, virages sur les carres (le patin mord quand
 * on incline), pirouettes (rotation sur place a basse vitesse + rotations en
 * l'air), freinage en derapage (Ctrl / S). Hors de la glace (neige) = chute.
 */

export type SkatingMode = 'ground' | 'air' | 'crashed';

export interface SkatingState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  edge: number;
  slopeAngle: number;
  slopeDir: Vec3;
  grounded: boolean;
  airTime: number;
  airPeak: number;
  mode: SkatingMode;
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
  sliding: boolean;
  rotation: number;
  trickScore: number;
  trickPending: number;
  onIce: boolean;
  agl: number;
}

export const SKATE = {
  g: 9.81,
  pushAccel: 3.6,
  maxPush: 10.5,
  brakeDecel: 6.8,
  slideDecel: 4.2,
  turnSlow: 2.1,
  turnFast: 1.45,
  airTurn: 5.2,
  edgeRate: 8,
  jumpSpeed: 3.1,
  jumpCooldown: 0.4,
  spinGroundRate: 3.2,
  friction: 0.012,
  crashImpact: 11,
  recoverDelay: 0.3,
  autoRecover: 3,
} as const;

const LIMIT = 24000 - 150;

export function createSkatingState(): SkatingState {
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
    mode: 'ground',
    crashTimer: 0,
    crashReason: '',
    crashSpin: 0,
    jumpCooldown: 0,
    jumpLatch: false,
    slip: 0,
    carve: 1,
    snow: 'ice',
    speed: 0,
    distance: 0,
    maxSpeed: 0,
    lean: 0,
    pitch: 0,
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    sliding: false,
    rotation: 0,
    trickScore: 0,
    trickPending: 0,
    onIce: true,
    agl: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 0, z: 1 };
const nxt: Vec3 = { x: 0, y: 0, z: 1 };

export class SkatingPhysics implements Controller<SkatingState> {
  readonly id = 'skating' as const;
  readonly state: SkatingState = createSkatingState();
  private stats: [number, number, number] = [0.4, 0.4, 0.4];
  public probe: CollisionProbe | null;
  private grace = 0;

  constructor(
    public terrain: TerrainLike,
    probe: CollisionProbe | null = null,
    private readonly features: WorldFeatures | null = null,
  ) {
    this.probe = probe;
  }

  setStats(stats: readonly [number, number, number]): void {
    this.stats = [clamp(stats[0], 0, 1), clamp(stats[1], 0, 1), clamp(stats[2], 0, 1)];
  }

  /** [glisse, figures, stabilite]. */
  private get glideMul(): number {
    return 0.85 + 0.3 * this.stats[0];
  }
  private get spinMul(): number {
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
    s.onIce = true;
    s.agl = 0;
  }

  private recover(s: SkatingState): void {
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
  }

  private crash(s: SkatingState, reason: string, spin: number): void {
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

  private iceAt(x: number, z: number, snow: SnowType): boolean {
    if (snow === 'ice') return true;
    if (snow === 'powder') return false;
    return !!this.features?.areaAt(x, z, 'skating');
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const g = SKATE.g;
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
        const k = Math.max(0, hs - 5.5 * dt) / hs;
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
      if ((input.recover && s.crashTimer >= SKATE.recoverDelay) || s.crashTimer >= SKATE.autoRecover) this.recover(s);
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
    const ice = this.iceAt(s.pos.x, s.pos.z, ctx.snow);
    s.onIce = ice;
    s.agl = Math.max(0, s.pos.y - T.heightAt(s.pos.x, s.pos.z));

    // ------------------------------------------------------------- en l'air
    if (s.mode === 'air') {
      s.airTime += dt;
      const spinRate = SKATE.airTurn * (0.7 + 0.6 * this.stats[1]);
      const dYaw = -steerIn * spinRate * dt;
      s.yaw = wrapAngle(s.yaw + dYaw);
      s.rotation += Math.abs(dYaw);
      s.vel.y -= g * dt;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);
      s.airPeak = Math.max(s.airPeak, s.pos.y - gh);
      s.edge = damp(s.edge, 0, 5, dt);
      s.lean = damp(s.lean, steerIn * 0.3, 5, dt);
      const hsp = Math.hypot(s.vel.x, s.vel.z);
      s.pitch = damp(s.pitch, Math.atan2(s.vel.y, Math.max(2, hsp)) * 0.4, 6, dt);
      s.agl = Math.max(0, s.pos.y - gh);
      if (s.pos.y <= gh) {
        const ln = T.normalAt(s.pos.x, s.pos.z, nxt);
        const vn = s.vel.x * ln.x + s.vel.y * ln.y + s.vel.z * ln.z;
        const impact = -vn;
        s.lastImpact = impact;
        s.pos.y = gh;
        if (impact > SKATE.crashImpact * this.stabMul && this.grace <= 0) {
          this.crash(s, 'Réception ratée', steerIn >= 0 ? 2.2 : -2.2);
          s.speed = Math.hypot(s.vel.x, s.vel.z);
          return;
        }
        if (vn < 0) {
          s.vel.x -= ln.x * vn;
          s.vel.y -= ln.y * vn;
          s.vel.z -= ln.z * vn;
        }
        s.vel.x *= 0.94;
        s.vel.z *= 0.94;
        if (s.airTime > 0.15 || s.rotation > 0.5) {
          const gained = (s.rotation * 57.2958 * 0.55 + s.airTime * 10) * this.spinMul;
          if (gained > 1) {
            s.trickPending = Math.round(gained * 10) / 10;
            s.trickScore += s.trickPending;
          }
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
      if (!ice && this.grace <= 0) {
        // Sorti de la glace (neige poudreuse / terre) : le patin s'enfonce et accroche.
        this.crash(s, 'Chute : hors de la glace', steerIn >= 0 ? 2 : -2);
        return;
      }
      const speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      const slide = input.brake || input.back;
      s.sliding = slide;
      // Pirouette sur place : a basse vitesse, le patineur tourne sur lui-meme.
      const pirouette = Math.abs(steerIn) > 0.25 && speed < 1.4 && !slide;
      if (pirouette) {
        const dYaw = steerIn * SKATE.spinGroundRate * this.spinMul * dt;
        s.yaw = wrapAngle(s.yaw + dYaw);
        s.rotation += Math.abs(dYaw);
        if (s.rotation > Math.PI * 2) {
          s.trickPending = Math.round(20 * this.spinMul * 10) / 10;
          s.trickScore += s.trickPending;
          s.rotation -= Math.PI * 2;
        }
      } else {
        if (s.mode === 'ground' && s.rotation > 0.4 && speed >= 3) {
          // Fin de pirouette en glisse.
          s.trickPending = Math.round(s.rotation * 57.2958 * 0.12 * this.spinMul * 10) / 10;
          s.trickScore += s.trickPending;
          s.rotation = 0;
        }
        const speedF = clamp(speed / 10, 0, 1);
        const turn = (SKATE.turnSlow + (SKATE.turnFast - SKATE.turnSlow) * speedF) * (0.85 + 0.3 * this.stats[2]);
        s.yaw = wrapAngle(s.yaw - steerIn * turn * dt);
      }
      const edgeTarget = slide ? 0 : steerIn * (0.3 + 0.7 * clamp(speed / 9, 0, 1));
      s.edge = damp(s.edge, edgeTarget, SKATE.edgeRate, dt);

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

      // 1. Gravite projetee (la glace suit le relief du lac).
      const gt = g * sinSlope * dt;
      vf += (s.slopeDir.x * fx + s.slopeDir.y * fy + s.slopeDir.z * fz) * gt;
      vl += (s.slopeDir.x * lx + s.slopeDir.y * ly + s.slopeDir.z * lz) * gt;

      // 2. Poussees (a basse vitesse).
      if (input.forward && vf < SKATE.maxPush) {
        vf += SKATE.pushAccel * this.glideMul * (1 - vf / SKATE.maxPush) * dt;
      }
      if (pirouette && Math.hypot(vf, vl) > 0.4) {
        const k = Math.max(0, 1 - 2.2 * dt);
        vf *= k;
        vl *= k;
      }

      // 3. Freinage en derapage : les patins se mettent en travers.
      const brakeDecel = input.brake ? SKATE.brakeDecel : slide ? SKATE.slideDecel : 0;
      if (brakeDecel > 0) {
        const dec = Math.min(Math.abs(vf), brakeDecel * dt * clamp(speed / 2.5, 0, 1));
        if (Math.abs(vf) > 1e-4) vf -= Math.sign(vf) * dec;
      }

      // 4. Carres : la lame mord quand le patin est incline, glisse sinon.
      let grip = 0.1 + 0.9 * Math.abs(s.edge);
      if (slide) grip *= 0.25;
      if (pirouette) grip *= 0.2;
      const gripAccel = 12 * ny * grip * (0.9 + 0.2 * this.stats[2]);
      vl -= clamp(vl, -gripAccel * dt, gripAccel * dt);

      // 5. Frottement tres faible de la glace.
      const fricDecel = SKATE.friction * g * ny * dt * 1.3;
      if (Math.abs(vf) > 1e-4) vf -= Math.sign(vf) * Math.min(Math.abs(vf), fricDecel);

      s.vel.x = fx * vf + lx * vl;
      s.vel.y = fy * vf + ly * vl;
      s.vel.z = fz * vf + lz * vl;

      s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.slip = vl;
      s.carve = clamp(1 - Math.abs(vl) / (1.8 + 0.1 * Math.abs(vf)), 0, 1);
      s.lean = damp(s.lean, -s.edge * 0.5 * clamp(s.speed / 6, 0, 1), 8, dt);
      s.pitch = damp(s.pitch, 0, 8, dt);

      const ox = s.pos.x;
      const oz = s.pos.z;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);
      if (s.pos.y > gh + 0.35) {
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airPeak = s.pos.y - gh;
      } else {
        s.pos.y = gh;
        s.grounded = true;
        s.distance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
        if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
      }

      // Saut (petit saut de patineur, rotation en l'air).
      if (jumpPressed && s.mode === 'ground' && s.jumpCooldown <= 0) {
        const jv = SKATE.jumpSpeed * (0.85 + 0.3 * this.stats[1]);
        s.vel.x += n.x * jv;
        s.vel.y += n.y * jv;
        s.vel.z += n.z * jv;
        s.pos.y += 0.04;
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airPeak = 0;
        s.jumps++;
        s.jumpCooldown = SKATE.jumpCooldown;
        s.rotation = 0;
        s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      }
    }

    // ------------------------------------------------------------ obstacles
    if (probe && this.grace <= 0) {
      const hit = probe(s.pos.x, s.pos.z, s.pos.y + 0.8, 0.4);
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
