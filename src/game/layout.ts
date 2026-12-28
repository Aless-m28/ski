/** Implantation du petit domaine (refuge, gare de départ, panneaux) — logique pure. */
import { WORLD, trailCenterX } from './terrain';

export interface XZ {
  x: number;
  z: number;
}

export interface ResortLayout {
  chalet: XZ;
  stationTop: XZ;
  stationBottom: XZ;
  signStart: XZ;
  signMid: XZ;
  startGate: XZ;
  finishGate: XZ;
}

export function computeResortLayout(): ResortLayout {
  const z = (value: number): XZ => {
    const x = trailCenterX(value);
    return { x, z: value };
  };
  const top = z(-486);
  const bottom = z(252);
  return {
    chalet: { x: trailCenterX(-504) + 43, z: -504 },
    stationTop: { x: top.x + 68, z: top.z },
    stationBottom: { x: bottom.x + 64, z: bottom.z },
    signStart: { x: trailCenterX(-500) + 33.5, z: -500 },
    signMid: { x: trailCenterX(175) - 34, z: 175 },
    startGate: z(WORLD.gateStartZ),
    finishGate: z(WORLD.finishZ),
  };
}

/** Distance d'un point au segment [a, b] dans le plan (x, z). */
export function pointSegmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / len2)) : 0;
  const qx = ax + abx * t;
  const qz = az + abz * t;
  return Math.hypot(px - qx, pz - qz);
}
