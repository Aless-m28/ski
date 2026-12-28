import * as THREE from 'three';
import type { RigState } from '../disciplines/types';
import type { TerrainLike } from '../physics/Terrain';
import type { CameraMode } from '../core/Settings';
import { clamp, damp, wrapAngle } from '../world/Random';

const tmpPos = new THREE.Vector3();
const look = new THREE.Vector3();

/**
 * Camera du joueur : 3e personne, 1re personne, rapprochee, dynamique,
 * cinematique et drone (large). La touche V cycle entre les vues.
 * La souris orbite autour du joueur (ou tourne la tete en 1re personne),
 * la molette zoome. Le passage d'une vue a l'autre est lisse (glissement +
 * fondu du champ de vision), sans tremblement.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'third';
  zoom = 1;
  sensitivity = 1;
  /** Decalage lateral (m) de la camera en vues 3e personne (ex. pendant une remontee). */
  lateral = 0;
  /**
   * Test d'obstacle (batiments, pylones, arbres, rochers) : vrai si le point
   * (x, y, z) est occupe. La camera se rapproche du joueur avant de le percuter.
   */
  blocker: ((x: number, y: number, z: number) => boolean) | null = null;
  /** Plancher (m) : la camera ne colle jamais au dos du joueur. */
  minDist = 1.5;
  /** Fraction libre courante de la distance visee (1 = degage, plus petit = rapproche). */
  private free = 1;

  private yawOffset = 0;
  private pitchOffset = 0.24;
  private fpYawOffset = 0;
  private fpPitch = 0.04;
  private orbit = 0.7;
  private droneOrbit = 0.9;
  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothTarget = new THREE.Vector3();
  private curFov = 62;
  private curDist = 8.5;
  private curPitch = 0.24;
  private init = false;
  private shake = 0;
  /** Temps ecoule depuis le dernier changement de vue (pour l'animation de transition). */
  private sinceSwitch = 10;

  constructor(
    aspect: number,
    private readonly terrain: TerrainLike,
  ) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.12, 45000);
  }

  setMode(mode: CameraMode): void {
    if (mode !== this.mode) this.sinceSwitch = 0;
    this.mode = mode;
    this.yawOffset = 0;
    this.pitchOffset = mode === 'close' ? 0.2 : mode === 'drone' ? 0.36 : 0.24;
    this.fpYawOffset = 0;
    this.fpPitch = 0.02;
  }

  /** Reinitialise l'orientation de la camera (retour au depart, teleportation). */
  reset(): void {
    this.yawOffset = 0;
    this.pitchOffset = this.mode === 'close' ? 0.2 : this.mode === 'drone' ? 0.36 : 0.24;
    this.fpYawOffset = 0;
    this.fpPitch = 0.02;
    this.lateral = 0;
    this.init = false;
  }

  addMouse(dx: number, dy: number): void {
    const k = 0.0022 * this.sensitivity;
    if (this.mode === 'fp') {
      this.fpYawOffset = wrapAngle(this.fpYawOffset - dx * k);
      this.fpPitch = clamp(this.fpPitch - dy * k, -1.1, 1.15);
    } else {
      this.yawOffset = wrapAngle(this.yawOffset - dx * k);
      this.pitchOffset = clamp(this.pitchOffset + dy * k, -0.12, 1.05);
    }
  }

  addZoom(wheel: number): void {
    if (this.mode === 'fp' || this.mode === 'cinematic') return;
    this.zoom = clamp(this.zoom + wheel * 0.12, 0.55, 1.9);
  }

  /** Vrai pendant les premieres fractions de seconde apres un changement de vue. */
  get switching(): boolean {
    return this.sinceSwitch < 0.6;
  }

  /** Pourcentage de la distance de camera degagee (diagnostic / tests). */
  get clearance(): number {
    return this.free;
  }

  /**
   * Fraction libre entre le point vise et la position desiree : balaye le
   * segment sur plusieurs points et renvoie la fraction avant le premier
   * obstacle (marge de 0,35 m), sans descendre sous le plancher.
   */
  private freeFraction(origin: THREE.Vector3, to: THREE.Vector3): number {
    const blocker = this.blocker;
    if (!blocker) return 1;
    const dx = to.x - origin.x;
    const dy = to.y - origin.y;
    const dz = to.z - origin.z;
    const full = Math.hypot(dx, dy, dz);
    if (full < 0.01) return 1;
    const n = 24;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const d = full * t;
      if (blocker(origin.x + dx * t, origin.y + dy * t, origin.z + dz * t)) {
        const safe = Math.max(this.minDist, d - full / n - 0.35);
        return Math.min(1, safe / full);
      }
    }
    return 1;
  }

  update(s: RigState, dt: number, time: number): void {
    const cam = this.camera;
    this.sinceSwitch += dt;
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    this.shake = s.mode === 'crashed' ? Math.max(0, 0.3 - s.crashTimer * 0.5) : 0;
    let fovTarget: number;
    let posRate = 9;
    let tgtRate = 14;
    let desired: THREE.Vector3;
    let target: THREE.Vector3;

    if (this.mode === 'fp') {
      desired = new THREE.Vector3(s.pos.x + fx * 0.16, s.pos.y + 1.63, s.pos.z + fz * 0.16);
      const yawLook = s.yaw + this.fpYawOffset;
      const cp = Math.cos(this.fpPitch);
      target = new THREE.Vector3(desired.x + Math.sin(yawLook) * cp * 10, desired.y + Math.sin(this.fpPitch) * 10, desired.z + Math.cos(yawLook) * cp * 10);
      posRate = 16;
      tgtRate = 16;
      fovTarget = 72 + clamp(s.speed * 0.45, 0, 16);
    } else {
      const sf = clamp(s.speed / 40, 0, 1);
      let dist: number;
      let pitch: number;
      let ang: number;
      if (this.mode === 'close') {
        dist = 4.2;
        pitch = clamp(this.pitchOffset, -0.1, 0.9);
        ang = s.yaw + Math.PI + this.yawOffset;
        fovTarget = 58 + sf * 8;
        posRate = 11;
      } else if (this.mode === 'dynamic') {
        dist = 7.2 + sf * 5.5;
        pitch = clamp(this.pitchOffset + 0.04 + sf * 0.1, -0.05, 1.05);
        ang = s.yaw + Math.PI + this.yawOffset;
        fovTarget = 62 + sf * 20;
        posRate = 8;
      } else if (this.mode === 'cinematic') {
        this.orbit += dt * 0.22;
        dist = 15 - sf * 3;
        pitch = 0.27 + Math.sin(time * 0.13) * 0.07;
        ang = s.yaw + Math.PI + this.orbit;
        fovTarget = 48 + sf * 6;
        posRate = 4;
      } else if (this.mode === 'drone') {
        // Vue large aerienne : la camera prend du recul et de la hauteur, tourne lentement.
        this.droneOrbit += dt * 0.07;
        dist = 34 - sf * 4;
        pitch = clamp(this.pitchOffset + 0.12, 0.12, 1.1);
        ang = s.yaw + Math.PI + this.droneOrbit * 0.6 + this.yawOffset;
        fovTarget = 52 + sf * 4;
        posRate = 2.6;
        tgtRate = 6;
      } else {
        dist = 8.5;
        pitch = clamp(this.pitchOffset, -0.12, 1.05);
        ang = s.yaw + Math.PI + this.yawOffset;
        fovTarget = 60 + sf * 10;
        posRate = 9;
      }
      dist *= this.zoom;
      // Lissage des parametres de vue : le passage d'une vue a l'autre glisse.
      this.curDist = damp(this.curDist, dist, posRate * 0.9, dt);
      this.curPitch = damp(this.curPitch, pitch, 7, dt);
      const cp = Math.cos(this.curPitch);
      const sp = Math.sin(this.curPitch);
      const tx = s.pos.x;
      const ty = s.pos.y + 1.35;
      const tz = s.pos.z;
      const px = tx + Math.sin(ang) * cp * this.curDist;
      let py = ty + sp * this.curDist;
      const pz = tz + Math.cos(ang) * cp * this.curDist;
      const minY = this.terrain.heightAt(px, pz) + 0.7;
      if (py < minY) py = minY;
      desired = new THREE.Vector3(px, py, pz);
      if (this.lateral !== 0) {
        // Decale la camera sur le cote (droite du cap) pour ne pas traverser le cable.
        desired.x += Math.cos(s.yaw) * this.lateral;
        desired.z -= Math.sin(s.yaw) * this.lateral;
      }
      // Anticipation : la camera regarde legerement devant le joueur, plus loin en drone.
      const ahead = this.mode === 'drone' ? 4 : 1.2;
      target = new THREE.Vector3(tx + fx * ahead, ty + (this.mode === 'cinematic' || this.mode === 'drone' ? 0.2 : 0.1), tz + fz * ahead);
    }

    if (!this.init) {
      this.smoothPos.copy(desired);
      this.smoothTarget.copy(target);
      this.curDist = this.mode === 'close' ? 4.2 : this.mode === 'drone' ? 34 : this.mode === 'cinematic' ? 15 : 8.5;
      this.init = true;
    } else {
      this.smoothPos.x = damp(this.smoothPos.x, desired.x, posRate, dt);
      this.smoothPos.y = damp(this.smoothPos.y, desired.y, posRate * (this.mode === 'fp' ? 1 : 0.72), dt);
      this.smoothPos.z = damp(this.smoothPos.z, desired.z, posRate, dt);
      this.smoothTarget.x = damp(this.smoothTarget.x, target.x, tgtRate, dt);
      this.smoothTarget.y = damp(this.smoothTarget.y, target.y, tgtRate, dt);
      this.smoothTarget.z = damp(this.smoothTarget.z, target.z, tgtRate, dt);
    }

    tmpPos.copy(this.smoothPos);
    look.copy(this.smoothTarget);
    if (this.mode !== 'fp' && this.blocker) {
      // Collision camera : rapprochement progressif le long du segment vise -> camera.
      const target = this.freeFraction(look, tmpPos);
      // Rapprochement rapide (pas de penetration), eloignement progressif (retour lisse).
      this.free = target < this.free ? damp(this.free, target, 30, dt) : damp(this.free, target, 3.2, dt);
      if (this.free > 0.999) this.free = 1;
      if (this.free < 0.02) this.free = 0;
      tmpPos.lerpVectors(look, tmpPos, this.free);
      // Plancher mesure depuis le joueur : la camera ne colle jamais a son dos.
      const hx = s.pos.x;
      const hy = s.pos.y + 1.35;
      const hz = s.pos.z;
      const ddx = tmpPos.x - hx;
      const ddy = tmpPos.y - hy;
      const ddz = tmpPos.z - hz;
      const dist = Math.hypot(ddx, ddy, ddz);
      if (dist > 0.001 && dist < this.minDist) {
        const k = this.minDist / dist;
        tmpPos.set(hx + ddx * k, hy + ddy * k, hz + ddz * k);
      }
    } else {
      this.free = 1;
    }
    if (this.shake > 0) tmpPos.y += Math.sin(time * 70) * this.shake * 0.1;
    cam.position.copy(tmpPos);
    const gy = this.terrain.heightAt(cam.position.x, cam.position.z) + (this.mode === 'fp' ? 0.35 : 0.4);
    if (cam.position.y < gy) cam.position.y = gy;
    cam.lookAt(look);

    this.curFov = damp(this.curFov, fovTarget, 6, dt);
    if (Math.abs(cam.fov - this.curFov) > 0.01) {
      cam.fov = this.curFov;
      cam.updateProjectionMatrix();
    }
  }
}
