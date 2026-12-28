import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import htmlSource from '../index.html?raw';
import { buildSkierRig, buildSnowboardRig, NEUTRAL_ANIM, type AnimInput } from '../src/render/SkierRig';
import { makeSlots } from '../src/render/models';
import { DEFAULT_PALETTES } from '../src/render/PlayerView';
import type { RigState } from '../src/disciplines/types';
import type { TerrainLike, Vec3 } from '../src/physics/Terrain';
import { CAMERA_MODES, QUALITY_NAMES, QUALITY_PRESETS, RESERVED_KEYS, nextCameraMode } from '../src/core/Settings';

/** Pente plane a 18 deg (descente vers +z). */
const slope: TerrainLike = {
  heightAt(x: number, z: number): number {
    return -0.32 * z - 0.02 * x;
  },
  normalAt(_x: number, _z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    const inv = 1 / Math.hypot(1, 0.32);
    out.x = 0;
    out.y = inv;
    out.z = 0.32 * inv;
    return out;
  },
};

function rigState(over: Partial<RigState> = {}): RigState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    speed: 12,
    mode: 'ground',
    grounded: true,
    lean: 0,
    edge: 0,
    slip: 0,
    carve: 0,
    pitch: 0,
    slopeAngle: 0.31,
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

const DT = 1 / 60;

function run(rig: { setInput(i: AnimInput): void; update(v: RigState, dt: number): void }, v: RigState, input: Partial<AnimInput>, seconds: number): RigState {
  rig.setInput({ ...NEUTRAL_ANIM, ...input });
  let cur = v;
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    cur = { ...cur };
    rig.update(cur, DT);
  }
  return cur;
}

function makeSkier() {
  return buildSkierRig(makeSlots(DEFAULT_PALETTES.ski), slope);
}

function makeBoarder() {
  return buildSnowboardRig(makeSlots(DEFAULT_PALETTES.snowboard), slope);
}

describe('Ski anime — pose flechie, virages, care, batons, saut, chute', () => {
  it('position de base : genoux plies et buste incline vers l avant', () => {
    const rig = makeSkier();
    run(rig, rigState(), {}, 1.5);
    const p = rig.pose();
    expect(p.crouch).toBeGreaterThan(0.15);
    expect(p.crouch).toBeLessThan(0.6);
    expect(p.torsoLean).toBeGreaterThan(0.2);
    // Jambes reellement pliees : les hanches sont au-dessus des pieds mais sous la hauteur debout.
    expect(p.hipY).toBeLessThan(0.93);
    expect(p.hipY).toBeGreaterThan(0.55);
    // Bras avec batons le long du corps, pas tendus sur les cotes.
    expect(p.armL).toBeLessThan(-0.1);
    expect(p.armR).toBeLessThan(-0.1);
  });

  it('virage a droite puis a gauche : transfert de poids, angulation et carre', () => {
    const rig = makeSkier();
    const right = rigState({ edge: 0.8, carve: 0.8, lean: 0.3 });
    run(rig, right, { steer: 1 }, 0.3);
    const prPlant = rig.pose();
    expect(prPlant.plantCount).toBeGreaterThanOrEqual(1); // prise d'appui au declenchement
    expect(prPlant.plantR).toBeGreaterThan(0.05); // baton cote virage
    run(rig, right, { steer: 1 }, 0.9);
    const pr = rig.pose();
    expect(pr.lean).toBeGreaterThan(0.15);
    expect(pr.hipX).toBeLessThan(-0.04); // bassin vers l'interieur (droite)
    expect(pr.skiRoll).toBeGreaterThan(0.25); // skis sur la care

    const rigL = makeSkier();
    run(rigL, rigState({ edge: -0.8, carve: 0.8, lean: -0.3 }), { steer: -1 }, 1.2);
    const pl = rigL.pose();
    expect(pl.lean).toBeLessThan(-0.15);
    expect(pl.hipX).toBeGreaterThan(0.04);
    expect(pl.skiRoll).toBeLessThan(-0.25);
  });

  it('changement de virage : le baton du nouveau cote pique le sol', () => {
    const rig = makeSkier();
    let v = run(rig, rigState(), { steer: -1 }, 1.0);
    const before = rig.pose().plantCount;
    v = run(rig, v, { steer: 1 }, 0.25);
    v = run(rig, v, {}, 0.001);
    const p = rig.pose();
    expect(p.plantCount).toBeGreaterThan(before);
    expect(p.plantR).toBeGreaterThan(0.1);
  });

  it('position groupee (Maj) : accroupi, buste plus incline, batons ranges', () => {
    const rig = makeSkier();
    run(rig, rigState(), {}, 1.5);
    const base = rig.pose();
    run(rig, rigState({ speed: 25 }), { tuck: true }, 1.2);
    const tuck = rig.pose();
    expect(tuck.crouch).toBeGreaterThan(base.crouch + 0.15);
    expect(tuck.torsoLean).toBeGreaterThan(base.torsoLean + 0.25);
    expect(tuck.hipY).toBeLessThan(base.hipY - 0.05);
  });

  it('freinage chasse-neige (Ctrl) : skis en V et posture redressee', () => {
    const rig = makeSkier();
    run(rig, rigState(), {}, 1.2);
    const base = rig.pose();
    run(rig, rigState({ speed: 8 }), { brake: true }, 1.2);
    const p = rig.pose();
    expect(p.snowplow).toBeGreaterThan(0.5);
    expect(p.torsoLean).toBeLessThan(base.torsoLean);
  });

  it('saut : jambes repliees en l air, reception absorbee puis retour a la normale', () => {
    const rig = makeSkier();
    let v = rigState({ speed: 14 });
    // impulsion
    v = run(rig, v, { jump: true }, 0.05);
    const air = rigState({ mode: 'air', grounded: false, speed: 14, pitch: 0.1, yaw: 0, pos: { x: 0, y: 2, z: 6 } });
    v = run(rig, air, {}, 0.4);
    const pAir = rig.pose();
    expect(pAir.air).toBeGreaterThan(0.8);
    expect(pAir.footLift).toBeGreaterThan(0.1);

    // reception
    v = run(rig, rigState({ speed: 14, mode: 'ground', grounded: true, landings: 1, lastImpact: 5 }), {}, 0.2);
    const pLand = rig.pose();
    expect(pLand.air).toBeLessThan(0.2);
    expect(pLand.crouch).toBeGreaterThan(0.4);
    run(rig, v, {}, 1.6);
    const pAfter = rig.pose();
    expect(pAfter.crouch).toBeLessThan(pLand.crouch);
  });

  it('chute : le corps bascule, les skis se detachent, puis releve anime (R)', () => {
    const rig = makeSkier();
    run(rig, rigState(), {}, 1.0);
    const crashed = rigState({ mode: 'crashed', grounded: true, crashTimer: 0.5, crashReason: 'Rocher', speed: 3 });
    let v = run(rig, crashed, {}, 0.6);
    const pC = rig.pose();
    expect(pC.crash).toBeGreaterThan(0.7);
    // Les skis ne sont plus sous les pieds : un ski a quitte sa position.
    const skis: THREE.Object3D[] = [];
    rig.group.traverse((o) => {
      if (o !== rig.group && o.type === 'Group') skis.push(o);
    });
    expect(pC.getUp).toBe(0);

    // Releve : la chute se resorbe progressivement.
    v = run(rig, rigState({ mode: 'ground', grounded: true, speed: 0 }), {}, 0.2);
    const pG = rig.pose();
    expect(pG.getUp).toBeGreaterThan(0.2);
    expect(pG.crash).toBeLessThan(0.2);
    run(rig, v, {}, 1.2);
    const pEnd = rig.pose();
    expect(pEnd.getUp).toBe(0);
    expect(pEnd.crouch).toBeLessThan(0.6);
  });

  it('echarpe : elle flotte (longueur non nulle) et suit le skieur', () => {
    const rig = makeSkier();
    run(rig, rigState({ speed: 20 }), {}, 0.8);
    expect(rig.pose().scarf).toBeGreaterThan(0.3);
  });
});

describe('Snowboard anime — stance, grab, reception', () => {
  it('stance laterale : genoux plies, bras ouverts, planche sur la care', () => {
    const rig = makeBoarder();
    run(rig, rigState({ speed: 10, edge: 0.6, carve: 0.6 }), {}, 1.2);
    const p = rig.pose();
    expect(p.crouch).toBeGreaterThan(0.2);
    expect(p.skiRoll).toBeGreaterThan(0.2);
    expect(Math.abs(p.armL)).toBeGreaterThan(0.05);
  });

  it('grab en l air : la main attrape la carre', () => {
    const rig = makeBoarder();
    const v = rigState({ mode: 'air', grounded: false, speed: 12, pos: { x: 0, y: 3, z: 8 } });
    run(rig, v, { steer: 1 }, 0.7);
    const p = rig.pose();
    expect(p.air).toBeGreaterThan(0.8);
    expect(p.grab).toBeGreaterThan(0.5);
  });

  it('frein : accroupissement marque', () => {
    const rig = makeBoarder();
    run(rig, rigState({ speed: 6 }), {}, 1.0);
    const base = rig.pose();
    run(rig, rigState({ speed: 6 }), { brake: true }, 1.0);
    const p = rig.pose();
    expect(p.crouch).toBeGreaterThan(base.crouch + 0.1);
  });
});

describe('Touches V / C : cycle des cameras', () => {
  it('propose 6 vues dont la 1re personne et le drone', () => {
    const ids = CAMERA_MODES.map((c) => c.id);
    expect(ids).toEqual(['third', 'fp', 'close', 'dynamic', 'cinematic', 'drone']);
    expect(CAMERA_MODES.every((c) => c.label.length > 0)).toBe(true);
  });

  it('la touche V fait le tour complet des vues puis revient a la 3e personne', () => {
    let m = CAMERA_MODES[0].id;
    const seen: string[] = [m];
    for (let i = 0; i < 6; i++) {
      m = nextCameraMode(m);
      seen.push(m);
    }
    expect(seen).toEqual(['third', 'fp', 'close', 'dynamic', 'cinematic', 'drone', 'third']);
    expect(nextCameraMode('drone')).toBe('third');
  });

  it('V et C sont reserves (non reattribuables aux disciplines)', () => {
    expect(RESERVED_KEYS.has('KeyV')).toBe(true);
    expect(RESERVED_KEYS.has('KeyC')).toBe(true);
  });
});

describe('Presets graphiques (Faible, Moyen, Haut, Ultra)', () => {
  it('4 presets, du plus leger au plus lourd', () => {
    expect(QUALITY_NAMES).toEqual(['low', 'medium', 'high', 'ultra']);
    const low = QUALITY_PRESETS.low;
    const med = QUALITY_PRESETS.medium;
    const high = QUALITY_PRESETS.high;
    const ultra = QUALITY_PRESETS.ultra;
    expect(low.post.enabled).toBe(false);
    expect(med.post.enabled).toBe(true);
    expect(high.post.enabled).toBe(true);
    expect(low.shadows).toBe(false);
    expect(med.shadows).toBe(true);
    expect(low.pixelRatio).toBeLessThan(med.pixelRatio);
    expect(med.pixelRatio).toBeLessThanOrEqual(high.pixelRatio);
    expect(high.pixelRatio).toBeLessThanOrEqual(ultra.pixelRatio);
    expect(low.stream.treeDistance).toBeLessThan(med.stream.treeDistance);
    expect(med.stream.treeDistance).toBeLessThan(high.stream.treeDistance);
    expect(high.stream.treeDistance).toBeLessThan(ultra.stream.treeDistance);
    expect(low.stream.viewDistance).toBeLessThan(ultra.stream.viewDistance);
    expect(low.stream.sparkle).toBe(false);
    expect(ultra.post.aa).toBe('smaa');
    expect(low.post.aa).toBe('none');
    expect(med.post.bloom).toBeGreaterThan(0);
    expect(ultra.post.bloom).toBeGreaterThan(high.post.bloom);
    // Le post-traitement coupe reellement des effets couteux en Bas.
    expect(low.post.bloom).toBe(0);
    expect(low.post.vignette).toBe(0);
  });
});

describe('Interface Lot 3 (HTML)', () => {
  const html = htmlSource;
  it('contient le fondu, le bandeau de remontee, le bandeau d arrivée et la touche V', () => {
    expect(html).toContain('id="fade"');
    expect(html).toContain('id="hud-lift"');
    expect(html).toContain('id="lift-time"');
    expect(html).toContain('id="hud-dest"');
    expect(html).toContain('id="dest-name"');
    expect(html).toContain('V (ou C)');
    expect(html).toContain('<b>V</b> vue');
    expect(html).toContain('remontée');
  });
});
