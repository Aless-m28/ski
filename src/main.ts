import './style.css';
import { Game } from './game/Game';
import { GameUI } from './ui/ui';

let game: Game | null = null;

const ui = new GameUI({
  onStart: () => game?.startRun(),
  onResume: () => game?.resumeGame(),
  onPauseRequest: () => game?.pauseGame(),
  onRestart: () => game?.restartRun(),
  onQuit: () => game?.quitToMenu(),
  onContinueFree: () => game?.continueFree(),
  onCamera: () => game?.cycleCamera(),
  onToggleSound: () => game?.toggleSound(),
  onJump: () => game?.handleTouchJump(),
  onRecover: () => game?.handleTouchRecover(),
  onJoystick: (x, y) => game?.handleJoystick(x, y),
});

game = new Game(ui);

if (import.meta.env.DEV) {
  (window as unknown as { __alpine?: { game: Game } }).__alpine = { game };
}

game.init().catch((error: unknown) => {
  console.error('[ALPINE] Échec du démarrage :', error);
  const message =
    error instanceof Error
      ? error.message
      : "Le navigateur n'a pas pu initialiser la scène 3D. Activez WebGL 2 ou essayez un autre navigateur.";
  ui.showFatal(message);
});
