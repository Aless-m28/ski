import * as THREE from 'three';

export interface LightSite {
  x: number;
  y: number;
  z: number;
}

const MAX_LIGHTS = 3;

/**
 * Lumieres ponctuelles nocturnes des refuges et des gares : quelques lampes
 * chaudes (nombre fixe, aucun objet alloue par image) placees sur les sites
 * les plus proches du joueur. Leur intensite suit la nuit et scintille un peu.
 */
export class NightLights {
  private readonly lights: THREE.PointLight[] = [];
  private readonly sites: LightSite[] = [];

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = new THREE.PointLight(0xffb066, 0, 60, 1.7);
      l.visible = false;
      scene.add(l);
      this.lights.push(l);
    }
  }

  setSites(sites: LightSite[]): void {
    this.sites.length = 0;
    for (const s of sites) this.sites.push(s);
  }

  /** Appele chaque image : night dans 0..1, (cx, cz) position du joueur. */
  update(time: number, night: number, cx: number, cz: number): void {
    if (night <= 0.02 || this.sites.length === 0) {
      for (const l of this.lights) l.visible = false;
      return;
    }
    // Les 3 sites les plus proches (petit tableau, aucun tri complet).
    const bestD = [Infinity, Infinity, Infinity];
    const bestI = [-1, -1, -1];
    for (let i = 0; i < this.sites.length; i++) {
      const s = this.sites[i];
      const dx = s.x - cx;
      const dz = s.z - cz;
      const d = dx * dx + dz * dz;
      if (d >= bestD[2]) continue;
      if (d < bestD[0]) {
        bestD[2] = bestD[1];
        bestI[2] = bestI[1];
        bestD[1] = bestD[0];
        bestI[1] = bestI[0];
        bestD[0] = d;
        bestI[0] = i;
      } else if (d < bestD[1]) {
        bestD[2] = bestD[1];
        bestI[2] = bestI[1];
        bestD[1] = d;
        bestI[1] = i;
      } else {
        bestD[2] = d;
        bestI[2] = i;
      }
    }
    for (let k = 0; k < MAX_LIGHTS; k++) {
      const l = this.lights[k];
      const idx = bestI[k];
      if (idx < 0 || bestD[k] > 700 * 700) {
        l.visible = false;
        continue;
      }
      const s = this.sites[idx];
      l.position.set(s.x, s.y + 2.0, s.z);
      l.intensity = night * (42 + 3.5 * Math.sin(time * 5.3 + idx * 1.7));
      l.visible = true;
    }
  }
}
