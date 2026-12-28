/** Mini-carte radar : projection pure + rendu canvas 2D. */
import { WORLD, clamp, heightAt, trailCenterX, trailDistance, trailYaw } from './terrain';

export interface MinimapView {
  centerX: number;
  centerZ: number;
  /** Demi-largeur visible en mètres. */
  radius: number;
}

export interface MinimapPoint {
  x: number;
  y: number;
}

/** Projette un point du monde dans la mini-carte (la descente vers +Z est en haut). */
export function worldToMinimap(x: number, z: number, view: MinimapView, size: number): MinimapPoint {
  const scale = size / 2 / view.radius;
  return {
    x: size / 2 + (x - view.centerX) * scale,
    y: size / 2 - (z - view.centerZ) * scale,
  };
}

export function minimapViewFor(x: number, z: number, radius = 155): MinimapView {
  return { centerX: x, centerZ: z, radius };
}

function cellHash(ix: number, iz: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface MinimapState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

/** Dessine la mini-carte sur un canvas 2D (taille logique en pixels CSS). */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  state: MinimapState,
  sizeCss: number,
  dpr: number,
): void {
  const pixel = Math.round(sizeCss * dpr);
  if (canvas.width !== pixel || canvas.height !== pixel) {
    canvas.width = pixel;
    canvas.height = pixel;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const size = sizeCss;
  const view = minimapViewFor(state.x, state.z, 155);
  const scale = size / 2 / view.radius;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Fond nocturne alpin.
  const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.72);
  bg.addColorStop(0, '#163955');
  bg.addColorStop(0.6, '#0d243a');
  bg.addColorStop(1, '#081827');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Courbes de niveau stylisées (déterministes, centrées sur la vue).
  ctx.save();
  ctx.lineWidth = 1;
  for (let k = 0; k < 5; k++) {
    ctx.beginPath();
    const baseR = size * (0.16 + k * 0.115);
    for (let a = 0; a <= 48; a++) {
      const ang = (a / 48) * Math.PI * 2;
      const wobble = Math.sin(ang * 3 + k * 1.7) * 4 + Math.sin(ang * 5 - k) * 2;
      const rx = baseR + wobble;
      const ry = baseR * 0.86 + wobble * 0.9;
      const px = cx + Math.cos(ang) * rx * 1.08;
      const py = cy + Math.sin(ang) * ry;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(145, 205, 255, 0.075)';
    ctx.stroke();
  }
  ctx.restore();

  // Sapins hors-piste (petites pointes bleu-vert).
  const cell = 26;
  const range = Math.ceil(view.radius / cell) + 1;
  const cix = Math.round(view.centerX / cell);
  const ciz = Math.round(view.centerZ / cell);
  ctx.fillStyle = 'rgba(124, 196, 214, 0.26)';
  for (let dz = -range; dz <= range; dz++) {
    for (let dx = -range; dx <= range; dx++) {
      const ix = cix + dx;
      const iz = ciz + dz;
      const h = cellHash(ix, iz);
      if (h < 0.42) continue;
      const wx = (ix + (cellHash(ix + 7, iz) - 0.5) * 0.8) * cell;
      const wz = (iz + (cellHash(ix, iz + 11) - 0.5) * 0.8) * cell;
      if (trailDistance(wx, wz) < 12) continue;
      const p = worldToMinimap(wx, wz, view, size);
      if (p.x < 3 || p.y < 3 || p.x > size - 3 || p.y > size - 3) continue;
      if (Math.hypot(p.x - cx, p.y - cy) > size * 0.49) continue;
      const r = 1.6 + h * 1.2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - r);
      ctx.lineTo(p.x + r * 0.8, p.y + r * 0.75);
      ctx.lineTo(p.x - r * 0.8, p.y + r * 0.75);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Ruban de la piste (zone damée) + axe.
  const half = WORLD.trailHalfWidth;
  const zStart = state.z - view.radius * 1.15;
  const zEnd = state.z + view.radius * 1.15;
  const step = 7;
  const left: MinimapPoint[] = [];
  const right: MinimapPoint[] = [];
  const center: MinimapPoint[] = [];
  for (let z = zStart; z <= zEnd; z += step) {
    const cxTrail = trailCenterX(z);
    left.push(worldToMinimap(cxTrail - half, z, view, size));
    right.push(worldToMinimap(cxTrail + half, z, view, size));
    center.push(worldToMinimap(cxTrail, z, view, size));
  }

  ctx.save();
  // Halo doux bleu autour de la piste.
  ctx.beginPath();
  tracePolyline(ctx, center);
  ctx.strokeStyle = 'rgba(59, 140, 255, 0.22)';
  ctx.lineWidth = half * 2 * scale + 9;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  // Remplissage du ruban.
  ctx.beginPath();
  for (let i = 0; i < left.length; i++) {
    if (i === 0) ctx.moveTo(left[i].x, left[i].y);
    else ctx.lineTo(left[i].x, left[i].y);
  }
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
  ctx.closePath();
  const trailGrad = ctx.createLinearGradient(0, 0, 0, size);
  trailGrad.addColorStop(0, 'rgba(92, 164, 255, 0.62)');
  trailGrad.addColorStop(1, 'rgba(47, 124, 246, 0.52)');
  ctx.fillStyle = trailGrad;
  ctx.fill();

  // Lisières.
  ctx.strokeStyle = 'rgba(186, 222, 255, 0.72)';
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  tracePolyline(ctx, left);
  ctx.stroke();
  ctx.beginPath();
  tracePolyline(ctx, right);
  ctx.stroke();

  // Axe central pointillé.
  ctx.beginPath();
  tracePolyline(ctx, center);
  ctx.setLineDash([3, 7]);
  ctx.lineDashOffset = -(state.z * scale) % 10;
  ctx.strokeStyle = 'rgba(240, 248, 255, 0.85)';
  ctx.lineWidth = 1.35;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Portiques départ / arrivée visibles dans la vue.
  drawGateMarker(ctx, worldToMinimap(trailCenterX(WORLD.gateStartZ), WORLD.gateStartZ, view, size), 'D', '#f5f8ff', '#ff6b2c', size);
  drawGateMarker(ctx, worldToMinimap(trailCenterX(WORLD.finishZ), WORLD.finishZ, view, size), 'A', '#0a1a2b', '#f5f8ff', size);

  // Ligne de foi (repère de cap) et graduation.
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - 5, 8);
  ctx.lineTo(cx, 3.5);
  ctx.lineTo(cx + 5, 8);
  ctx.stroke();

  // Joueur : chevron orange orienté selon le cap.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 1.5;

  // Halo de vitesse.
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.004);
  ctx.beginPath();
  ctx.arc(0, 0, 12 + pulse * 1.6, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 122, 61, 0.24)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.rotate(state.yaw);
  ctx.beginPath();
  ctx.moveTo(0, -8.5);
  ctx.lineTo(6.2, 6.5);
  ctx.lineTo(0, 3.9);
  ctx.lineTo(-6.2, 6.5);
  ctx.closePath();
  ctx.fillStyle = '#ff7a3d';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();

  // Vignettage intérieur.
  const vg = ctx.createRadialGradient(cx, cy, size * 0.3, cx, cy, size * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(3, 10, 18, 0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, size, size);
}

function tracePolyline(ctx: CanvasRenderingContext2D, pts: MinimapPoint[]): void {
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
    else ctx.lineTo(pts[i].x, pts[i].y);
  }
}

function drawGateMarker(
  ctx: CanvasRenderingContext2D,
  p: MinimapPoint,
  letter: string,
  textColor: string,
  bgColor: string,
  size: number,
): void {
  if (p.x < -12 || p.y < -12 || p.x > size + 12 || p.y > size + 12) return;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(8, 22, 36, 0.65)';
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.font = '800 9px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, 0, 0.7);
  ctx.restore();
}

/** Altitude et avancement pour le HUD (fonctions utilitaires testables). */
export function minimapInfo(x: number, z: number): { altitude: number; gradientDeg: number; heading: number } {
  const h = heightAt(x, z);
  const eps = 1;
  const gx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
  const gz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
  return {
    altitude: h,
    gradientDeg: (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI,
    heading: clamp(Math.atan2(Math.sin(trailYaw(z)), Math.cos(trailYaw(z))), -Math.PI, Math.PI),
  };
}
