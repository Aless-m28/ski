import * as THREE from 'three';
import type { SkiState } from '../physics/SkiPhysics';
import type { TerrainLike } from '../physics/Terrain';
import type { CameraMode } from '../core/Settings';
import { clamp, damp, wrapAngle } from '../world/Random';

const tmpPos = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

/**
 * Camera du skieur : 1re personne, 3e personne, rapprochee, dynamique et cinematique.
 * La souris orbite autour du skieur (ou tourne la tete en 1re personne), la molette zoome.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'third';
  zoom = 1;
  sensitivity = 1;

  private yawOffset = 0;
  private pitchOffset = 0.24;
  private fpYawOffset = 0;
  private fpPitch = 0.04;
  private orbit = 0.7;
  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothTarget = new THREE.Vector3();
  private curFov = 62;
  private init = false;
  private shake = 0;

  constructor(
    aspect: number,
    private readonly terrain: TerrainLike,
  ) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.15, 45000);
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.yawOffset = 0;
    this.pitchOffset = mode === 'close' ? 0.2 : 0.24;
    this.fpYawOffset = 0;
    this.fpPitch = 0.02;
    this.init = false;
  }

  /** Reinitialise l'orientation de la camera (retour au depart). */
  reset(): void {
    this.setMode(this.mode);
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

  update(s: SkiState, dt: number, time: number): void {
    const cam = this.camera;
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    this.shake = s.mode === 'crashed' ? Math.max(0, 0.3 - s.crashTimer * 0.5) : 0;
    let fovTarget: number;

    if (this.mode === 'fp') {
      tmpPos.set(s.pos.x + fx * 0.16, s.pos.y + 1.63, s.pos.z + fz * 0.16);
      const yawLook = s.yaw + this.fpYawOffset;
      const cp = Math.cos(this.fpPitch);
      tmpDir.set(Math.sin(yawLook) * cp, Math.sin(this.fpPitch), Math.cos(yawLook) * cp);
      cam.position.copy(tmpPos);
      if (this.shake > 0) cam.position.y += Math.sin(time * 70) * this.shake * 0.1;
      cam.lookAt(tmpPos.x + tmpDir.x, tmpPos.y + tmpDir.y, tmpPos.z + tmpDir.z);
      fovTarget = 72 + clamp(s.speed * 0.45, 0, 16);
      this.init = false;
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
      } else if (this.mode === 'dynamic') {
        dist = 7.2 + sf * 5.5;
        pitch = clamp(this.pitchOffset + 0.04 + sf * 0.1, -0.05, 1.05);
        ang = s.yaw + Math.PI + this.yawOffset;
        fovTarget = 62 + sf * 20;
      } else if (this.mode === 'cinematic') {
        this.orbit += dt * 0.22;
        dist = 15 - sf * 3;
        pitch = 0.27 + Math.sin(time * 0.13) * 0.07;
        ang = s.yaw + Math.PI + this.orbit;
        fovTarget = 48 + sf * 6;
      } else {
        dist = 8.5;
        pitch = clamp(this.pitchOffset, -0.12, 1.05);
        ang = s.yaw + Math.PI + this.yawOffset;
        fovTarget = 60 + sf * 10;
      }
      dist *= this.zoom;
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const tx = s.pos.x;
      const ty = s.pos.y + 1.35;
      const tz = s.pos.z;
      const px = tx + Math.sin(ang) * cp * dist;
      let py = ty + sp * dist;
      const pz = tz + Math.cos(ang) * cp * dist;
      const minY = this.terrain.heightAt(px, pz) + 0.7;
      if (py < minY) py = minY;
      const lookX = tx + fx * 1.2;
      const lookY = ty + (this.mode === 'cinematic' ? 0.2 : 0.1);
      const lookZ = tz + fz * 1.2;

      if (!this.init) {
        this.smoothPos.set(px, py, pz);
        this.smoothTarget.set(lookX, lookY, lookZ);
        this.init = true;
      }
      this.smoothPos.x = damp(this.smoothPos.x, px, 9, dt);
      this.smoothPos.y = damp(this.smoothPos.y, py, 6.5, dt);
      this.smoothPos.z = damp(this.smoothPos.z, pz, 9, dt);
      this.smoothTarget.x = damp(this.smoothTarget.x, lookX, 14, dt);
      this.smoothTarget.y = damp(this.smoothTarget.y, lookY, 14, dt);
      this.smoothTarget.z = damp(this.smoothTarget.z, lookZ, 14, dt);

      cam.position.copy(this.smoothPos);
      if (this.shake > 0) cam.position.y += Math.sin(time * 70) * this.shake * 0.14;
      cam.lookAt(this.smoothTarget);
      const gy = this.terrain.heightAt(cam.position.x, cam.position.z) + 0.4;
      if (cam.position.y < gy) cam.position.y = gy;
    }

    this.curFov = damp(this.curFov, fovTarget, 4, dt);
    if (Math.abs(cam.fov - this.curFov) > 0.01) {
      cam.fov = this.curFov;
      cam.updateProjectionMatrix();
    }
  }
}
