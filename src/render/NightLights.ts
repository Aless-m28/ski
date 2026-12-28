import * as THREE from 'three';

export interface LightSite {
  x: number;
  y: number;
  z: number;
}

const MAX_LIGHTS = 3;
/** Taille du halo lumineux projete au sol autour d'une lampe (m). */
const HALO_SIZE = 15;

/** Degrade radial chaud pour le halo au sol des lampes. */
function createHaloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,236,196,1)');
  gr.addColorStop(0.3, 'rgba(255,196,120,0.62)');
  gr.addColorStop(0.65, 'rgba(255,150,70,0.2)');
  gr.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

/**
 * Lumieres ponctuelles nocturnes des refuges et des gares : quelques lampes
 * chaudes (nombre fixe, aucun objet alloue par image) placees sur les sites
 * les plus proches du joueur. Leur intensite suit la nuit et scintille un peu.
 * Chaque lampe projette aussi un halo lumineux au sol (tache chaude sur la neige).
 */
export class NightLights {
  private readonly lights: THREE.PointLight[] = [];
  private readonly halos: THREE.Mesh[] = [];
  private readonly haloMats: THREE.MeshBasicMaterial[] = [];
  private readonly sites: LightSite[] = [];

  constructor(scene: THREE.Scene) {
    const haloTex = createHaloTexture();
    const haloGeo = new THREE.PlaneGeometry(HALO_SIZE, HALO_SIZE);
    haloGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = new THREE.PointLight(0xffb066, 0, 60, 1.7);
      l.visible = false;
      scene.add(l);
      this.lights.push(l);
      const hm = new THREE.MeshBasicMaterial({
        map: haloTex,
        color: 0xffc98a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: true,
      });
      const halo = new THREE.Mesh(haloGeo, hm);
      halo.visible = false;
      halo.renderOrder = 2;
      halo.frustumCulled = true;
      scene.add(halo);
      this.halos.push(halo);
      this.haloMats.push(hm);
    }
  }

  setSites(sites: LightSite[]): void {
    this.sites.length = 0;
    for (const s of sites) this.sites.push(s);
  }

  /** Appele chaque image : night dans 0..1, (cx, cz) position du joueur. */
  update(time: number, night: number, cx: number, cz: number): void {
    if (night <= 0.02 || this.sites.length === 0) {
      for (let k = 0; k < MAX_LIGHTS; k++) {
        this.lights[k].visible = false;
        this.halos[k].visible = false;
      }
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
      const halo = this.halos[k];
      const idx = bestI[k];
      if (idx < 0 || bestD[k] > 700 * 700) {
        l.visible = false;
        halo.visible = false;
        continue;
      }
      const s = this.sites[idx];
      const flick = 0.5 + 0.5 * Math.sin(time * 5.3 + idx * 1.7);
      l.position.set(s.x, s.y + 2.0, s.z);
      l.intensity = night * (42 + 3.5 * Math.sin(time * 5.3 + idx * 1.7));
      l.visible = true;
      // Halo au sol : tache chaude sur la neige, qui s'eteint avec la distance.
      const dist = Math.sqrt(bestD[k]);
      const far = 1 - Math.min(1, Math.max(0, (dist - 380) / 300));
      halo.position.set(s.x, s.y + 0.45, s.z);
      halo.visible = true;
      this.haloMats[k].opacity = night * far * (0.62 + 0.12 * flick);
      const sc = 0.85 + 0.1 * flick;
      halo.scale.set(sc, 1, sc);
    }
  }
}
