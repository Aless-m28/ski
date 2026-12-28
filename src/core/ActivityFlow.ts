import type { Game } from './Game';
import { itemById } from '../equipment/Equipment';
import type { ActivityEvent } from '../activities/Activities';

export function handleActivityEvents(events: ActivityEvent[], g: Game) : void {
    const run = g.runner.run;
    if (!run) return;
    for (const e of events) {
      if (e.type === 'gate') {
        g.featureViews.setNextGate(run.gateIndex);
        g.hud.toast(`Porte ${run.gateIndex}/${run.def.gates.length}`, 900);
      } else if (e.type === 'done') {
        const def = run.def;
        const isRecord = g.progress.submit(def.id, e.time ?? run.time, def.credits);
        g.activityClearIn = 4;
        let msg = `Activité réussie : ${def.name} (${(e.time ?? run.time).toFixed(1)} s) · +${def.credits} crédits${isRecord ? ' · Nouveau record !' : ''}`;
        if (def.unlockItem) {
          const it = itemById(def.unlockItem);
          if (g.equip.grant(def.unlockItem)) msg += ` · Équipement débloqué : ${it.name}`;
        }
        g.applyEquipment();
        g.hud.toast(msg, 4800);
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
      const first = g.progress.visit(zone.id);
      let msg = first ? `Sommet atteint en vol : ${zone.name} !` : `Posé au sommet : ${zone.name}`;
      if (zone.unlockItem) {
        const it = itemById(zone.unlockItem);
        if (g.equip.grant(zone.unlockItem)) msg += ` · Équipement débloqué : ${it.name}`;
      }
      g.applyEquipment();
      g.hud.toast(msg, 4600);
      g.refreshMenu();
    } else {
      g.hud.toast(`Posé : ${zone.name}`, 2200);
    }
}

export function startActivity(id: string, g: Game) : void {
    const def = g.activities.find((a) => a.id === id);
    if (!def) return;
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
