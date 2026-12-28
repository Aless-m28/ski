import { WORLD } from '../world/WorldConfig';
import { DIFFICULTY_META, type TrailDef } from '../world/Trails';
import type { MapView } from './MapView';
import { MAP_SIZE } from './MapBase';

/**
 * Calque mis en cache (remontees, pistes). En zoom (>= 1,75), le calque est
 * redessine a 3x la resolution pour que les 268 pistes restent nettes et
 * lisibles.
 */
export function ensureTrailLayer(m: MapView): void {
  // Resolution du calque : 3x des x1,75, 4x a partir de x3,5 (nettete en zoom max).
  const res = m.zoom >= 3.5 ? 4 : m.zoom >= 1.75 ? 3 : 1;
  const key = `${m.layers.trails}|${m.layers.lifts}|${m.layers.stations}|${m.filterDiff}|${m.filterType}|${m.trails.length}|${m.lifts.length}|${m.resorts.length}|${res}`;
  if (m.trailLayer && key === m.trailLayerKey) return;
  m.trailLayerKey = key;
  const cv = document.createElement('canvas');
  cv.width = MAP_SIZE * res;
  cv.height = MAP_SIZE * res;
  const c = cv.getContext('2d')!;
  c.scale(res, res);
  const px = (x: number): number => ((x + WORLD.half) / WORLD.size) * MAP_SIZE;
  const py = (z: number): number => ((z + WORLD.half) / WORLD.size) * MAP_SIZE;

  // Remontees : traits discontinus cyan.
  if (m.layers.lifts && m.lifts.length > 0) {
    c.save();
    c.strokeStyle = 'rgba(56,232,255,0.9)';
    c.lineWidth = 1.8;
    c.setLineDash([5, 3]);
    for (const l of m.lifts) {
      c.beginPath();
      c.moveTo(px(l.bottom.x), py(l.bottom.z));
      c.lineTo(px(l.top.x), py(l.top.z));
      c.stroke();
    }
    c.restore();
  }

  // Pistes : une trace par piste, couleur normalisee, pointille pour les itineraires.
  if (m.layers.trails && m.trails.length > 0) {
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    for (const t of m.trails) {
      if (!m.trailMatches(t)) continue;
      c.beginPath();
      const pts = t.points;
      c.moveTo(px(pts[0].x), py(pts[0].z));
      for (let i = 1; i < pts.length; i++) c.lineTo(px(pts[i].x), py(pts[i].z));
      c.strokeStyle = DIFFICULTY_META[t.difficulty].color;
      c.globalAlpha = t.type === 'itinerary' ? 0.8 : 0.88;
      c.lineWidth = t.difficulty === 'yellow' ? 1.3 : t.difficulty === 'black' ? 2.0 : 1.7;
      c.setLineDash(t.type === 'itinerary' ? [3, 2.5] : []);
      c.stroke();
    }
    c.restore();
  }

  // Stations et villages : dessines par MapView a taille constante (icone et nom
  // ne doivent pas grossir avec le zoom).
  m.trailLayer = cv;
}

/**
 * Stations et villages : icone maison + nom, a taille constante a l'ecran
 * (dessines par-dessus le calque mis en cache, donc jamais grossis par le zoom).
 */
export function drawStationsOverlay(m: MapView, ctx: CanvasRenderingContext2D, z: number, vr: { x0: number; y0: number; x1: number; y1: number }): void {
  if (!m.layers.stations) return;
  for (const r of m.resorts) {
    const x = ((r.x + WORLD.half) / WORLD.size) * MAP_SIZE;
    const y = ((r.z + WORLD.half) / WORLD.size) * MAP_SIZE;
    const rr = 17 / z;
    if (x < vr.x0 - rr * 2 || x > vr.x1 + rr * 2 || y < vr.y0 - rr * 2 || y > vr.y1 + rr * 2) continue;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 190, 100, 0.2)';
    ctx.fill();
    ctx.fillStyle = '#ffcf7a';
    ctx.strokeStyle = '#24140a';
    ctx.lineWidth = 1.6 / z;
    ctx.beginPath();
    ctx.moveTo(x - 9 / z, y + 7 / z);
    ctx.lineTo(x - 9 / z, y - 2 / z);
    ctx.lineTo(x, y - 10 / z);
    ctx.lineTo(x + 9 / z, y - 2 / z);
    ctx.lineTo(x + 9 / z, y + 7 / z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7a2f17';
    ctx.fillRect(x - 2 / z, y, 4 / z, 7 / z);
    ctx.font = `700 ${11.5 / z}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(255, 233, 196, 0)'; // no-op : garde le style avant le trace
    ctx.lineWidth = 3.2 / z;
    ctx.strokeStyle = 'rgba(8, 16, 32, 0.88)';
    ctx.strokeText(r.name, x, y + 12 / z);
    ctx.fillStyle = '#ffe9c4';
    ctx.fillText(r.name, x, y + 12 / z);
    ctx.restore();
  }
}

/**
 * Surligne une piste (survol ou selection) : liseret blanc puis couleur, depart marque.
 * `inv` = 1/zoom : epaisseurs, marges et police sont divisees par le zoom pour
 * rester constantes a l'ecran.
 */
export function drawTrailHi(ctx: CanvasRenderingContext2D, t: TrailDef, selected: boolean, inv = 1): void {
  const px = (x: number): number => ((x + WORLD.half) / WORLD.size) * MAP_SIZE;
  const py = (z: number): number => ((z + WORLD.half) / WORLD.size) * MAP_SIZE;
  const meta = DIFFICULTY_META[t.difficulty];
  const pts = t.points;
  const k = Math.max(0.1, inv);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const path = (): void => {
    ctx.beginPath();
    ctx.moveTo(px(pts[0].x), py(pts[0].z));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(px(pts[i].x), py(pts[i].z));
  };
  path();
  ctx.strokeStyle = selected ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.75)';
  ctx.lineWidth = (selected ? 6 : 5) * k;
  ctx.stroke();
  path();
  ctx.strokeStyle = meta.color;
  ctx.lineWidth = (selected ? 3.2 : 2.6) * k;
  ctx.stroke();
  // Depart et arrivee.
  const sx = px(pts[0].x);
  const sy = py(pts[0].z);
  ctx.beginPath();
  ctx.arc(sx, sy, (selected ? 5.5 : 4.5) * k, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2 * k;
  ctx.strokeStyle = meta.color;
  ctx.stroke();
  const ex = px(pts[pts.length - 1].x);
  const ey = py(pts[pts.length - 1].z);
  ctx.beginPath();
  ctx.rect(ex - 4 * k, ey - 4 * k, 8 * k, 8 * k);
  ctx.fillStyle = meta.color;
  ctx.fill();
  ctx.lineWidth = 1.6 * k;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  if (selected) {
    const label = t.name;
    ctx.font = `700 ${13 * k}px system-ui, sans-serif`;
    const w = ctx.measureText(label).width;
    const lx = sx + 12 * k;
    const ly = sy - 22 * k;
    ctx.fillStyle = 'rgba(8, 16, 32, 0.9)';
    ctx.beginPath();
    ctx.roundRect(lx - 6 * k, ly - 11 * k, w + 12 * k, 21 * k, 6 * k);
    ctx.fill();
    ctx.strokeStyle = '#ff8a2a';
    ctx.lineWidth = 1.4 * k;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(label, lx, ly);
  }
  ctx.restore();
}
