import type { Game } from './Game';
import { itemById } from '../equipment/Equipment';
import type { ActivityEvent } from '../activities/Activities';
import { ACTIVITY_LEVEL, MEDAL_LABEL, UNLOCKS } from '../progression/Progression';
import { levelUpText, trackMetric } from './ProgressionFlow';

/** Deblocages par niveau franchis en passant de `from` a `to`. */
export function announceUnlocks(from: number, to: number): string {
  if (to <= from) return '';
  const gained = UNLOCKS.filter((u) => u.level > from && u.level <= to);
  if (gained.length === 0) return '';
  return ` · Débloqué : ${gained.slice(0, 3).map((u) => u.name).join(', ')}${gained.length > 3 ? ` (+${gained.length - 3})` : ''}`;
}

export function handleActivityEvents(events: ActivityEvent[], g: Game) : void {
    const run = g.runner.run;
    if (!run) return;
    for (const e of events) {
      if (e.type === 'gate') {
        g.featureViews.setNextGate(run.gateIndex);
        g.hud.toast(`Porte ${run.gateIndex}/${run.def.gates.length}`, 900);
      } else if (e.type === 'done') {
        const def = run.def;
        const time = e.time ?? run.time;
        // Performance 0..1 : temps restant sur la limite (plus rapide = plus de crédits).
        const perf = Math.min(1, Math.max(0, 1 - time / def.timeLimit));
        const before = g.progress.level();
        const res = g.progress.finishActivity(def, time, perf);
        g.activityClearIn = 4;
        let msg = `Activité réussie : ${def.name} (${time.toFixed(1)} s) · +${res.credits} crédits${res.recordBonus > 0 ? ` (dont +${res.recordBonus} record)` : ''}${res.isRecord ? ' · Nouveau record !' : ''} · +${res.xp} XP`;
        if (def.unlockItem) {
          const it = itemById(def.unlockItem);
          if (g.equip.grant(def.unlockItem)) msg += ` · Équipement débloqué : ${it.name}`;
        }
        msg += ` · Médaille : ${MEDAL_LABEL[res.medal]}${res.newMedal && !res.first ? ' (améliorée)' : ''}`;
        if (res.boardRank > 0) msg += res.boardRank === 1 ? ' · Meilleur temps local' : ` · ${res.boardRank}e temps local`;
        msg += levelUpText(g, before, announceUnlocks);
        g.applyEquipment();
        g.hud.toast(msg, 6400);
        trackMetric(g, 'activities', 1);
        trackMetric(g, 'credits', res.credits);
        if (def.discipline === 'vtt') trackMetric(g, 'vtt', 1);
        if (def.discipline === 'skating' || def.discipline === 'speedriding') trackMetric(g, 'glisse', 1);
        if (def.discipline === 'vtt' || def.discipline === 'skating' || def.discipline === 'speedriding' || def.discipline === 'alpinism') {
          trackMetric(g, 'montagne', 1);
        }
        g.refreshMenu();
      } else if (e.type === 'failed') {
        run.status = 'failed';
        run.reason = e.reason ?? 'Échec';
        g.activityClearIn = 3.5;
        g.hud.toast(`Activité échouée : ${e.reason ?? 'échec'}`, 3200);
        g.refreshMenu();
      }
    }
}

export function onFlightLanded(at: { x: number; z: number }, g: Game) : void {
    const zone = g.features.landingAt(at.x, at.z);
    if (!zone) return;
    if (zone.summit) {
      g.progress.visit(zone.id);
      const before = g.progress.level();
      const s = g.progress.summit(zone.id);
      let msg = s.first ? `Sommet atteint en vol : ${zone.name} ! · +${s.xp} XP` : `Posé au sommet : ${zone.name}`;
      if (zone.unlockItem) {
        const it = itemById(zone.unlockItem);
        if (g.equip.grant(zone.unlockItem)) msg += ` · Équipement débloqué : ${it.name}`;
      }
      msg += levelUpText(g, before, announceUnlocks);
      g.applyEquipment();
      g.hud.toast(msg, 4800);
      trackMetric(g, 'summits', 1);
      g.refreshMenu();
    } else {
      g.hud.toast(`Posé : ${zone.name}`, 2200);
    }
}

export function startActivity(id: string, g: Game) : void {
    const def = g.activities.find((a) => a.id === id);
    if (!def) return;
    const req = ACTIVITY_LEVEL[def.id] ?? 0;
    if (req > 0 && g.progress.level() < req) {
      g.hud.toast(`Activité verrouillée : niveau ${req} requis pour « ${def.name} »`, 3200);
      g.refreshMenu();
      return;
    }
    g.runner.stop();
    g.activityClearIn = 0;
    g.liftSys.stop();
    g.hud.setLift(null);
    g.placeAt(def.discipline, def.site.x, def.site.z, def.site.yaw);
    g.applyEquipment();
    g.runner.start(def, g.dm.view(), g.dm.trickScore());
    g.featureViews.setActivity(def);
    g.featureViews.setNextGate(0);
    g.menu.close();
    g.phase = 'playing';
    g.hud.show();
    g.input.mouseActive = true;
    g.input.flush();
    g.wasLocked = false;
    g.applyCamera(g.settings.data.camera);
    g.requestLock();
    g.hud.toast(`Activité : ${def.name} — ${def.description}`, 4600);
}

export function stopActivity(g: Game) : void {
    g.runner.stop();
    g.activityClearIn = 0;
    g.featureViews.setActivity(null);
    g.hud.setActivity(null);
}
