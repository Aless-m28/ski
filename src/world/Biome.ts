import type { Heightfield } from './Heightfield';
import type { SnowType } from '../physics/Snow';
import { clamp, lerp, smoothstep } from './Random';
import { Noise2D } from './Noise';
import { MASSIFS, WORLD } from './WorldConfig';

/** Description complete de la surface en un point du monde. */
export interface SurfaceInfo {
  h: number;
  lake: boolean;
  massifIdx: number;
  massifD: number;
  ridge: number;
  glacier: number;
  nx: number;
  ny: number;
  nz: number;
  snow: SnowType;
  /** Densite de foret de sapins (0..1). */
  forest: number;
  /** Exposition rocheuse (0..1). */
  rock: number;
}

export interface RGB {
  r: number;
  g: number;
  b: number;
}

const nrm: { x: number; y: number; z: number } = { x: 0, y: 1, z: 0 };

/**
 * Biomes, qualite de neige, forets et couleurs procedurales du monde.
 * Determine aussi ou poussent les sapins et ou affleure la roche.
 */
export class Biome {
  private readonly snowNoise: Noise2D;
  private readonly forestNoise: Noise2D;
  private readonly rockNoise: Noise2D;
  readonly scratch: SurfaceInfo = {
    h: 0,
    lake: false,
    massifIdx: -1,
    massifD: 1,
    ridge: 0,
    glacier: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    snow: 'packed',
    forest: 0,
    rock: 0,
  };

  constructor(public readonly hf: Heightfield) {
    const seed = hf.seed;
    this.snowNoise = new Noise2D(seed + 606);
    this.forestNoise = new Noise2D(seed + 707);
    this.rockNoise = new Noise2D(seed + 808);
  }

  /** Echantillonne la surface (calcule la normale du terrain). */
  sample(x: number, z: number, out: SurfaceInfo = this.scratch): SurfaceInfo {
    const n = this.hf.normalAt(x, z, nrm);
    return this.sampleWithNormal(x, z, n.x, n.y, n.z, out);
  }

  /** Echantillonne la surface avec une normale deja connue (evite 4 appels au relief). */
  sampleWithNormal(x: number, z: number, nx: number, ny: number, nz: number, out: SurfaceInfo = this.scratch): SurfaceInfo {
    const hf = this.hf;
    hf.coreAt(x, z, out);
    out.nx = nx;
    out.ny = ny;
    out.nz = nz;

    const massif = out.massifIdx >= 0 ? MASSIFS[out.massifIdx] : null;
    const forestMul = massif ? massif.color.forest : 0.9;
    const baseTreeLine = massif ? massif.color.treeLine : 2180;
    const treeLine = baseTreeLine + 140 * this.forestNoise.noise(x * 0.0008 + 5.1, z * 0.0008 - 2.2);

    // Foret de sapins : sous la limite des arbres, pentes moyennes, pas sur la glace.
    let forest = 0;
    if (!out.lake && out.glacier < 0.25 && ny > 0.72 && out.h < treeLine && out.h > WORLD.waterLevel + 2) {
      const elev = clamp((treeLine - out.h) / 520, 0, 1);
      const slope = smoothstep(0.7, 0.87, ny);
      const patch = clamp(0.55 + 0.5 * this.forestNoise.fbm(x * 0.0011 + 3.3, z * 0.0011 - 7.7, 2), 0, 1);
      const shore = smoothstep(WORLD.waterLevel + 2, WORLD.waterLevel + 30, out.h);
      forest = clamp(Math.pow(elev, 0.7) * slope * patch * forestMul * 1.15 * shore, 0, 1);
    }
    out.forest = forest;

    // Roche : pentes raides + affleurements en altitude.
    const steep = smoothstep(0.87, 0.62, ny);
    const high = smoothstep(2700, 3500, out.h) * clamp(0.45 + 0.55 * this.rockNoise.fbm(x * 0.0019, z * 0.0019, 2), 0, 1);
    const mid = smoothstep(0.93, 0.82, ny) * clamp(this.rockNoise.noise(x * 0.0042 - 9.1, z * 0.0042 + 4.4) * 1.4, 0, 1) * 0.6;
    out.rock = clamp((steep + high * (1 - steep) + mid) * (1 - 0.75 * out.glacier), 0, 1);

    // Qualite de neige.
    let snow: SnowType;
    if (out.lake) {
      snow = 'ice';
    } else if (out.glacier > 0.35 && out.h > 3050) {
      snow = 'ice';
    } else {
      const shade = clamp(-nz, 0, 1);
      const p =
        0.4 +
        0.32 * shade +
        0.38 * this.snowNoise.fbm(x * 0.0026, z * 0.0026, 2) +
        0.16 * forest +
        0.08 * smoothstep(1800, 2600, out.h) -
        (out.rock > 0.6 ? 0.2 : 0);
      let icy = 0;
      if (out.h > 3200 && ny > 0.9) {
        icy = this.snowNoise.noise(x * 0.006 + 31.7, z * 0.006 - 12.3) * 0.9 + (out.ridge > 0.62 ? 0.3 : 0);
      }
      snow = icy > 0.62 ? 'ice' : p > 0.58 ? 'powder' : 'packed';
    }
    out.snow = snow;
    return out;
  }

  /** Qualite de neige seule (physique). */
  snowAt(x: number, z: number): SnowType {
    return this.sample(x, z).snow;
  }

  /** Couleur procedurale du terrain (multiplicateur de la texture de neige). */
  surfaceColor(x: number, z: number, s: SurfaceInfo, out: RGB): RGB {
    const m = s.massifIdx >= 0 ? MASSIFS[s.massifIdx] : null;
    const sn = m ? m.color.snow : SNOW_BASE;
    const rk = m ? m.color.rock : ROCK_BASE;
    const v = 0.955 + 0.045 * (0.5 + 0.5 * this.snowNoise.noise(x * 0.002 + 100, z * 0.002 - 50));
    let r = sn[0] * v;
    let g = sn[1] * v;
    let b = sn[2] * v;

    if (s.forest > 0) {
      const f = clamp(s.forest, 0, 1) * 0.5;
      r = lerp(r, 0.8, f);
      g = lerp(g, 0.86, f);
      b = lerp(b, 0.85, f);
    }
    if (s.glacier > 0) {
      const ic = clamp(s.glacier * smoothstep(2900, 3300, s.h), 0, 1);
      r = lerp(r, 0.7, ic);
      g = lerp(g, 0.87, ic);
      b = lerp(b, 0.985, ic);
    }
    if (s.lake) {
      const c = 0.5 + 0.5 * this.snowNoise.noise(x * 0.012 - 7.7, z * 0.012 + 3.1);
      const k = clamp(0.6 + 0.4 * smoothstep(WORLD.waterLevel - 12, WORLD.waterLevel - 1.6, s.h), 0, 1);
      r = lerp(r, lerp(0.56, 0.7, c), k);
      g = lerp(g, lerp(0.78, 0.87, c), k);
      b = lerp(b, lerp(0.92, 0.975, c), k);
    }
    if (s.rock > 0) {
      const k = clamp(s.rock, 0, 1);
      const rockVar = 0.86 + 0.28 * this.rockNoise.noise(x * 0.02 + 3.3, z * 0.02 - 8.8);
      r = lerp(r, rk[0] * rockVar, k);
      g = lerp(g, rk[1] * rockVar, k);
      b = lerp(b, rk[2] * rockVar, k);
    }
    // Vallee : neige legerement plus terne a basse altitude.
    const lowK = 1 - smoothstep(900, 1500, s.h);
    r *= 1 - 0.05 * lowK;
    g *= 1 - 0.025 * lowK;
    b *= 1 - 0.05 * lowK;

    out.r = r;
    out.g = g;
    out.b = b;
    return out;
  }
}

const SNOW_BASE: readonly [number, number, number] = [0.97, 0.975, 1.0];
const ROCK_BASE: readonly [number, number, number] = [0.34, 0.33, 0.36];
