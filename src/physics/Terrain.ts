/** Types partages entre le monde et la physique (aucune dependance a Three.js). */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Surface sur laquelle le skieur evolue : hauteur et normale en un point. */
export interface TerrainLike {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out?: Vec3): Vec3;
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
