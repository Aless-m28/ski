import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { SnowType } from '../physics/Snow';
import type { CollisionProbe } from '../physics/SkiPhysics';
import type { WorldFeatures } from '../world/WorldFeatures';
import { clamp, damp, wrapAngle } from '../world/Random';
import type { Controller, PlayerInput, RigState, StepContext } from './types';

/**
 * Physique de l'alpinisme / escalade : UNE discipline, DEUX modes.
 * - Marche (piolets) : deplacement lent a pied, la montee consomme l'endurance.
 * - Escalade (paroi rocheuse ou glace) : dans une voie balisee ou sur une pente
 *   raide de l'itineraire, la progression se fait prise par prise, plus lente,
 *   et l'endurance baisse. Endurance epuisee ou prise manquee = chute.
 * La cordee est simple : le joueur progresse seul, encorde.
 */

export type AlpinismMode = 'walk' | 'climb';

export interface AlpinismState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  edge: number;
  slopeAngle: number;
  slopeDir: Vec3;
  grounded: boolean;
  mode: 'ground' | 'crashed';
  climbing: boolean;
  /** Endurance 0..100. */
  stamina: number;
  /** 0..1 : risque de prise manquee accumule. */
  slipT: number;
  /** 0..1 : progression de la voie (pour le HUD). */
  hold: number;
  pitch: number;
  lean: number;
  snow: SnowType;
  speed: number;
  distance: number;
  maxSpeed: number;
  crashTimer: number;
  crashReason: string;
  crashSpin: number;
  lastImpact: number;
  jumps: number;
  landings: number;
  crashes: number;
  agl: number;
  /** Derniere raison de chute (pour les tests / le HUD). */
  falls: number;
}

export const ALP = {
  g: 9.81,
  walkSpeed: 2.3,
  climbSpeed: 0.95,
  turnRate: 1.9,
  climbTurnRate: 0.7,
  staminaMax: 100,
  climbDrain: 4.6,
  walkDrain: 2.2,
  restRegen: 5.5,
  iceDrainMul: 1.45,
  slipMax: 1,
  /** Vitesse initiale de glissade apres une chute (m/s) : glisse quelques metres, pas des kilometres. */
  fallSlide: 12,
  recoverDelay: 0.6,
  autoRecover: 2.6,
} as const;

const LIMIT = 24000 - 150;

export function createAlpinismState(): AlpinismState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    edge: 0,
    slopeAngle: 0,
    slopeDir: { x: 0, y: 0, z: 1 },
    grounded: true,
    mode: 'ground',
    climbing: false,
    stamina: ALP.staminaMax,
    slipT: 0,
    hold: 0,
    pitch: 0,
    lean: 0,
    snow: 'packed',
    speed: 0,
    distance: 0,
    maxSpeed: 0,
    crashTimer: 0,
    crashReason: '',
    crashSpin: 0,
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    agl: 0,
    falls: 0,
  };
}

const nrm: Vec3 = { x: 0, y: 0, z: 1 };

export class AlpinismPhysics implements Controller<AlpinismState> {
  readonly id = 'alpinism' as const;
  readonly state: AlpinismState = createAlpinismState();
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

  /** [endurance, technique, stabilite]. */
  private get staminaMul(): number {
    return 0.85 + 0.3 * this.stats[0];
  }
  private get techMul(): number {
    return 0.85 + 0.3 * this.stats[1];
  }

  place(x: number, z: number, yaw: number, _speed = 0): void {
    const s = this.state;
    void _speed;
    s.pos.x = clamp(x, -LIMIT, LIMIT);
    s.pos.z = clamp(z, -LIMIT, LIMIT);
    s.pos.y = this.terrain.heightAt(s.pos.x, s.pos.z);
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.yaw = wrapAngle(yaw);
    s.edge = 0;
    s.grounded = true;
    s.mode = 'ground';
    s.climbing = false;
    s.stamina = ALP.staminaMax;
    s.slipT = 0;
    s.hold = 0;
    s.pitch = 0;
    s.lean = 0;
    s.crashTimer = 0;
    s.crashReason = '';
    s.crashSpin = 0;
    s.lastImpact = 0;
    s.speed = 0;
    s.agl = 0;
    this.grace = 0;
  }

  private recover(s: AlpinismState): void {
    this.grace = 0.7;
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.pos.y = this.terrain.heightAt(s.pos.x, s.pos.z);
    s.mode = 'ground';
    s.grounded = true;
    s.crashTimer = 0;
    s.crashReason = '';
    s.crashSpin = 0;
    s.climbing = false;
    s.stamina = Math.max(s.stamina, 35);
    s.slipT = 0;
    s.pitch = 0;
    s.lean = 0;
    s.speed = 0;
  }

  private fall(s: AlpinismState, reason: string): void {
    s.mode = 'crashed';
    s.crashTimer = 0;
    s.crashReason = reason;
    s.crashes++;
    s.falls++;
    s.climbing = false;
    s.slipT = 0;
    const k = ALP.fallSlide / Math.max(1, Math.hypot(s.slopeDir.x, s.slopeDir.z));
    s.vel.x = s.slopeDir.x * k;
    s.vel.z = s.slopeDir.z * k;
    s.vel.y = 0;
    s.crashSpin = (Math.sin(s.yaw * 3.1) >= 0 ? 1 : -1) * 1.8;
  }

  /** La voie d'escalade ou l'itineraire sont-ils ici ? */
  private inClimbZone(x: number, z: number): boolean {
    const f = this.features;
    if (!f) return false;
    return !!f.areaAt(x, z, 'climbing') || !!f.areaAt(x, z, 'alpinism');
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const T = ctx.terrain;
    this.terrain = T;
    const s = this.state;
    const steerIn = clamp(input.steer, -1, 1);
    s.snow = ctx.snow;
    if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);

    // --------------------------------------------------------------- chute
    if (s.mode === 'crashed') {
      s.crashTimer += dt;
      s.crashSpin *= Math.exp(-1.2 * dt);
      // Glissade sur la pente jusqu'a l'arret.
      const n = T.normalAt(s.pos.x, s.pos.z, nrm);
      const sinS = Math.hypot(n.x, n.z);
      if (sinS > 1e-4) {
        const gx = (n.x * n.y) / sinS;
        const gz = (n.z * n.y) / sinS;
        s.vel.x += gx * 6 * dt;
        s.vel.z += gz * 6 * dt;
      }
      const hs = Math.hypot(s.vel.x, s.vel.z);
      if (hs > 1e-4) {
        const k = Math.max(0, hs - 3.5 * dt) / hs;
        s.vel.x *= k;
        s.vel.z *= k;
      }
      s.yaw = wrapAngle(s.yaw + s.crashSpin * dt);
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y = T.heightAt(s.pos.x, s.pos.z);
      s.speed = Math.hypot(s.vel.x, s.vel.z);
      s.lean = damp(s.lean, 1.3, 5, dt);
      s.pitch = damp(s.pitch, 0, 5, dt);
      s.agl = 0;
      if ((input.recover && s.crashTimer >= ALP.recoverDelay) || s.crashTimer >= ALP.autoRecover) this.recover(s);
      return;
    }

    const n = T.normalAt(s.pos.x, s.pos.z, nrm);
    const sinSlope = Math.hypot(n.x, n.z);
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
    const ox = s.pos.x;
    const oz = s.pos.z;
    // Pente montante dans le sens du regard (0 = plat, 1 = mur).
    const uphillDot = -(s.slopeDir.x * hx + s.slopeDir.z * hz);
    const steep = s.slopeAngle > 0.65;
    const zone = this.inClimbZone(s.pos.x, s.pos.z);
    // Mode escalade automatique dans une voie, ou sur une paroi raide de l'itineraire.
    const shouldClimb = zone && (steep || s.climbing || (s.slopeAngle > 0.45 && input.forward));
    s.climbing = shouldClimb && s.mode === 'ground';

    let moving = false;
    if (s.climbing) {
      // Escalade : prise par prise. On avance dans la direction du regard, moins vite
      // sur la glace, en consommant l'endurance.
      const ice = s.snow === 'ice' || steep ? 1 : 0;
      const rate = ALP.climbTurnRate;
      s.yaw = wrapAngle(s.yaw - steerIn * rate * dt);
      s.edge = damp(s.edge, steerIn * 0.6, 6, dt);
      if (input.forward) {
        const slow = s.stamina < 20 ? 0.6 : 1;
        const v = ALP.climbSpeed * this.techMul * slow * (s.snow === 'powder' ? 0.85 : 1);
        // Avance le long de la pente (projection horizontale).
        s.pos.x = clamp(s.pos.x + hx * v * dt, -LIMIT, LIMIT);
        s.pos.z = clamp(s.pos.z + hz * v * dt, -LIMIT, LIMIT);
        s.hold += dt * 0.5;
        moving = true;
        s.stamina = Math.max(0, s.stamina - ALP.climbDrain * (ice ? ALP.iceDrainMul : 1) / this.staminaMul * dt);
      } else {
        // Repos sur les prises : l'endurance remonte lentement.
        s.stamina = Math.min(ALP.staminaMax, s.stamina + ALP.restRegen * 0.45 * dt);
      }
      // Risque de prise manquee : monte quand l'endurance est basse.
      const risk = s.stamina < 35 ? ((35 - s.stamina) / 35) * 0.34 * (s.snow === 'ice' ? 1.3 : 1) / this.techMul : 0;
      if (moving) s.slipT += risk * dt;
      if (s.slipT >= ALP.slipMax) {
        s.slipT = 0;
        const fallX = s.pos.x;
        const fallZ = s.pos.z;
        this.fall(s, s.stamina <= 1 ? 'Chute — endurance épuisée' : 'Chute — prise manquée');
        s.pos.x = fallX;
        s.pos.z = fallZ;
        s.pos.y = T.heightAt(s.pos.x, s.pos.z);
        s.speed = Math.hypot(s.vel.x, s.vel.z);
        return;
      }
      if (s.stamina <= 0 && moving) {
        // La chute part du point ou l'on etait avant le pas (pas dans le vide).
        s.pos.x = ox;
        s.pos.z = oz;
        this.fall(s, 'Chute — endurance épuisée');
        s.pos.y = T.heightAt(s.pos.x, s.pos.z);
        s.speed = Math.hypot(s.vel.x, s.vel.z);
        return;
      }
      s.speed = moving ? ALP.climbSpeed * this.techMul : 0;
      s.lean = damp(s.lean, -steerIn * 0.3, 6, dt);
      s.pitch = damp(s.pitch, 0.32, 6, dt);
    } else {
      // Marche avec piolets.
      s.slipT = 0;
      s.yaw = wrapAngle(s.yaw - steerIn * ALP.turnRate * dt);
      s.edge = damp(s.edge, 0, 6, dt);
      const slopeSlow = s.slopeAngle > 0.55 ? 0.35 : 1;
      if (input.forward) {
        const v = ALP.walkSpeed * slopeSlow;
        s.pos.x = clamp(s.pos.x + hx * v * dt, -LIMIT, LIMIT);
        s.pos.z = clamp(s.pos.z + hz * v * dt, -LIMIT, LIMIT);
        moving = true;
        const up = clamp(uphillDot, 0, 1);
        s.stamina = Math.max(0, s.stamina - ALP.walkDrain * (0.3 + up) / this.staminaMul * dt);
      } else if (input.back) {
        s.pos.x = clamp(s.pos.x - hx * ALP.walkSpeed * 0.5 * dt, -LIMIT, LIMIT);
        s.pos.z = clamp(s.pos.z - hz * ALP.walkSpeed * 0.5 * dt, -LIMIT, LIMIT);
        moving = true;
      } else {
        s.stamina = Math.min(ALP.staminaMax, s.stamina + ALP.restRegen * dt);
      }
      s.pitch = damp(s.pitch, 0, 6, dt);
      s.lean = damp(s.lean, 0, 6, dt);
      s.speed = moving ? ALP.walkSpeed * slopeSlow : 0;
      // Terrain trop raide a pied hors voie : on glisse et on chute.
      if (s.slopeAngle > 1.0 && moving && this.grace <= 0) {
        // Chute sur place : on revient au point de depart du pas, puis on glisse un peu.
        s.pos.x = ox;
        s.pos.z = oz;
        this.fall(s, 'Chute — pente trop raide, empruntez une voie');
        s.pos.y = T.heightAt(s.pos.x, s.pos.z);
        s.speed = Math.hypot(s.vel.x, s.vel.z);
        return;
      }
    }

    s.pos.y = T.heightAt(s.pos.x, s.pos.z);
    s.grounded = true;
    s.vel.x = (s.pos.x - ox) / Math.max(dt, 1e-4);
    s.vel.y = 0;
    s.vel.z = (s.pos.z - oz) / Math.max(dt, 1e-4);
    s.distance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
    if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
    s.agl = 0;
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
      climb: s.climbing ? ALP.climbSpeed : 0,
      agl: 0,
    };
  }
}
