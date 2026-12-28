import type { Game } from './Game';
import type { ObjectiveMetric } from '../progression/Progression';
import { resolveLook } from '../character/Look';

/** Texte de gain de niveau / deblocages (a ajouter aux toasts de recompense). */
export function levelUpText(g: Game, before: number, unlocks: (from: number, to: number) => string): string {
  const to = g.progress.level();
  if (to <= before) return '';
  return ` · Niveau ${to} atteint !` + unlocks(before, to);
}

/** Avance les objectifs journaliers / hebdomadaires actifs et annonce ceux qui sont termines. */
export function trackMetric(g: Game, metric: ObjectiveMetric, amount: number, now: Date = new Date()): void {
  if (amount <= 0) return;
  const res = g.progress.track(metric, amount, now);
  if (res.completed.length === 0) return;
  const label = res.completed.map((d) => `« ${d.name} » (+${d.rewardCredits} crédits, +${d.rewardXp} XP)`).join(' · ');
  g.hud.toast(`Objectif réussi : ${label}`, 4600);
  g.refreshMenu();
}

/** Applique l'apparence equipee au personnage en jeu et a l'apercu du menu. */
export function applyLook(g: Game): void {
  const style = resolveLook(g.progress.lookEquipped());
  g.player.setLook(style);
}
