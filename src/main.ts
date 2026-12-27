import './style.css';
import { Game } from './core/Game';

declare global {
  interface Window {
    __alpine?: Game;
  }
}

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('Canvas #game introuvable');

const game = new Game(canvas);
window.__alpine = game;

game.boot().catch((err: unknown) => {
  console.error(err);
  const text = document.getElementById('loading-text');
  if (text) text.textContent = `Erreur au démarrage : ${err instanceof Error ? err.message : String(err)}`;
});
