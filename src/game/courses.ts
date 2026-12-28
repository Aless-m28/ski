/** Portiques de slalom sur la Combe du Chamois (logique pure). */
import { getDomain, trailPointAt } from './domain';

export interface CourseGate {
  x: number;
  z: number;
  r: number;
  y?: number;
}

function build(): CourseGate[] {
  const trail = getDomain().trailById['combe-du-chamois'];
  const gates: CourseGate[] = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const progress = 0.055 + (i / (n - 1)) * 0.25;
    const lateral = (i % 2 === 0 ? 1 : -1) * 6;
    const s = trailPointAt(trail, progress);
    gates.push({
      x: s.x + Math.cos(s.yaw) * lateral,
      z: s.z - Math.sin(s.yaw) * lateral,
      r: 5.4,
      y: s.y,
    });
  }
  return gates;
}

export const COMBE_SLALOM_GATES: CourseGate[] = build();
