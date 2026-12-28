import './style.css';
import './lot2.css';
import './map.css';
import './lot3.css';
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
  onMap: () => game?.openMap(),
  onDiscipline: () => game?.cycleDiscipline(),
  onInteract: () => game?.handleTouchInteract(),
  onOpenProgress: () => game?.openProgress(),
  onOpenSettings: () => game?.openSettings(),
  onSetDiscipline: (id) => game?.setDiscipline(id),
  onSelectWeather: (kind) => game?.selectWeather(kind),
  onSetTime: (minutes) => game?.setGameTime(minutes),
  onSettingQuality: (preset) => game?.setSettingQuality(preset),
  onSettingSensitivity: (value) => game?.setSettingSensitivity(value),
  onToggleSetting: (key) => game?.toggleSetting(key),
  onBuyUnlock: (id) => game?.buyUnlock(id),
  onResetSave: () => game?.resetSave(),
  onStartActivity: (id) => game?.startActivity(id),
  onSettingVolume: (key, value) => game?.setSettingVolume(key, value),
});

game = new Game(ui);

const debugHook = new URLSearchParams(window.location.search).get('debug') === '1';
if (import.meta.env.DEV || debugHook) {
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
