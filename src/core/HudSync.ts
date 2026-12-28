import type { Game } from './Game';
import type { DisciplineChip } from '../ui/Hud';
import { DISCIPLINE_IDS } from '../disciplines/types';
import { DISCIPLINE_META } from '../equipment/Equipment';
import { DIFFICULTY_META, TRAIL_TYPE_LABEL } from '../world/Trails';
import { ZONE_LEVEL, type Totals } from '../progression/Progression';

/** Barre des disciplines : touche, etat (active / possible / bloquee) et equipement. */
export function updateDisciplineHud(g: Game): void {
  const chips: DisciplineChip[] = [];
  for (const id of DISCIPLINE_IDS) {
    const chk = g.dm.canSwitch(id);
    let blockedReason = chk.reason;
    if (chk.ok && chk.launch) {
      const req = ZONE_LEVEL[chk.launch.id] ?? 0;
      if (req > 0 && g.progress.level() < req) {
        chips.push({ id, key: g.settings.keyLabel(g.settings.data.keys[id]), name: DISCIPLINE_META[id].short, state: 'blocked', reason: `Niveau ${req} requis` });
        continue;
      }
    }
    chips.push({
      id,
      key: g.settings.keyLabel(g.settings.data.keys[id]),
      name: DISCIPLINE_META[id].short,
      state: id === g.dm.current ? 'current' : chk.ok ? 'ok' : 'blocked',
      reason: blockedReason,
    });
  }
  g.hud.setDisciplines(g.dm.current, chips, g.equip.equippedItem(g.dm.current).name);
}

/** Bandeau d'activite en cours (chrono, progression, record). */
export function updateActivityHud(g: Game): void {
  const run = g.runner.run;
  if (!run) {
    g.hud.setActivity(null);
    return;
  }
  const v = g.dm.view();
  const rec = g.progress.record(run.def.id);
  const recTxt = rec.bestTime > 0 ? `record ${rec.bestTime.toFixed(1)} s` : 'aucun record';
  if (run.status === 'running') {
    g.hud.setActivity({
      name: run.def.name,
      progress: g.runner.progressText(v, g.dm.trickScore()),
      info: `${run.time.toFixed(1)} s · ${recTxt} · +${run.def.credits} crédits`,
    });
  } else if (run.status === 'done') {
    g.hud.setActivity({
      name: `${run.def.name} — réussi !`,
      progress: `${run.finalTime.toFixed(1)} s`,
      info: `+${run.def.credits} crédits${run.reason ? ' · ' + run.reason : ''}`,
    });
  } else {
    g.hud.setActivity({ name: `${run.def.name} — échoué`, progress: run.reason || 'Échec', info: 'Relancez l’activité depuis le menu (Tab)' });
  }
}

/**
 * Piste sur laquelle se trouve le joueur : nom, couleur de difficulte, massif
 * et denivele restant (ou « Hors-piste »). Pendant une remontee : bandeau dedie.
 */
export function updateTrailHud(g: Game): void {
  const ride = g.liftSys.ride();
  const v = ride ? g.rideView : g.dm.view();
  const massif = g.hf.massifNameAt(v.pos.x, v.pos.z);
  if (ride) {
    g.currentTrail = null;
    g.hud.setTrail({ name: 'Remontée', color: '#38e8ff', info: `${ride.lift.name} · ${massif}` });
    return;
  }
  const hit = g.trails.trailAt(v.pos.x, v.pos.z, 1.5);
  if (!hit) {
    g.currentTrail = null;
    g.hud.setTrail({ name: 'Hors-piste', color: '#8b97a8', info: `${massif} · hors-piste balisé` });
    return;
  }
  const t = hit.trail;
  const meta = DIFFICULTY_META[t.difficulty];
  const remain = g.trails.remainDrop(hit);
  g.currentTrail = t;
  g.hud.setTrail({
    name: t.name,
    color: meta.color,
    dark: t.difficulty === 'yellow',
    info: `${massif} · ${meta.label} · ${TRAIL_TYPE_LABEL[t.type]} · ${Math.round(remain)} m restants`,
  });
}

/** Met a jour tout le menu (reglages, equipement, activites, pistes). */
export function refreshMenu(g: Game): void {
  g.menu.setState(g.settings.data.camera, g.settings.data.quality, g.settings.data.sensitivity, g.checkpoint?.name ?? null);
  g.menu.setSettings(g.settings);
  g.menu.setWeather(g.settings.data.weather, g.weather.snap.weather, g.weather.snap.hour);
  g.menu.setAudio(g.settings.data.audio);
  g.menu.setGuide(g.guide?.dest.id ?? null);
  g.menu.setSave(g.save.profiles(), g.save.activeId());
  g.menu.setPadStatus(g.padStatusText());
  g.menu.setEquipment(g.equip);
  const run = g.runner.run;
  g.menu.setActivities(g.activities, g.progress, run?.def.id ?? null, run?.status ?? null);
  g.menu.setTrails(g.trails.trails);
  g.menu.setLooks(g.progress);
  const totals: Totals = {
    trails: g.trails.trails.length,
    lifts: g.lifts.length,
    summits: g.features.landingZones.filter((z) => z.summit).length,
    activities: g.activities.length,
    records: g.activities.length,
  };
  const claimed = g.progress.claimCollectionRewards(totals);
  if (claimed.names.length > 0) {
    g.hud.toast(`Récompense de collection : ${claimed.names.join(', ')} · +${claimed.credits} crédits · +${claimed.xp} XP`, 5200);
  }
  g.menu.setProgress(g.progress, totals, g.activities, g.trails.trails);
}
