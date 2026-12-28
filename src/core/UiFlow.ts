import type { Game } from './Game';
import type { BuildingDef } from '../world/WorldProps';
import type { DisciplineId } from '../disciplines/types';
import { WORLD } from '../world/WorldConfig';
import { clamp } from '../world/Random';
import type { SkiState } from '../physics/SkiPhysics';
import type { BoardState } from '../disciplines/SnowboardPhysics';

/**
 * Transitions d'interface et actions locales du joueur (hors physique) :
 * placement, demarrage, menu pause, carte, point de reprise, redemarrage,
 * ouverture d'une piste depuis le menu.
 */

  /** Ouvre la carte sur une piste (surlignee) ; go = true enchaine sur la teleportation. */
export function openTrail(g: Game, trailId: string, go: boolean): void {
    const t = g.trails.get(trailId);
    if (!t) return;
    if (g.phase === 'menu') g.closeMenu(false);
    g.openMap('menu');
    g.map.select(`piste-${t.id}`);
    if (go) g.map.teleportSelected();
  }

  // ---------------------------------------------------------------- actions

export function placeAt(g: Game, id: DisciplineId, x: number, z: number, yaw: number, speed = 0): void {
    g.dm.place(id, x, z, yaw, speed);
    g.lastDisc = id;
    g.acc = 0;
    g.steer = 0;
    g.pendingJump = false;
    g.spray.reset();
    g.rig.reset();
}

export function startGame(g: Game): void {
    if (g.phase !== 'start') return;
    g.startEl.classList.add('hidden');
    g.hud.show();
    g.phase = 'playing';
    g.input.mouseActive = true;
    g.input.flush();
    g.wasLocked = false;
    g.applyCamera(g.settings.data.camera);
    g.input.requestPointerLock();
    g.hud.toast('ZQSD pour diriger · V pour changer de vue · E pour embarquer · 1-0 disciplines · M carte', 5000);
}

export function requestLock(g: Game): void {
    g.wasLocked = false;
    g.input.requestPointerLock();
}

export function openMenu(g: Game): void {
    if (g.phase !== 'playing') return;
    g.phase = 'menu';
    g.input.mouseActive = false;
    g.input.exitPointerLock();
    g.wasLocked = false;
    g.input.flush();
    g.refreshMenu();
    g.menu.open();
}

export function closeMenu(g: Game, relock = true): void {
    if (g.phase !== 'menu') return;
    g.menu.close();
    g.phase = 'playing';
    g.hud.show();
    g.input.mouseActive = true;
    g.input.flush();
    if (relock) g.requestLock();
}

export function openMap(g: Game, from: 'playing' | 'menu' | 'start'): void {
    g.mapReturn = from;
    g.input.mouseActive = false;
    g.input.exitPointerLock();
    g.wasLocked = false;
    g.input.flush();
    g.hud.hide();
    g.phase = 'map';
    g.map.setTrace(g.gpsTrace);
    g.map.open();
    const v = g.dm.view();
    g.map.updateMarker({
      x: v.pos.x,
      z: v.pos.z,
      yaw: v.yaw,
      altitude: v.pos.y,
      massif: g.hf.massifNameAt(v.pos.x, v.pos.z),
    });
}

export function closeMap(g: Game): void {
    if (g.phase !== 'map') return;
    g.map.close();
    if (g.mapReturn === 'menu') {
      g.phase = 'menu';
      g.input.flush();
      g.refreshMenu();
      g.menu.open();
    } else if (g.mapReturn === 'start') {
      g.phase = 'start';
      g.input.flush();
    } else {
      g.phase = 'playing';
      g.hud.show();
      g.input.mouseActive = true;
      g.input.flush();
      g.requestLock();
    }
}

export function setCheckpoint(g: Game, b: BuildingDef): void {
    const n = g.hf.normalAt(b.x, b.z);
    const dl = Math.hypot(n.x, n.z) || 1;
    const dx = n.x / dl;
    const dz = n.z / dl;
    const x = clamp(b.x + dx * (b.r + 3.5), -WORLD.half + 200, WORLD.half - 200);
    const z = clamp(b.z + dz * (b.r + 3.5), -WORLD.half + 200, WORLD.half - 200);
    g.checkpoint = { x, z, yaw: Math.atan2(dx, dz), name: b.name };
    g.hud.toast(`Point de reprise défini : ${b.name} (${Math.round(g.hf.heightAt(x, z))} m)`);
  }

export function useCheckpoint(g: Game): void {
    const cp = g.checkpoint;
    if (!cp) {
      g.hud.toast('Aucun refuge visité : appuyez sur E près d’un refuge');
      return;
    }
    g.stopActivity();
    g.liftSys.stop();
    g.placeAt(g.dm.current, cp.x, cp.z, cp.yaw);
    g.phase = 'playing';
    g.hud.show();
    g.input.mouseActive = true;
    g.input.flush();
    g.hud.toast(`Reprise au refuge : ${cp.name}`);
  }

export function restart(g: Game): void {
    const sp = g.spawn;
    g.stopActivity();
    g.liftSys.stop();
    g.hud.setLift(null);
    g.placeAt('ski', sp.x, sp.z, sp.yaw);
    const s = g.dm.controllers.ski.state as SkiState;
    s.distance = 0;
    s.maxSpeed = 0;
    s.crashes = 0;
    s.jumps = 0;
    s.landings = 0;
    const b = g.dm.controllers.snowboard.state as BoardState;
    b.trickScore = 0;
    g.phase = 'playing';
    g.hud.show();
    g.input.mouseActive = true;
    g.input.flush();
    g.requestLock();
    g.hud.toast(`Retour au départ : ${sp.massif} (${Math.round(sp.altitude)} m)`);
  }

