import type { TerrainLike, Vec3 } from './Terrain';
import { SNOW, type SnowType } from './Snow';
import { clamp, damp, wrapAngle } from '../world/Random';

/**
 * Physique du ski : gravite, pente reelle du terrain, resistance de l'air,
 * frottement selon la neige, virages par transfert d'appui (carres), carving,
 * derapage, chasse-neige, sauts, receptions, chutes et collisions.
 *
 * Toutes les vitesses sont en m/s, les angles en radians. Convention :
 *   avant = (sin(yaw), 0, cos(yaw)) ; steer = +1 correspond a un virage a droite
 *   (le yaw diminue) ; la normale du terrain pointe vers le haut.
 */

export interface SkiInput {
  /** -1 (gauche) .. +1 (droite). */
  steer: number;
  /** Poussee avec les batons (utile a basse vitesse). */
  push: boolean;
  /** Derapage controle : les carres accrochent moins. */
  drift: boolean;
  /** Position aerodynamique (moins de trainee). */
  tuck: boolean;
  /** Freinage chasse-neige. */
  brake: boolean;
  /** Saut (front montant). */
  jump: boolean;
  /** Se relever apres une chute. */
  recover: boolean;
}

export const NO_INPUT: SkiInput = {
  steer: 0,
  push: false,
  drift: false,
  tuck: false,
  brake: false,
  jump: false,
  recover: false,
};

export type SkiMode = 'ski' | 'air' | 'crashed';

export interface CollisionHit {
  kind: 'tree' | 'rock' | 'building';
  x: number;
  z: number;
  r: number;
  label?: string;
}

/** Teste si le skieur (disque de rayon `radius` centre en x,z,y) touche un obstacle. */
export type CollisionProbe = (x: number, z: number, y: number, radius: number) => CollisionHit | null;

export interface SkiState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  edge: number;
  slopeAngle: number;
  /** Direction unitaire de la pente (tangente au terrain, vers le bas). */
  slopeDir: Vec3;
  grounded: boolean;
  airTime: number;
  airPeak: number;
  airStartY: number;
  mode: SkiMode;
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
}

export const PHYS = {
  g: 9.81,
  /** Pas de temps fixe de la simulation (s). */
  fixedDt: 1 / 120,
  /** 0.5 * rho * Cd * A / masse : skieur debout, position groupee, chasse-neige. */
  dragBase: 0.0046,
  dragTuck: 0.0029,
  dragBrake: 0.011,
  /** Impulsion de saut le long de la normale (m/s). */
  jumpSpeed: 5.3,
  jumpCooldown: 0.45,
  /** Vitesse de rotation (rad/s) a basse vitesse et en virage optimal. */
  turnSlow: 0.5,
  turnFast: 1.95,
  turnHighMin: 1.15,
  airTurn: 0.35,
  edgeRate: 7,
  /** Accroche laterale quand les skis sont a plat (fraction de l'accroche max). */
  flatGrip: 0.3,
  driftGrip: 0.35,
  brakeGrip: 0.55,
  brakeDecel: 4.4,
  skidScrub: 0.38,
  /** Vitesse d'impact (m/s) au-dela de laquelle la reception est une chute. */
  crashImpactSpeed: 11.5,
  recoverDelay: 0.25,
  autoRecover: 2.5,
} as const;

const LIMIT = 24000 - 150;

export function createSkiState(): SkiState {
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
    mode: 'ski',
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
  };
}

const nrm: Vec3 = { x: 0, y: 0, z: 1 };
const nxt: Vec3 = { x: 0, y: 0, z: 1 };

export class SkiPhysics {
  /** Sonde de collision optionnelle (obstacles). */
  probe: CollisionProbe | null;
  /** Court delai apres un releve pendant lequel aucune chute ne peut etre declenchee. */
  private grace = 0;
  /** Statistiques de l'equipement : [vitesse, carving, stabilite] 0..1. 0.5 = neutre. */
  stats: [number, number, number] = [0.5, 0.5, 0.5];

  constructor(
    public terrain: TerrainLike,
    probe: CollisionProbe | null = null,
  ) {
    this.probe = probe;
  }

  /** Place le skieur a l'arret au point (x, z), oriente vers `yaw`. */
  place(s: SkiState, x: number, z: number, yaw: number): void {
    s.pos.x = clamp(x, -LIMIT, LIMIT);
    s.pos.z = clamp(z, -LIMIT, LIMIT);
    s.pos.y = this.terrain.heightAt(s.pos.x, s.pos.z);
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.yaw = wrapAngle(yaw);
    s.edge = 0;
    s.grounded = true;
    s.mode = 'ski';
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
    s.speed = 0;
    s.lean = 0;
    s.pitch = 0;
    s.lastImpact = 0;
  }

  /**
   * Ecarte le skieur de l'obstacle qui l'a fait chuter : cherche un point libre
   * vers le bas de la pente (puis en eventail autour) jusqu'a 12 m.
   */
  private nudgeDownhill(s: SkiState, probe: CollisionProbe | null): void {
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

  /** Releve le skieur apres une chute, oriente vers la pente. */
  recover(s: SkiState, probe: CollisionProbe | null = null): void {
    this.nudgeDownhill(s, probe ?? this.probe);
    this.grace = 0.7;
    this.terrain.normalAt(s.pos.x, s.pos.z, nrm);
    const sinSlope = Math.hypot(nrm.x, nrm.z);
    if (sinSlope > 0.03) s.yaw = Math.atan2(nrm.x, nrm.z);
    s.vel.x = 0;
    s.vel.y = 0;
    s.vel.z = 0;
    s.pos.y = this.terrain.heightAt(s.pos.x, s.pos.z);
    s.mode = 'ski';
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
  }

  private crash(s: SkiState, reason: string, spin: number): void {
    s.mode = 'crashed';
    s.grounded = true;
    s.crashTimer = 0;
    s.crashReason = reason;
    s.crashSpin = spin;
    s.crashes++;
    s.vel.x *= -0.28;
    s.vel.z *= -0.28;
    s.vel.y = 0;
    s.airTime = 0;
    s.slip = 0;
    s.slipAngle = 0;
    s.carve = 0;
  }

  /**
   * Avance la simulation d'un pas de temps fixe.
   * `snowType` est la qualite de neige sous le skieur.
   */
  step(s: SkiState, input: SkiInput, dt: number, snowType: SnowType): void {
    const T = this.terrain;
    const props = SNOW[snowType];
    const g = PHYS.g;
    const steerIn = clamp(input.steer, -1, 1);
    const jumpPressed = input.jump && !s.jumpLatch;
    s.jumpLatch = input.jump;
    s.jumpCooldown = Math.max(0, s.jumpCooldown - dt);
    s.snow = snowType;
    if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);

    // ---------------------------------------------------------------- chute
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
      s.lean = damp(s.lean, 1.35, 5, dt);
      s.pitch = damp(s.pitch, 0, 5, dt);
      if ((input.recover && s.crashTimer >= PHYS.recoverDelay) || s.crashTimer >= PHYS.autoRecover) {
        this.recover(s, this.probe);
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

    // ------------------------------------------------------------- en l'air
    if (s.mode === 'air') {
      s.airTime += dt;
      s.yaw = wrapAngle(s.yaw - steerIn * PHYS.airTurn * dt);
      s.vel.y -= g * dt;
      const k = input.tuck ? PHYS.dragTuck : PHYS.dragBase;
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
      s.lean = damp(s.lean, steerIn * 0.25, 4, dt);
      const hsp = Math.hypot(s.vel.x, s.vel.z);
      s.pitch = damp(s.pitch, Math.atan2(s.vel.y, Math.max(2, hsp)) * 0.55, 6, dt);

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
        // Reception : seule une vitesse d'impact excessive, ou un atterrissage
        // franchement de travers (skis perpendiculaires a la trajectoire), fait chuter.
        const heavy =
          impact > PHYS.crashImpactSpeed * (0.9 + 0.2 * this.stats[2]) ||
          (yawErr > 1.2 && impact > 8.0) ||
          (yawErr > 1.45 && impact > 5.0);
        s.pos.y = gh;
        if (heavy && this.grace <= 0) {
          this.crash(s, 'Réception ratée', steerIn >= 0 ? 2.4 : -2.4);
          s.pos.y = gh;
          s.speed = Math.hypot(s.vel.x, s.vel.z);
          return;
        }
        // Reception propre : on retire la composante normale et on absorbe le choc.
        if (vn < 0) {
          s.vel.x -= ln.x * vn;
          s.vel.y -= ln.y * vn;
          s.vel.z -= ln.z * vn;
        }
        const absorb = 1 - clamp(impact * 0.018, 0, 0.22);
        s.vel.x *= absorb;
        s.vel.y *= absorb;
        s.vel.z *= absorb;
        s.mode = 'ski';
        s.grounded = true;
        s.airTime = 0;
        s.airPeak = 0;
        s.landings++;
        s.jumpCooldown = Math.max(s.jumpCooldown, 0.12);
        s.pitch = 0;
      }
    } else {
      // ------------------------------------------------------------- au sol
      let speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);

      // Direction et rotation : transfert d'appui sur les carres.
      const speedF = clamp(speed / 10, 0, 1);
      const highCut = 1 - 0.42 * clamp((speed - 14) / 28, 0, 1);
      let turn = PHYS.turnSlow + (PHYS.turnFast - PHYS.turnSlow) * speedF * highCut;
      if (highCut < 1 && speed > 14) turn = Math.max(PHYS.turnHighMin, turn);
      if (input.brake) turn *= 0.62;
      if (input.drift) turn *= 1.18;
      if (input.tuck) turn *= 0.85;
      s.yaw = wrapAngle(s.yaw - steerIn * turn * dt);

      // Angle de carre : le pilote incline les skis d'autant plus qu'il va vite.
      const edgeTarget = input.brake ? 0 : steerIn * (0.35 + 0.65 * clamp(speed / 11, 0, 1));
      s.edge = damp(s.edge, edgeTarget, PHYS.edgeRate, dt);

      // Base locale tangente au terrain.
      const fn = hx * n.x + hz * n.z;
      let fx = hx - n.x * fn;
      let fy = -n.y * fn;
      let fz = hz - n.z * fn;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      // laterale = n x forward (pointe vers la gauche du skieur)
      const lx = n.y * fz - n.z * fy;
      const ly = n.z * fx - n.x * fz;
      const lz = n.x * fy - n.y * fx;

      // Composantes tangentes de la vitesse.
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

      // 2. Poussee avec les batons (uniquement a basse vitesse).
      if (input.push && speed < 5) {
        vf += 1.8 * (1 - speed / 5) * dt;
      }

      // 3. Resistance de l'air : a = -k * |v| * v. (stat vitesse : moins de trainee)
      const kDragStat = 1.15 - 0.3 * this.stats[0];
      const kDrag = (input.brake ? PHYS.dragBrake : input.tuck ? PHYS.dragTuck : PHYS.dragBase) * kDragStat;
      const dragK = 1 - kDrag * speed * dt;
      vf *= dragK;
      vl *= dragK;

      // 4. Accroche laterale des carres (carving) limitee par la neige.
      let gripMul = PHYS.flatGrip + (1 - PHYS.flatGrip) * Math.abs(s.edge);
      if (input.drift) gripMul *= PHYS.driftGrip;
      if (input.brake) gripMul *= PHYS.brakeGrip;
      const gripAccel = props.edgeGrip * g * ny * gripMul * (0.85 + 0.3 * this.stats[1]);
      vl -= clamp(vl, -gripAccel * dt, gripAccel * dt);

      // 5. Frottement de la neige sur les skis.
      const frictionMul = (input.tuck ? 0.92 : 1) * (input.brake ? 1.3 : input.drift ? 1.1 : 1);
      const fricDecel = props.friction * frictionMul * g * ny * dt;

      // 6. Derapage : la vitesse laterale gratte la neige et freine.
      const scrub = Math.min(Math.abs(vf), Math.abs(vl) * PHYS.skidScrub * props.skidBrake * dt);

      // 7. Chasse-neige.
      const brakeDecel = input.brake
        ? Math.min(Math.abs(vf), PHYS.brakeDecel * props.brakeEfficiency * clamp(speed / 3, 0, 1) * dt)
        : 0;

      const slow = fricDecel + scrub + brakeDecel;
      if (Math.abs(vf) <= slow) vf = 0;
      else vf -= Math.sign(vf) * slow;

      // 8. Arret net sur le plat : le skieur ne glisse jamais sans pente.
      const stopAngle = Math.atan(props.friction * frictionMul * 0.95);
      // En poussant avec les batons (avance) on peut repartir de l'arret sur le plat.
      if (!input.push && s.slopeAngle < stopAngle && Math.hypot(vf, vl) < 1.4) {
        vf = 0;
        vl = 0;
      }

      // Vitesse reconstruite.
      s.vel.x = fx * vf + lx * vl;
      s.vel.y = fy * vf + ly * vl;
      s.vel.z = fz * vf + lz * vl;

      s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      s.slip = vl;
      s.slipAngle = Math.atan2(Math.abs(vl), Math.abs(vf) + 0.01);
      s.carve = clamp(1 - Math.abs(vl) / (1.8 + 0.1 * Math.abs(vf)), 0, 1);
      s.lean = damp(s.lean, -s.edge * 0.52 * clamp(s.speed / 6, 0, 1), 8, dt);
      s.pitch = damp(s.pitch, 0, 8, dt);

      // Deplacement horizontal puis rattrapage du terrain.
      const ox = s.pos.x;
      const oz = s.pos.z;
      s.pos.x = clamp(s.pos.x + s.vel.x * dt, -LIMIT, LIMIT);
      s.pos.z = clamp(s.pos.z + s.vel.z * dt, -LIMIT, LIMIT);
      s.pos.y += s.vel.y * dt;
      const gh = T.heightAt(s.pos.x, s.pos.z);

      if (s.pos.y > gh + 0.35) {
        // Le sol se derobe (bosse, crete) : on decolle.
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airStartY = s.pos.y;
        s.airPeak = s.pos.y - gh;
      } else {
        s.pos.y = gh;
        s.grounded = true;
        s.distance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
        if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
      }

      // Saut.
      if (jumpPressed && s.mode === 'ski' && s.jumpCooldown <= 0) {
        s.vel.x += n.x * PHYS.jumpSpeed;
        s.vel.y += n.y * PHYS.jumpSpeed;
        s.vel.z += n.z * PHYS.jumpSpeed;
        s.pos.y += 0.04;
        s.mode = 'air';
        s.grounded = false;
        s.airTime = 0;
        s.airStartY = s.pos.y;
        s.airPeak = 0;
        s.jumps++;
        s.jumpCooldown = PHYS.jumpCooldown;
        s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      }
    }

    // ------------------------------------------------------------ obstacles
    if (this.probe && this.grace <= 0) {
      const hit = this.probe(s.pos.x, s.pos.z, s.pos.y + 0.7, 0.4);
      if (hit) {
        const spin = s.slip > 0 ? 2.6 : -2.6;
        const label = hit.label ?? (hit.kind === 'tree' ? 'Arbre' : hit.kind === 'rock' ? 'Rocher' : 'Bâtiment');
        this.crash(s, label, spin);
      }
    }

    s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    if (s.speed > s.maxSpeed) s.maxSpeed = s.speed;
  }
}
