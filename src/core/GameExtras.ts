import * as THREE from 'three';
import type { Game } from './Game';
import type { RigState } from '../disciplines/types';
import type { MapDest } from '../ui/Destinations';
import { GPS_DISCIPLINE_LABEL, compassDeg, edgeArrow, etaSeconds, formatEta, gpsBearing, gpsDistance, relativeToCamera, relativeToHeading } from './Gps';
import type { Heightfield } from '../world/Heightfield';
import type { TrailsNetwork } from '../world/Trails';

/**
 * Fonctions externes de Game : collision camera (volumes elargis autour des
 * batiments, pylones, gares amont, panneaux, arbres et rochers) et export /
 * import de la sauvegarde.
 */

export function camBlockedAt(g: Game, x: number, y: number, z: number): boolean {
    if (y < g.terrain.heightAt(x, z) + 0.5) return true;
    // Batiments : boite orientee + debord des toits et auvents + marge de securite.
    for (const b of g.buildingDefs) {
      if (y > b.top + 1.6 || y < b.base - 1) continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const rad = Math.max(b.w, b.d) * 0.75 + 3.2;
      if (dx * dx + dz * dz > rad * rad) continue;
      const c = Math.cos(b.rot);
      const s = Math.sin(b.rot);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      if (Math.abs(lx) < b.w / 2 + 2.0 && Math.abs(lz) < b.d / 2 + 2.6) return true;
    }
    for (const l of g.lifts) {
      // Pylones : rayon 2,7 m + 1,1 m de marge.
      for (const t of l.towers) {
        const dx = x - t.x;
        const dz = z - t.z;
        if (dx * dx + dz * dz < 14.5 && y > t.baseY - 1 && y < t.topY + 2.2) return true;
      }
      const big = l.kind === 'gondola' || l.kind === 'cablecar' || l.kind === 'funicular';
      const W = big ? 13 : l.kind === 'chairlift' ? 9 : l.kind === 'drag' ? 6 : 4.2;
      const D = big ? 9 : l.kind === 'chairlift' ? 7 : l.kind === 'drag' ? 5 : 3.2;
      const H = l.kind === 'cablecar' ? 9.5 : big ? 7.5 : l.kind === 'chairlift' ? 5.4 : l.kind === 'drag' ? 4.2 : 2.4;
      // Gare amont : toit (debord + 1 m) et murs, elargis. La gare aval est traitee au-dessus : zone libre.
      const st = l.top;
      const dx = x - st.x;
      const dz = z - st.z;
      if (dx * dx + dz * dz > (W + D + 10) * (W + D + 10)) continue;
      const c = Math.cos(st.yaw);
      const s = Math.sin(st.yaw);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      const ay = y - st.y;
      if (Math.abs(lx) < W / 2 + 2.0 && Math.abs(lz) < D / 2 + 2.0 && ay > H - 0.2 && ay < H + 2.8) return true;
      if (ay < 0.2 || ay > H + 0.8) continue;
      if (Math.abs(lx) < W / 2 + 1.0 && lz < -D / 2 + 0.8 && lz > -D / 2 - 1.4) return true;
      if (Math.abs(lz) < D / 2 + 1.0 && Math.abs(lx) > W / 2 - 0.8 && Math.abs(lx) < W / 2 + 1.5) return true;
    }
    // Panneaux de piste (depart, bifurcation) : rayon + 0,9 m de marge.
    for (const o of g.camObstacles) {
      const dx = x - o.x;
      const dz = z - o.z;
      const rr = o.r + 0.9;
      if (dx * dx + dz * dz < rr * rr && y > o.y - 0.5 && y < o.h + 0.9) return true;
    }
    // Arbres, rochers, autres volumes : rayon elargi de 1 m.
    return !!g.props.probe(x, z, y, 1.0);
  }

export function saveExport(g: Game): void {
    const bundle = g.save.exportBundle();
    const text = JSON.stringify(bundle, null, 2);
    const slug = (bundle.profileName || 'profil').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    const name = `alpine-sauvegarde-${slug || 'profil'}-${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      g.lastExport = { name, text };
      g.menu.setSaveNote(`Sauvegarde exportée : ${name} (${(text.length / 1024).toFixed(1)} Ko · format ${bundle.format} v${bundle.version}).`);
      g.hud.toast(`Sauvegarde exportée : ${name}`, 3000);
    } catch {
      g.hud.toast('Export impossible sur ce navigateur', 2600);
    }
  }

export function saveImport(g: Game, text: string): void {
    const parsed = g.save.parseBundle(text);
    if (!parsed.ok || !parsed.bundle) {
      const msg = parsed.error ?? 'Fichier de sauvegarde invalide';
      g.menu.setSaveNote(`Import refusé : ${msg}. La sauvegarde actuelle n’a pas été modifiée.`);
      g.hud.toast(`Import refusé : ${msg}`, 3400);
      return;
    }
    const b = parsed.bundle;
    const ok = window.confirm(
      `Importer la sauvegarde « ${b.profileName || 'profil'} » (exportée le ${String(b.exportedAt).slice(0, 10)}) ?\n\nElle va ÉCRASER la progression du profil actif « ${g.save.activeProfile().name} ».`,
    );
    if (!ok) {
      g.menu.setSaveNote('Import annulé : la sauvegarde actuelle n’a pas été modifiée.');
      return;
    }
    void g.save.importBundle(text).then((res) => {
      if (!res.ok) {
        g.menu.setSaveNote(`Import refusé : ${res.error ?? 'erreur inconnue'}`);
        return;
      }
      g.hud.toast('Sauvegarde importée — rechargement de la page…', 2400);
      window.setTimeout(() => window.location.reload(), 600);
    });
  }

/** Volumes (cylindres verticaux) des panneaux de depart et de bifurcation de chaque piste. */
export function buildPanelObstacles(hf: Heightfield, net: TrailsNetwork): Array<{ x: number; z: number; r: number; y: number; h: number }> {
  const out: Array<{ x: number; z: number; r: number; y: number; h: number }> = [];
  for (const t of net.trails) {
    const p0 = t.points[0];
    const p1 = t.points[Math.min(t.points.length - 1, 1)];
    const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    const px = p0.x - Math.cos(yaw) * 3.4;
    const pz = p0.z + Math.sin(yaw) * 3.4;
    const gy = Math.max(p0.y, hf.heightAt(px, pz));
    out.push({ x: px, z: pz, r: 1.9, y: gy, h: gy + 3.3 });
    const j = t.junction;
    if (!j) continue;
    let i = t.points.length - 1;
    for (let k = 0; k < t.points.length; k++) {
      if (Math.abs(t.points[k].x - j.x) < 0.05 && Math.abs(t.points[k].z - j.z) < 0.05) {
        i = k;
        break;
      }
    }
    const prev = t.points[Math.max(0, i - 1)];
    const inYaw = Math.atan2(j.x - prev.x, j.z - prev.z);
    const jx = j.x - Math.cos(inYaw) * 3.6;
    const jz = j.z + Math.sin(inYaw) * 3.6;
    const jy = Math.max(j.y, hf.heightAt(jx, jz));
    out.push({ x: jx, z: jz, r: 1.6, y: jy, h: jy + 3.0 });
  }
  return out;
}

export const camDir = new THREE.Vector3();

export function fmtDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',')} km` : `${Math.round(m)} m`;
}

export function shortPadName(id: string): string {
  const s = id.replace(/\s*\(.*$/, '').trim() || 'Manette';
  return s.length > 26 ? `${s.slice(0, 24)}…` : s;
}

// ----------------------------------------------------------------------- GPS

  /** Active le guidage vers une destination (ou l'arrete si elle est deja guidee). */
export function toggleGuideFlow(g: Game, dest: MapDest, closeMenuAfter = false): void {
    if (g.guide && g.guide.dest.id === dest.id) {
      g.stopGuide();
      return;
    }
    g.guide = { dest };
    g.gpsViews.setTarget({ x: dest.x, z: dest.z });
    g.map.setGuide(dest.id);
    const v = g.dm.view();
    const dist = gpsDistance(v.pos.x, v.pos.z, dest.x, dest.z);
    const disc = dest.discipline ?? g.dm.current;
    g.hud.toast(`GPS : guidage vers ${dest.name} · ${fmtDist(dist)} · ${formatEta(etaSeconds(dist, disc))}`, 3200);
    if (closeMenuAfter && g.phase === 'menu') g.closeMenu();
    g.refreshMenu();
  }

  /** Active le guidage vers une destination par son id. */
export function guideToFlow(g: Game, destId: string, closeMenuAfter = false): void {
    const d = g.mapDests.find((x) => x.id === destId);
    if (!d) return;
    toggleGuideFlow(g, d, closeMenuAfter);
  }

export function stopGuideFlow(g: Game, silent = false): void {
    if (!g.guide) return;
    g.guide = null;
    g.gpsViews.setTarget(null);
    g.map.setGuide(null);
    g.hud.setGps(null);
    g.hud.setEdge(null, '', 0, 0);
    if (!silent) g.hud.toast('Guidage GPS arrêté', 1600);
    g.refreshMenu();
  }

  /** Mise a jour du GPS (HUD, fleche de bord, reperes au sol). */
export function updateGpsFlow(g: Game, v: RigState, time: number): void {
    const gd = g.guide;
    if (!gd) return;
    const d = gd.dest;
    const dist = gpsDistance(v.pos.x, v.pos.z, d.x, d.z);
    if (dist < 14 && v.mode !== 'crashed') {
      g.hud.toast(`Destination atteinte : ${d.name}`, 2800);
      g.stopGuide(true);
      return;
    }
    const disc = d.discipline ?? g.dm.current;
    const bearing = gpsBearing(v.pos.x, v.pos.z, d.x, d.z);
    const rel = relativeToHeading(bearing, v.yaw);
    const deg = Math.abs((rel * 180) / Math.PI);
    const dirTxt = deg > 150 ? 'derrière vous' : deg < 12 ? 'droit devant' : rel > 0 ? `à gauche (${Math.round(deg)}°)` : `à droite (${Math.round(deg)}°)`;
    g.hud.setGps({
      name: d.name,
      info: `${fmtDist(dist)} · ${dirTxt}`,
      eta: `≈ ${formatEta(etaSeconds(dist, disc))} ${GPS_DISCIPLINE_LABEL[disc]}`,
      compassDeg: compassDeg(rel),
    });
    // Fleche en bord d'ecran : angle de la cible par rapport a l'axe de la camera.
    const cam = g.rig.camera;
    cam.getWorldDirection(camDir);
    const camYaw = Math.atan2(camDir.x, camDir.z);
    const relCam = relativeToCamera(d.x, d.z, cam.position.x, cam.position.z, camYaw);
    const w = window.innerWidth;
    const h = window.innerHeight;
    g.hud.setEdge(edgeArrow(relCam, w * 0.42, h * 0.38), fmtDist(dist), w, h);
    g.gpsViews.update(v.pos.x, v.pos.z, v.yaw, g.terrain, time);
  }

