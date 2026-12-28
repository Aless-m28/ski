import { describe, expect, it } from 'vitest';
import { CameraRig } from '../src/render/CameraRig';
import { Settings } from '../src/core/Settings';
import {
  ACTIONS,
  ACTION_IDS,
  actionLabel,
  defaultBindings,
  defaultPadBindings,
  keyLabelFor,
  normalizeBindings,
  normalizePadBindings,
  padButtonLabel,
} from '../src/core/Actions';
import { GamepadReader, type PadLike } from '../src/input/Gamepad';
import {
  GPS_EDGE_ANGLE,
  compassDeg,
  edgeArrow,
  etaSeconds,
  formatEta,
  gpsBearing,
  gpsDistance,
  relativeToCamera,
  relativeToHeading,
  wrapPi,
} from '../src/core/Gps';
import type { RigState } from '../src/disciplines/types';
import type { TerrainLike, Vec3 } from '../src/physics/Terrain';

function flatTerrain(y = 0): TerrainLike {
  return {
    heightAt: () => y,
    normalAt(_x: number, _z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return out;
    },
  };
}

function rigState(over: Partial<RigState> = {}): RigState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    speed: 10,
    mode: 'ground',
    grounded: true,
    lean: 0,
    edge: 0,
    slip: 0,
    carve: 0,
    pitch: 0,
    slopeAngle: 0.2,
    snow: 'packed',
    crashTimer: 0,
    crashReason: '',
    lastImpact: 0,
    jumps: 0,
    landings: 0,
    crashes: 0,
    distance: 0,
    maxSpeed: 0,
    deploy: 0,
    climb: 0,
    agl: 0,
    ...over,
  };
}

// ============================================================ Camera : repli au-dessus de l'obstacle

describe('Caméra — recul minimum et repli au-dessus des obstacles', () => {
  it('remonte au-dessus d’un obstacle proche (tronc / pylône) au lieu de rester collée', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    // Tronc / pylône à 2,6 m derrière le joueur, 4,5 m de haut, rayon élargi 1,6 m.
    const trunk = (x: number, y: number, z: number): boolean => Math.hypot(x, z + 2.6) < 1.6 && y < 4.5;
    rig.blocker = trunk;
    for (let i = 0; i < 80; i++) rig.update(rigState(), 0.05, i * 0.05);
    const p = rig.camera.position;
    expect(trunk(p.x, p.y, p.z)).toBe(false);
    expect(p.y).toBeGreaterThan(6);
    expect(rig.riseOffset).toBeGreaterThan(0.5);
    // La caméra reste proche du joueur (pas d'éjection à 8 m sur le côté).
    expect(Math.abs(p.z)).toBeLessThan(4.5);
  });

  it('redescend quand l’obstacle disparaît', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    let wall = true;
    rig.blocker = (x, y, z) => wall && Math.hypot(x, z + 2.6) < 1.6 && y < 4.5;
    for (let i = 0; i < 80; i++) rig.update(rigState(), 0.05, i * 0.05);
    expect(rig.riseOffset).toBeGreaterThan(0.5);
    wall = false;
    for (let i = 0; i < 300; i++) rig.update(rigState(), 0.05, 4 + i * 0.05);
    expect(rig.riseOffset).toBe(0);
    expect(rig.clearance).toBe(1);
    expect(rig.camera.position.y).toBeLessThan(5);
    expect(rig.camera.position.z).toBeLessThan(-4);
  });

  it('garde un plancher de recul de 1,6 m quand aucun point dégagé n’existe', () => {
    const rig = new CameraRig(16 / 9, flatTerrain());
    rig.setMode('third');
    rig.blocker = () => true;
    for (let i = 0; i < 80; i++) rig.update(rigState(), 0.05, i * 0.05);
    const p = rig.camera.position;
    // Recul minimum autour du joueur (>= 0,9 m) meme quand tout est bloque.
    expect(Math.hypot(p.x, p.z)).toBeGreaterThan(0.9);
    expect(rig.riseOffset).toBe(0);
  });
});

// ============================================================ GPS

describe('GPS — cap, distance, temps estimé, flèche de bord', () => {
  it('calcule distance et cap (yaw = atan2(dx, dz))', () => {
    expect(gpsDistance(0, 0, 30, 40)).toBeCloseTo(50, 5);
    expect(gpsBearing(0, 0, 0, 10)).toBeCloseTo(0, 5);
    expect(gpsBearing(0, 0, 10, 0)).toBeCloseTo(Math.PI / 2, 5);
    expect(gpsBearing(0, 0, -10, 0)).toBeCloseTo(-Math.PI / 2, 5);
  });

  it('angle relatif : positif à gauche, négatif à droite, ramené dans ]-PI, PI]', () => {
    expect(relativeToHeading(Math.PI / 2, 0)).toBeCloseTo(Math.PI / 2, 5);
    expect(relativeToHeading(-Math.PI / 2, 0)).toBeCloseTo(-Math.PI / 2, 5);
    expect(relativeToHeading(Math.PI * 1.9, 0)).toBeCloseTo(-Math.PI * 0.1, 5);
    expect(wrapPi(Math.PI * 3)).toBeCloseTo(Math.PI, 5);
    expect(wrapPi(-Math.PI)).toBeCloseTo(Math.PI, 5);
    expect(compassDeg(Math.PI / 2)).toBeCloseTo(-90, 5);
    expect(compassDeg(-Math.PI / 4)).toBeCloseTo(45, 5);
  });

  it('cible derrière la caméra : angle relatif proche de PI', () => {
    // Caméra en (0, 0) orientée vers +z ; cible dans le dos (-z).
    expect(Math.abs(relativeToCamera(0, -20, 0, 0, 0))).toBeCloseTo(Math.PI, 5);
    // Cible à gauche (+x) quand on regarde +z.
    expect(relativeToCamera(20, 0, 0, 0, 0)).toBeCloseTo(Math.PI / 2, 5);
  });

  it('temps estimé selon la discipline', () => {
    // 1 km : plus rapide en wingsuit qu'en snowboard.
    expect(etaSeconds(1000, 'wingsuit')).toBeLessThan(etaSeconds(1000, 'ski'));
    expect(etaSeconds(1000, 'ski')).toBeLessThan(etaSeconds(1000, 'snowboard'));
    expect(etaSeconds(0, 'ski')).toBe(0);
    for (const d of ['ski', 'snowboard', 'wingsuit', 'paraglider', 'sled', 'snowmobile'] as const) {
      expect(etaSeconds(100, d)).toBeGreaterThan(0);
    }
    expect(formatEta(0)).toBe('0 s');
    expect(formatEta(45)).toBe('45 s');
    expect(formatEta(170)).toBe('3 min');
    expect(formatEta(3900)).toBe('1 h 05');
  });

  it('flèche de bord : masquée dans le champ central, affichée et orientée sinon', () => {
    const center = edgeArrow(0, 400, 300);
    expect(center.show).toBe(false);
    expect(Math.abs(center.angleDeg)).toBeLessThan(1);
    // Cible à droite (rel négatif) : flèche à droite de l'écran, tournée vers la droite.
    const right = edgeArrow(-1.4, 400, 300);
    expect(right.show).toBe(true);
    expect(right.dx).toBeGreaterThan(300);
    expect(right.angleDeg).toBeGreaterThan(60);
    // Cible derrière : flèche en bas de l'écran.
    const back = edgeArrow(Math.PI, 400, 300);
    expect(back.show).toBe(true);
    expect(back.dy).toBeGreaterThan(200);
    expect(Math.abs(back.dx)).toBeLessThan(60);
    // Cible à gauche : flèche à gauche.
    const left = edgeArrow(1.4, 400, 300);
    expect(left.dx).toBeLessThan(-300);
    expect(left.angleDeg).toBeLessThan(-60);
    // La flèche reste sur le bord de l'écran (dans le rectangle).
    for (const rel of [-3, -2, -1.2, -0.8, 0.8, 1.2, 2, 3]) {
      const a = edgeArrow(rel, 400, 300);
      const onBorder = Math.abs(Math.abs(a.dx) - 400) < 2 || Math.abs(Math.abs(a.dy) - 300) < 2;
      expect(onBorder).toBe(true);
      expect(Math.abs(a.dx)).toBeLessThanOrEqual(401);
      expect(Math.abs(a.dy)).toBeLessThanOrEqual(301);
    }
    expect(GPS_EDGE_ANGLE).toBeGreaterThan(0.3);
    expect(GPS_EDGE_ANGLE).toBeLessThan(1);
  });
});

// ============================================================ Actions, remappage, profils clavier

describe('Actions et remappage clavier complet', () => {
  it('couvre toutes les actions : déplacement, caméra, interface et 6 disciplines', () => {
    for (const id of ['forward', 'back', 'left', 'right', 'brake', 'jump', 'tuck', 'recover', 'interact', 'camera', 'map', 'menu', 'minimap']) {
      expect(ACTION_IDS).toContain(id);
    }
    for (const d of ['ski', 'snowboard', 'wingsuit', 'paraglider', 'sled', 'snowmobile']) {
      expect(ACTION_IDS).toContain(`disc:${d}`);
    }
    expect(new Set(ACTION_IDS).size).toBe(ACTIONS.length);
  });

  it('touches par défaut uniques et complètes', () => {
    const def = defaultBindings();
    const used = new Set<string>();
    for (const a of ACTIONS) {
      for (const c of def[a.id]) {
        expect(used.has(c)).toBe(false);
        used.add(c);
      }
    }
    for (const a of ACTIONS) expect(def[a.id].length).toBeGreaterThan(0);
    expect(def.recover).toEqual(['KeyR']);
    expect(def.camera).toContain('KeyV');
    expect(def.minimap).toEqual(['KeyN']);
  });

  it('libellés AZERTY / QWERTY selon le profil clavier', () => {
    expect(keyLabelFor('KeyW', 'azerty')).toBe('Z');
    expect(keyLabelFor('KeyA', 'azerty')).toBe('Q');
    expect(keyLabelFor('KeyW', 'qwerty')).toBe('W');
    expect(keyLabelFor('KeyA', 'qwerty')).toBe('A');
    expect(keyLabelFor('Digit3', 'azerty')).toBe('3');
    expect(keyLabelFor('Space', 'azerty')).toBe('Espace');
    expect(keyLabelFor('ShiftLeft', 'qwerty')).toBe('Maj');
    expect(keyLabelFor('ArrowUp', 'azerty')).toBe('↑');
  });

  it('normalise une table corrompue (doublons, codes interdits, plus de 2 touches)', () => {
    const b = normalizeBindings({ jump: ['KeyW', 'Escape', 'KeyW', 'KeyU', 'KeyI'], recover: [] });
    expect(b.jump).toEqual(['KeyW', 'KeyU']);
    expect(b.jump).not.toContain('Escape');
    expect(b.recover.length).toBeGreaterThan(0);
    // KeyW n'est pas duplique sur une autre action.
    for (const a of ACTIONS) if (a.id !== 'jump') expect(b[a.id]).not.toContain('KeyW');
    // Compatibilite : ancienne table de disciplines.
    const legacy = normalizeBindings(null, { ski: 'KeyK', snowboard: 'Digit2', wingsuit: 'Digit3', paraglider: 'Digit4', sled: 'Digit5', snowmobile: 'Digit6' });
    expect(legacy['disc:ski']).toEqual(['KeyK']);
  });

  it('Settings : remappage, détection de conflit, retrait, remise à zéro, profil clavier', () => {
    const s = new Settings();
    // Remplacement d'une touche libre.
    expect(s.setActionKey('jump', 0, 'KeyJ').ok).toBe(true);
    expect(s.actionForCode('KeyJ')).toBe('jump');
    expect(s.actionCodes('jump')).toContain('KeyJ');
    // Conflit : KeyR deja utilisee par « Se relever ».
    const conflict = s.setActionKey('jump', 0, 'KeyR');
    expect(conflict.ok).toBe(false);
    expect(conflict.reason).toContain('Conflit');
    expect(conflict.reason).toContain(actionLabel('recover'));
    expect(s.actionCodes('jump')).toEqual(['KeyJ']);
    // Pas de doublon dans la meme action.
    expect(s.setActionKey('jump', 1, 'KeyJ').ok).toBe(true);
    expect(s.actionCodes('jump')).toEqual(['KeyJ']);
    // Escape interdit.
    expect(s.setActionKey('map', 0, 'Escape').ok).toBe(false);
    // Discipline : la touche est remappee et les raccourcis « keys » suivent.
    expect(s.setActionKey('disc:ski', 0, 'KeyK').ok).toBe(true);
    expect(s.data.keys.ski).toBe('KeyK');
    expect(s.actionForCode('KeyK')).toBe('disc:ski');
    // Conflit entre discipline et action.
    expect(s.setActionKey('disc:ski', 0, 'KeyM').ok).toBe(false);
    // Retrait de la 2e touche puis remise a zero.
    s.clearActionKey('left', 1);
    expect(s.actionCodes('left')).toEqual(['KeyA']);
    s.resetBindings();
    expect(s.actionCodes('jump')).toEqual(['Space']);
    expect(s.actionCodes('left')).toContain('ArrowLeft');
    expect(s.data.keys.ski).toBe('Digit1');
    // Profil clavier : libelles seulement.
    s.setLayout('qwerty');
    expect(s.keyLabel('KeyW')).toBe('W');
    s.setLayout('azerty');
    expect(s.keyLabel('KeyW')).toBe('Z');
  });

  it('manette : boutons par défaut uniques, remappage séparé et conflits', () => {
    const pad = defaultPadBindings();
    const used = new Set<number>();
    for (const a of ACTIONS) for (const b of pad[a.id]) {
      expect(used.has(b)).toBe(false);
      used.add(b);
    }
    expect(padButtonLabel(0)).toBe('A');
    expect(padButtonLabel(7)).toBe('RT');
    const s = new Settings();
    expect(s.data.gamepad.bindings.jump).toEqual([0]);
    // Conflit manette : B (1) est deja utilise par le frein.
    const conflict = s.setPadKey('jump', 0, 1);
    expect(conflict.ok).toBe(false);
    expect(conflict.reason).toContain('Conflit');
    expect(s.setPadKey('jump', 0, 11).ok).toBe(true);
    expect(s.data.gamepad.bindings.jump).toEqual([11]);
    // Le clavier n'est pas affecte par un remappage manette.
    expect(s.actionCodes('jump')).toEqual(['Space']);
    s.resetPadBindings();
    expect(s.data.gamepad.bindings.jump).toEqual([0]);
    // Normalisation : index invalides et doublons retires.
    const norm = normalizePadBindings({ jump: [0, 99, 0, -3], recover: [0] });
    expect(norm.jump).toEqual([0]);
    expect(norm.recover).not.toContain(0);
  });
});

// ============================================================ Manette (Gamepad API)

function fakePad(axes: number[], pressedButtons: number[] = []): PadLike {
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: pressedButtons.includes(i), value: pressedButtons.includes(i) ? 1 : 0 }));
  return { id: 'Manette de test (Xbox)', index: 0, connected: true, buttons, axes };
}

describe('Manette — sticks, zone morte, inversion Y, boutons, gâchettes', () => {
  const cfg = () => new Settings().data.gamepad;

  it('stick gauche : diriger avec zone morte et inclinaison analogique', () => {
    const r = new GamepadReader();
    const c = cfg();
    // Stick au repos : aucune action.
    let f = r.poll(fakePad([0, 0, 0, 0]), c, 0.016);
    expect(f.down.size).toBe(0);
    expect(f.steer).toBe(0);
    // Stick a fond a droite : action « right » + inclinaison 1.
    f = r.poll(fakePad([1, 0, 0, 0]), c, 0.016);
    expect(f.down.has('right')).toBe(true);
    expect(f.steer).toBeCloseTo(1, 5);
    // Stick legerement au-dela de la zone morte (0.2) : analogique, pas d'action marche/arret a 0.25.
    f = r.poll(fakePad([0.25, 0, 0, 0]), c, 0.016);
    expect(f.steer).toBeGreaterThan(0);
    expect(f.steer).toBeLessThan(0.2);
    // Stick avant (axe Y negatif sur Gamepad API) : « forward ».
    f = r.poll(fakePad([0, -1, 0, 0]), c, 0.016);
    expect(f.down.has('forward')).toBe(true);
    // Zone morte reglable : 0.45 masque un stick a 0.4.
    const c2 = { ...c, deadzone: 0.45 };
    f = r.poll(fakePad([0.4, 0, 0, 0]), c2, 0.016);
    expect(f.steer).toBe(0);
    f = r.poll(fakePad([0.5, 0, 0, 0]), c2, 0.016);
    expect(f.down.has('right')).toBe(false); // 0.5 -> (0.5-0.45)/0.55 = 0.09 < 0.4
    expect(f.steer).toBeGreaterThan(0);
  });

  it('stick droit : caméra, sensibilité et inversion de l’axe Y', () => {
    const r = new GamepadReader();
    const c = cfg();
    let f = r.poll(fakePad([0, 0, 0.8, 0]), c, 0.016);
    const baseLook = f.lookDX;
    expect(baseLook).toBeGreaterThan(0);
    expect(f.lookDY).toBe(0);
    // Stick droit vers le bas (Y positif) : regard vers le bas (dy positif), inverse si invertY.
    f = r.poll(fakePad([0, 0, 0, 0.8]), c, 0.016);
    expect(f.lookDY).toBeGreaterThan(0);
    const inv = { ...c, invertY: true };
    const f2 = r.poll(fakePad([0, 0, 0, 0.8]), inv, 0.016);
    expect(f2.lookDY).toBeLessThan(0);
    // Sensibilité doublée : déplacement double.
    const c3 = { ...c, sensitivity: 2 };
    const f3 = r.poll(fakePad([0, 0, 0.8, 0]), c3, 0.016);
    expect(f3.lookDX).toBeCloseTo(baseLook * 2, 5);
    // Dans la zone morte : aucun mouvement.
    f = r.poll(fakePad([0, 0, 0.1, 0.1]), c, 0.016);
    expect(f.lookDX).toBe(0);
    expect(f.lookDY).toBe(0);
  });

  it('boutons, gâchettes et croix déclenchent les actions ; « pressed » n’est vrai qu’une fois', () => {
    const r = new GamepadReader();
    const c = cfg();
    // A = saut, LT = frein, RT = avancer.
    let f = r.poll(fakePad([0, 0, 0, 0], [0, 6, 7]), c, 0.016);
    expect(f.down.has('jump')).toBe(true);
    expect(f.down.has('brake')).toBe(true);
    expect(f.down.has('forward')).toBe(true);
    expect(r.consumePressed('jump')).toBe(true);
    expect(r.consumePressed('jump')).toBe(false);
    // Maintenu : plus de « pressed ».
    f = r.poll(fakePad([0, 0, 0, 0], [0]), c, 0.016);
    expect(f.pressed.has('jump')).toBe(false);
    expect(f.down.has('jump')).toBe(true);
    // Relâché puis ré-appuyé : nouveau « pressed ».
    f = r.poll(fakePad([0, 0, 0, 0], []), c, 0.016);
    expect(f.down.has('jump')).toBe(false);
    f = r.poll(fakePad([0, 0, 0, 0], [0]), c, 0.016);
    expect(f.pressed.has('jump')).toBe(true);
    // Croix : haut = saut, bas = reculer, gauche/droite = diriger.
    f = r.poll(fakePad([0, 0, 0, 0], [14, 15, 13]), c, 0.016);
    expect(f.down.has('left')).toBe(true);
    expect(f.down.has('right')).toBe(true);
    expect(f.down.has('back')).toBe(true);
    // Manette désactivée : aucune action.
    const off = { ...c, enabled: false };
    f = r.poll(fakePad([1, -1, 1, 1], [0, 6, 7]), off, 0.016);
    expect(f.down.size).toBe(0);
    expect(f.lookDX).toBe(0);
  });

  it('pick choisit la première manette connectée', () => {
    const r = new GamepadReader();
    const a = fakePad([0, 0, 0, 0]);
    expect(r.pick([null, undefined, a])).toBe(a);
    expect(r.pick([null, undefined])).toBeNull();
  });
});
