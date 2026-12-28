import { describe, expect, it } from 'vitest';
import {
  KEY_BINDINGS,
  applyDeadzone,
  axesFromJoystick,
  axesFromKeys,
  combineAxes,
  readGamepad,
  type GamepadLike,
} from '../src/game/input';

interface PadSpec {
  axes?: number[];
  buttons?: boolean[];
}

function pad(spec: PadSpec): GamepadLike {
  return {
    axes: spec.axes ?? [0, 0],
    buttons: (spec.buttons ?? []).map((pressed) => ({ pressed })),
  };
}

describe('Entrées — clavier, tactile, manette', () => {
  it('reconnaît ZQSD, WASD et les flèches', () => {
    expect(KEY_BINDINGS.forward).toEqual(expect.arrayContaining(['KeyW', 'KeyZ', 'ArrowUp']));
    expect(KEY_BINDINGS.left).toEqual(expect.arrayContaining(['KeyA', 'KeyQ', 'ArrowLeft']));
    expect(axesFromKeys(new Set(['KeyZ']))).toEqual({ steer: 0, forward: 1, brake: 0 });
    expect(axesFromKeys(new Set(['KeyQ', 'ArrowUp']))).toEqual({ steer: -1, forward: 1, brake: 0 });
    expect(axesFromKeys(new Set(['KeyD', 'KeyS']))).toEqual({ steer: 1, forward: 0, brake: 1 });
    expect(axesFromKeys(new Set(['ArrowRight', 'ArrowDown']))).toEqual({ steer: 1, forward: 0, brake: 1 });
    expect(axesFromKeys(new Set(['KeyW', 'KeyA']))).toEqual({ steer: -1, forward: 1, brake: 0 });
    expect(axesFromKeys(new Set(['KeyQ', 'KeyD']))).toEqual({ steer: 0, forward: 0, brake: 0 });
    expect(axesFromKeys(new Set())).toEqual({ steer: 0, forward: 0, brake: 0 });
  });

  it('applique une zone morte douce au joystick tactile', () => {
    expect(applyDeadzone(0, 0.2)).toBe(0);
    expect(applyDeadzone(0.15, 0.2)).toBe(0);
    expect(applyDeadzone(-0.15, 0.2)).toBe(0);
    expect(applyDeadzone(1, 0.2)).toBeCloseTo(1, 6);
    expect(applyDeadzone(0.6, 0.2)).toBeCloseTo(0.5, 6);
    expect(applyDeadzone(-0.6, 0.2)).toBeCloseTo(-0.5, 6);
    expect(applyDeadzone(3, 0.2)).toBe(1);
  });

  it('traduit le joystick : haut = élan, bas = frein, gauche/droite = virage', () => {
    expect(axesFromJoystick(0, -1)).toMatchObject({ steer: 0, forward: 1, brake: 0 });
    expect(axesFromJoystick(0, 1)).toMatchObject({ steer: 0, forward: 0, brake: 1 });
    expect(axesFromJoystick(1, 0)).toMatchObject({ steer: 1, forward: 0, brake: 0 });
    expect(axesFromJoystick(-0.05, 0.05)).toEqual({ steer: 0, forward: 0, brake: 0 });
    const diag = axesFromJoystick(0.75, -0.75);
    expect(diag.steer).toBeGreaterThan(0.6);
    expect(diag.forward).toBeGreaterThan(0.6);
    expect(diag.brake).toBe(0);
  });

  it('fusionne les sources sans dépasser les bornes', () => {
    const merged = combineAxes(
      { steer: 1, forward: 1, brake: 0 },
      { steer: 0.5, forward: 0.2, brake: 0.7 },
      { steer: -0.2, forward: 0, brake: 0.1 },
    );
    expect(merged.steer).toBe(1);
    expect(merged.forward).toBe(1);
    expect(merged.brake).toBe(0.7);
    expect(combineAxes({ steer: -1, forward: 0, brake: 0 }, { steer: -1, forward: 0, brake: 0 }).steer).toBe(-1);
  });

  it('mappe une manette standard (stick, croix, boutons)', () => {
    expect(readGamepad(null)).toMatchObject({
      axes: { steer: 0, forward: 0, brake: 0 },
      jump: false,
      reset: false,
      camera: false,
      pause: false,
    });
    const neutralDrift = readGamepad(pad({ axes: [0.08, -0.05] }));
    expect(neutralDrift.axes).toEqual({ steer: 0, forward: 0, brake: 0 });
    const push = readGamepad(pad({ axes: [0.8, -0.9], buttons: [true, false, true, true, false, false, false, false, false, true] }));
    expect(push.axes.steer).toBeGreaterThan(0.7);
    expect(push.axes.forward).toBeGreaterThan(0.85);
    expect(push.axes.brake).toBe(0);
    expect(push).toMatchObject({ jump: true, reset: true, camera: true, pause: true });
    // Croix directionnelle prioritaire sur le stick.
    const dpad = pad({ axes: [0.9, 0.9], buttons: [false, false, false, false, false, false, false, false, false, false, false, false, false, true, true, false] });
    expect(readGamepad(dpad).axes).toMatchObject({ steer: -1, forward: 0, brake: 1 });
  });
});
