import { Noise2D } from './Noise';
import { clamp, smoothstep } from './Random';
import { MASSIFS, WORLD, type Massif } from './WorldConfig';
import type { TerrainLike, Vec3 } from '../physics/Terrain';

export interface HeightSample {
  /** Altitude (m). */
  h: number;
  /** Vrai si le point est dans un lac gele. */
  lake: boolean;
  /** Index du massif dominant, -1 si fond de vallee. */
  massifIdx: number;
  /** Distance normalisee au centre du massif dominant (1 = hors massif). */
  massifD: number;
  /** Valeur de crete du massif dominant (0..1). */
  ridge: number;
  /** Poids glacier (0..1). */
  glacier: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
  massif: string;
  altitude: number;
}

export interface BuildingSite {
  name: string;
  x: number;
  y: number;
  z: number;
  /** Orientation (radians). */
  rot: number;
}

/**
 * Champ de hauteur analytique du monde alpin.
 *
 * Le relief = fond de vallee (fbm) + contribution de chaque massif (profil radial
 * modifie par un bruit "ridge" propre au massif) + detail fractal lie a l'altitude.
 * La meme fonction sert au rendu des tuiles et a la physique : le skieur roule
 * toujours sur le terrain visible.
 */
export class Heightfield implements TerrainLike {
  private readonly warpNoise: Noise2D;
  private readonly baseNoise: Noise2D;
  private readonly massifNoise: Noise2D;
  private readonly detailNoise: Noise2D;
  private readonly fineNoise: Noise2D;
  private readonly scratch: HeightSample = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
  private readonly nScratch: [HeightSample, HeightSample, HeightSample, HeightSample] = [
    { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 },
    { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 },
    { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 },
    { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 },
  ];

  constructor(public readonly seed: number = WORLD.seed) {
    this.warpNoise = new Noise2D(seed + 101);
    this.baseNoise = new Noise2D(seed + 202);
    this.massifNoise = new Noise2D(seed + 303);
    this.detailNoise = new Noise2D(seed + 404);
    this.fineNoise = new Noise2D(seed + 505);
  }

  /** Remplit `out` avec l'echantillon complet au point (x, z). */
  coreAt(x: number, z: number, out: HeightSample): HeightSample {
    const warp = this.warpNoise;
    const baseN = this.baseNoise;
    const wx =
      x + 420 * warp.noise(x * 0.00009 + 3.1, z * 0.00009 - 1.7) + 130 * warp.noise(x * 0.00031 - 5.2, z * 0.00031 + 8.4);
    const wz =
      z + 420 * warp.noise(x * 0.00009 + 9.6, z * 0.00009 + 4.2) + 130 * warp.noise(x * 0.00031 + 2.7, z * 0.00031 - 6.1);

    const base =
      610 + 275 * baseN.fbm(x * 0.00006 + 11.2, z * 0.00006 - 4.4, 3) + 85 * baseN.fbm(x * 0.00023 - 3.3, z * 0.00023 + 6.8, 2);
    const lake = base < WORLD.waterLevel;
    let h = lake ? WORLD.waterLevel - 1.6 + (base - WORLD.waterLevel) * 0.05 : base;

    let massifIdx = -1;
    let massifD = 1;
    let ridgeVal = 0;
    let glacier = 0;
    let best = 0;

    for (let i = 0; i < MASSIFS.length; i++) {
      const m = MASSIFS[i];
      const dx = wx - m.x;
      const dz = wz - m.z;
      let d: number;
      if (m.ridgeAngle !== undefined) {
        const c = Math.cos(m.ridgeAngle);
        const s = Math.sin(m.ridgeAngle);
        const u = (dx * c + dz * s) / (m.radius * 1.12);
        const v = (-dx * s + dz * c) / (m.radius * 0.6);
        d = Math.sqrt(u * u + v * v);
      } else {
        d = Math.sqrt(dx * dx + dz * dz) / m.radius;
      }
      if (d >= 1) continue;

      const t = 1 - d;
      let p: number;
      let ridge = 0.5;
      let gl = 0;
      switch (m.style) {
        case 'sharp':
          ridge = this.massifNoise.ridged(wx * 0.00062 + m.seed * 13.1, wz * 0.00062 - m.seed * 7.3, 3);
          p = Math.pow(t, 1.32) * (0.56 + 0.44 * ridge);
          break;
        case 'dome':
          p = Math.pow(t, 1.65) * (0.86 + 0.14 * this.massifNoise.fbm(wx * 0.0006 + m.seed, wz * 0.0006 - m.seed, 2));
          break;
        case 'glacier': {
          // Dome glaciaire : sommet en plateau (calotte) et flancs reguliers.
          const dome = t * t * (3 - 2 * t);
          p = Math.pow(dome, 1.55) * (0.92 + 0.08 * this.massifNoise.fbm(wx * 0.0007 + m.seed, wz * 0.0007, 2));
          ridge = 0.6;
          gl = smoothstep(0.62, 0.32, d);
          break;
        }
        case 'dark':
          ridge = this.massifNoise.ridged(wx * 0.00078 + m.seed * 5.7, wz * 0.00078 + m.seed * 3.3, 3);
          p = Math.pow(t, 1.12) * (0.52 + 0.48 * ridge);
          break;
        case 'red':
          ridge = this.massifNoise.ridged(wx * 0.00092 + m.seed * 9.1, wz * 0.00092 - m.seed * 4.9, 3);
          p = Math.pow(t, 1.22) * (0.46 + 0.54 * ridge);
          break;
        case 'ridge':
          ridge = this.massifNoise.ridged(wx * 0.00072 + m.seed * 7.7, wz * 0.00072 + m.seed * 2.1, 3);
          p = Math.pow(t, 1.15) * (0.5 + 0.5 * ridge);
          break;
      }
      const edgeMod = 0.93 + 0.07 * this.massifNoise.noise(wx * 0.0007 + 40 + m.seed, wz * 0.0007 - 40);
      const contrib = m.height * p * edgeMod;
      h += contrib;
      if (contrib > best) {
        best = contrib;
        massifIdx = i;
        massifD = d;
        ridgeVal = ridge;
        glacier = gl;
      }
    }

    if (!lake) {
      const altT = clamp((h - 800) / 2600, 0, 1);
      const lowMask = smoothstep(WORLD.waterLevel + 10, WORLD.waterLevel + 150, h);
      // Relief de detail : grandes ondulations + bosses moyennes, sans pics artificiels.
      const dAmp = (16 + 78 * altT) * lowMask * (1 - 0.7 * glacier);
      h +=
        dAmp *
        (0.74 * this.detailNoise.fbm(wx * 0.00072, wz * 0.00072, 3) +
          0.26 * (this.fineNoise.ridged(wx * 0.0017, wz * 0.0017, 2) - 0.5));
    } else {
      // Ondulations tres faibles de la glace du lac : le sol reste sous le niveau du lac.
      h += 0.35 * this.detailNoise.noise(x * 0.004, z * 0.004);
    }

    // Bornes du domaine : les massifs restent dans les 24 km, on borne par securite.
    const lim = WORLD.half - 50;
    if (x < -lim || x > lim || z < -lim || z > lim) {
      h -= Math.max(Math.abs(x) - lim, Math.abs(z) - lim) * 0.6;
    }

    out.h = h;
    out.lake = lake;
    out.massifIdx = massifIdx;
    out.massifD = massifD;
    out.ridge = ridgeVal;
    out.glacier = glacier;
    return out;
  }

  heightAt(x: number, z: number): number {
    return this.coreAt(x, z, this.scratch).h;
  }

  normalAt(x: number, z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    const e = 1.25;
    const s = this.nScratch;
    const hx1 = this.coreAt(x + e, z, s[0]).h;
    const hx0 = this.coreAt(x - e, z, s[1]).h;
    const hz1 = this.coreAt(x, z + e, s[2]).h;
    const hz0 = this.coreAt(x, z - e, s[3]).h;
    const nx = hx0 - hx1;
    const ny = 2 * e;
    const nz = hz0 - hz1;
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    out.x = nx * inv;
    out.y = ny * inv;
    out.z = nz * inv;
    return out;
  }

  /** Angle de pente en radians. */
  slopeAngle(x: number, z: number): number {
    return Math.acos(clamp(this.normalAt(x, z).y, -1, 1));
  }

  /** Nom du massif dominant au point (x, z), ou "Vallee". */
  massifNameAt(x: number, z: number): string {
    const s = this.coreAt(x, z, this.scratch);
    return s.massifIdx >= 0 ? MASSIFS[s.massifIdx].name : 'Vallée sauvage';
  }

  massifAt(idx: number): Massif | null {
    return idx >= 0 && idx < MASSIFS.length ? MASSIFS[idx] : null;
  }

  /**
   * Cherche un point de depart jouable sur la Dent de Valmont : altitude elevee,
   * pente skiable (12 a 28 degres), descente vers l'exterieur du massif.
   */
  findSpawn(): SpawnPoint {
    const m = MASSIFS[0];
    let best: SpawnPoint | null = null;
    let bestScore = -Infinity;
    const n: Vec3 = { x: 0, y: 1, z: 0 };
    for (let ring = 0.14; ring <= 0.68; ring += 0.02) {
      for (let a = 0; a < 56; a++) {
        const ang = (a / 56) * Math.PI * 2;
        const x = m.x + Math.cos(ang) * m.radius * ring;
        const z = m.z + Math.sin(ang) * m.radius * ring;
        const h = this.heightAt(x, z);
        if (h < 1850 || h > 3100) continue;
        this.normalAt(x, z, n);
        const slope = Math.acos(clamp(n.y, -1, 1));
        if (slope < 0.2 || slope > 0.48) continue;
        const dl = Math.hypot(n.x, n.z);
        if (dl < 1e-4) continue;
        const ox = (x - m.x) / (m.radius * ring);
        const oz = (z - m.z) / (m.radius * ring);
        const outward = (n.x * ox + n.z * oz) / dl;
        const score = outward * 2 + (slope > 0.27 && slope < 0.42 ? 1 : 0) - Math.abs(h - 2600) / 700 + (oz > 0.1 ? 0.4 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = { x, y: h, z, yaw: Math.atan2(n.x, n.z), massif: m.name, altitude: h };
        }
      }
    }
    if (!best) {
      const x = m.x + m.radius * 0.35;
      const z = m.z + m.radius * 0.2;
      best = { x, y: this.heightAt(x, z), z, yaw: 0, massif: m.name, altitude: this.heightAt(x, z) };
    }
    return best;
  }

  /** Cherche des emplacements plats pour de petits refuges de montagne. */
  findBuildingSites(maxCount = 4): BuildingSite[] {
    const sites: BuildingSite[] = [];
    const order = [0, 3, 7, 6, 4, 1];
    const n: Vec3 = { x: 0, y: 1, z: 0 };
    for (const mi of order) {
      if (sites.length >= maxCount) break;
      const m = MASSIFS[mi];
      let best: BuildingSite | null = null;
      let bestY = 0;
      for (let ring = 0.32; ring <= 0.92 && !best; ring += 0.03) {
        for (let a = 0; a < 72; a++) {
          const ang = (a / 72) * Math.PI * 2;
          const x = m.x + Math.cos(ang) * m.radius * ring;
          const z = m.z + Math.sin(ang) * m.radius * ring;
          if (Math.abs(x) > WORLD.half - 400 || Math.abs(z) > WORLD.half - 400) continue;
          const s = this.coreAt(x, z, this.scratch);
          if (s.lake) continue;
          const h = s.h;
          if (h < m.color.treeLine - 700 || h > m.color.treeLine - 50) continue;
          this.normalAt(x, z, n);
          if (n.y < 0.985) continue;
          if (sites.some((o) => Math.hypot(o.x - x, o.z - z) < 3000)) continue;
          // orientation : pente la plus douce
          best = { name: `Refuge — ${m.name}`, x, y: h, z, rot: Math.atan2(n.x, n.z) };
          bestY = n.y;
          break;
        }
      }
      if (best && bestY > 0) sites.push(best);
    }
    return sites;
  }
}
