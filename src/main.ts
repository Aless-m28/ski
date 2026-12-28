import './style.css';
import './style-lot6.css';
import './style-lot8.css';
import { Game } from './core/Game';
import { SaveStore } from './progression/SaveStore';

declare global {
  interface Window {
    __alpine?: Game;
    __alpineSave?: SaveStore;
  }
}

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('Canvas #game introuvable');

/** Demarrage : profils + sauvegarde (IndexedDB / localStorage) puis le jeu. */
async function start(): Promise<void> {
  const save = await SaveStore.open();
  await save.init();
  window.__alpineSave = save;
  const game = new Game(canvas as HTMLCanvasElement, save);
  window.__alpine = game;
  await game.boot();
}

start().catch((err: unknown) => {
  console.error(err);
  const text = document.getElementById('loading-text');
  if (text) text.textContent = `Erreur au démarrage : ${err instanceof Error ? err.message : String(err)}`;
});
