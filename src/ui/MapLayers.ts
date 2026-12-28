import { WORLD } from '../world/WorldConfig';
import { DIFFICULTY_META, type TrailDef } from '../world/Trails';
import { MAP_SIZE } from './MapBase';
import type { MapView } from './MapView';

interface Layers {
  trailLayer: HTMLCanvasElement | null;
  trailLayerKey: string;
  trails: TrailDef[];
  lifts: Array<{ name: string; bottom: { x: number; z: number }; top: { x: number; z: number } }>;
  resorts: Array<{ name: string; pos: { x: number; z: number }; kind: string }>;
  layers: { trails: boolean; lifts: boolean; stations: boolean };
  trailMatches(t: TrailDef): boolean;
  trailLayerCanvas(): HTMLCanvasElement | null;
}

/** Resolution du calque de pistes (x3 par rapport au fond pour rester net en zoom). */
export const LAYER_SCALE = 3;
/** Zoom a partir duquel le calque est redessine en 3x (niveau de detail). */
export const HI_ZOOM = 1.75;

export function layerKey(v: Layers, hi: boolean): string {
  const layers = v.layers;
  return [hi ? 'hi' : 'lo', layers.trails ? 1 : 0, layers.lifts ? 1 : 0, layers.stations ? 1 : 0, v.trails.length, v.lifts.length, v.resorts.length].join('|');
}

/** Construit le calque (au besoin) : remontees, pistes tracees, stations. */
export function ensureTrailLayer(v: MapView): void {
  const hi = v.zoom >= HI_ZOOM;
  const key = layerKey(v as unknown as Layers, hi);
  if (v.trailLayer && v.trailLayerKey === key) return;
  const scale = hi ? LAYER_SCALE : 1;
  const c = v.trailLayer ?? document.createElement('canvas');
  c.width = MAP_SIZE * scale;
  c.height = MAP_SIZE * scale;
  const ctx = c.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.scale(scale, scale);
  const px = (x: number): number => ((x + WORLD.half) / WORLD.size) * MAP_SIZE;
  const py = (z: number): number => ((z + WORLD.half) / WORLD.size) * MAP_SIZE;

  if (v.layers.lifts) {
    for (const l of v.lifts) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(px(l.bottom.x), py(l.bottom.z));
      ctx.lineTo(px(l.top.x), py(l.top.z));
      // Trait discontinu cyan + stations (ronds).
      ctx.strokeStyle = 'rgba(8, 16, 32, 0.75)';
      ctx.lineWidth = 4.2 / (hi ? 1.5 : 1);
      ctx.setLineDash([10, 7]);
      ctx.stroke();
      ctx.strokeStyle = '#38e8ff';
      ctx.lineWidth = 2.2 / (hi ? 1.5 : 1);
      ctx.setLineDash([10, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const p of [l.bottom, l.top]) {
        ctx.beginPath();
        ctx.arc(px(p.x), py(p.z), 4.2, 0, Math.PI * 2);
        ctx.fillStyle = '#0b1626';
        ctx.fill();
        ctx.strokeStyle = '#38e8ff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  if (v.layers.trails && v.trails.length > 0) {
    // Tracé des pistes par difficulte (un seule couleur par niveau).
    for (const t of v.trails) {
      if (!v.trailMatches(t)) continue;
      const col = DIFFICULTY_META[t.difficulty].color;
      const pts = t.points;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = px(pts[i].x);
        const y = py(pts[i].z);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      // Contour sombre puis trait colore gras.
      ctx.strokeStyle = 'rgba(8, 16, 32, 0.8)';
      ctx.lineWidth = (t.wide ? 6.4 : 4.6) / (hi ? 1.25 : 1);
      ctx.stroke();
      ctx.strokeStyle = col;
      ctx.lineWidth = (t.wide ? 3.8 : 2.6) / (hi ? 1.25 : 1);
      ctx.stroke();
      if (t.wide) {
        // Piste damée : trait clair au centre.
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  if (v.layers.stations) {
    for (const r of v.resorts) {
      const x = px(r.pos.x);
      const y = py(r.pos.z);
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.roundRect(-5, -4, 10, 8, 1.5);
      ctx.fillStyle = '#ffcf7a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(8, 16, 32, 0.85)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.lineTo(0, -9);
      ctx.lineTo(6, -4);
      ctx.closePath();
      ctx.fillStyle = '#ff8a2a';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
  v.trailLayer = c;
  v.trailLayerKey = key;
}

/**
 * Surlignage d'une piste (selection ou survol) : trace re-dessine plus epais
 * par-dessus le calque. inv = 1 / zoom pour garder une epaisseur constante.
 */
export function drawTrailHi(v: CanvasRenderingContext2D, t: TrailDef, sel: boolean, inv: number): void {
  const pts = t.points;
  const px = (x: number): number => ((x + WORLD.half) / WORLD.size) * MAP_SIZE;
  const py = (z: number): number => ((z + WORLD.half) / WORLD.size) * MAP_SIZE;
  v.save();
  v.lineJoin = 'round';
  v.lineCap = 'round';
  v.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) v.moveTo(px(pts[i].x), py(pts[i].z));
    else v.lineTo(px(pts[i].x), py(pts[i].z));
  }
  v.strokeStyle = sel ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.5)';
  v.lineWidth = (sel ? 9 : 7) * inv;
  v.stroke();
  v.strokeStyle = sel ? '#ff8a2a' : 'rgba(255, 255, 255, 0.9)';
  v.lineWidth = (sel ? 5 : 3) * inv;
  v.stroke();
  v.restore();
}
