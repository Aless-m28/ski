import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/world/Heightfield';
import { buildWorldFeatures } from '../src/world/WorldFeatures';
import * as THREE from 'three';
import { buildLifts, LiftSystem, type LiftDef } from '../src/world/Lifts';
import { LiftViews } from '../src/render/LiftViews';

const hf = new Heightfield();
const spawn = hf.findSpawn();
const features = buildWorldFeatures(hf, spawn);
const lifts = buildLifts(hf, spawn);

const DT = 1 / 60;

function drive(sys: LiftSystem, untilArrival = 20 * 60): { arrived: boolean; steps: number } {
  let steps = 0;
  const n = Math.round(untilArrival / DT);
  for (let i = 0; i < n; i++) {
    steps++;
    if (sys.step(DT)) return { arrived: true, steps };
  }
  return { arrived: false, steps };
}

describe('Remontees mecaniques — definitions', () => {
  it('propose au moins 6 remontees et 5 types differents', () => {
    expect(lifts.length).toBeGreaterThanOrEqual(6);
    const kinds = new Set(lifts.map((l) => l.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(5);
    for (const k of ['gondola', 'cablecar', 'chairlift', 'drag', 'carpet', 'funicular']) {
      expect(kinds.has(k as never), `type ${k}`).toBe(true);
    }
    expect(new Set(lifts.map((l) => l.id)).size).toBe(lifts.length);
    for (const l of lifts) {
      expect(l.name.length).toBeGreaterThan(3);
      expect(l.bottomName.length).toBeGreaterThan(3);
      expect(l.topName.length).toBeGreaterThan(3);
    }
  });

  it('la construction est deterministe', () => {
    const again = buildLifts(hf, spawn);
    expect(again.length).toBe(lifts.length);
    for (let i = 0; i < lifts.length; i++) {
      expect(again[i].bottom).toEqual(lifts[i].bottom);
      expect(again[i].top).toEqual(lifts[i].top);
      expect(again[i].length).toBe(lifts[i].length);
    }
  });

  it('chaque gare est posee sur le terrain et la remontee monte', () => {
    for (const l of lifts) {
      expect(Math.abs(l.bottom.y - hf.heightAt(l.bottom.x, l.bottom.z))).toBeLessThan(0.5);
      expect(Math.abs(l.top.y - hf.heightAt(l.top.x, l.top.z))).toBeLessThan(0.5);
      expect(l.rise).toBeGreaterThan(0);
      if (l.kind === 'carpet') expect(l.rise).toBeGreaterThan(2);
      else expect(l.rise).toBeGreaterThan(60);
      expect(l.top.y).toBeGreaterThan(l.bottom.y);
      expect(l.length).toBeGreaterThan(40);
      expect(Math.hypot(l.top.x - l.bottom.x, l.top.z - l.bottom.z)).toBeCloseTo(l.length, 3);
    }
  });

  it('les gares sont sur des pentes raisonnables', () => {
    for (const l of lifts) {
      const bs = (hf.slopeAngle(l.bottom.x, l.bottom.z) * 180) / Math.PI;
      const ts = (hf.slopeAngle(l.top.x, l.top.z) * 180) / Math.PI;
      expect(bs, `${l.id} gare aval`).toBeLessThanOrEqual(31);
      expect(ts, `${l.id} gare amont`).toBeLessThanOrEqual(37);
    }
  });

  it('la ligne suit le terrain sans saut de falaise', () => {
    for (const l of lifts) {
      expect(l.path.length).toBe(40);
      for (let i = 0; i < l.path.length; i++) {
        const p = l.path[i];
        expect(Math.abs(p.y - hf.heightAt(p.x, p.z))).toBeLessThan(0.01);
        if (i > 0) {
          const a = l.path[i - 1];
          expect(a.y - p.y, `${l.id} chute au point ${i}`).toBeLessThan(6);
        }
      }
      expect(l.corridor.length).toBe(l.path.length);
    }
  });

  it('a des vitesses et des temps de trajet realistes', () => {
    for (const l of lifts) {
      expect(l.speed).toBeGreaterThanOrEqual(1);
      expect(l.speed).toBeLessThanOrEqual(10);
      expect(l.travelTime).toBeCloseTo(l.length / l.speed, 6);
      expect(l.travelTime).toBeGreaterThanOrEqual(20);
      expect(l.travelTime).toBeLessThanOrEqual(15 * 60);
    }
  });

  it('les gares sont proches du depart ou d un site existant, et espacees entre elles', () => {
    const sites: { x: number; z: number }[] = [
      { x: spawn.x, z: spawn.z },
      ...features.launchSites,
      ...features.landingZones,
      ...features.areas,
      ...features.tracks.flatMap((t) => t.points),
    ];
    for (const l of lifts) {
      const d = Math.min(...sites.map((s) => Math.hypot(s.x - l.bottom.x, s.z - l.bottom.z)));
      expect(d, `${l.id} gare aval accessible`).toBeLessThanOrEqual(350);
    }
    const stations: { id: string; x: number; z: number }[] = [];
    for (const l of lifts) {
      stations.push({ id: `${l.id}:bas`, x: l.bottom.x, z: l.bottom.z }, { id: `${l.id}:haut`, x: l.top.x, z: l.top.z });
    }
    for (let i = 0; i < stations.length; i++) {
      for (let j = i + 1; j < stations.length; j++) {
        const d = Math.hypot(stations[i].x - stations[j].x, stations[i].z - stations[j].z);
        expect(d, `${stations[i].id} / ${stations[j].id}`).toBeGreaterThanOrEqual(60);
      }
    }
  });

  it('pylones : presents sur les remontees aeriennes, absents sur tapis et funiculaire', () => {
    for (const l of lifts) {
      if (l.kind === 'carpet' || l.kind === 'funicular' || l.kind === 'cablecar') {
        expect(l.towers.length, l.id).toBe(0);
      } else {
        expect(l.towers.length, l.id).toBeGreaterThan(0);
        for (const t of l.towers) {
          expect(t.topY).toBeGreaterThan(t.baseY + 3);
        }
      }
    }
  });
});

describe('LiftSystem — embarquement et trajet', () => {
  it('trouve la gare la plus proche et rien au loin', () => {
    const sys = new LiftSystem(lifts);
    for (const l of lifts.slice(0, 3)) {
      const near = sys.nearest(l.bottom.x + 2, l.bottom.z - 1.5, 20);
      expect(near).not.toBeNull();
      expect(near!.lift.id).toBe(l.id);
      expect(near!.side).toBe('bottom');
      const top = sys.nearest(l.top.x - 1, l.top.z + 2, 20);
      expect(top!.lift.id).toBe(l.id);
      expect(top!.side).toBe('top');
    }
    expect(sys.nearest(spawn.x, spawn.z, 5)).toBeNull();
    expect(sys.ride()).toBeNull();
  });

  it('monte de la gare aval a la gare amont avec un temps restant qui decroit', () => {
    for (const l of lifts) {
      const sys = new LiftSystem(lifts);
      sys.start(l, 'bottom');
      const r0 = sys.ride()!;
      expect(r0.s).toBe(0);
      expect(r0.remaining).toBeCloseTo(l.travelTime, 6);
      expect(Math.hypot(r0.x - l.bottom.x, r0.z - l.bottom.z)).toBeLessThan(1);
      const dyaw = Math.abs(Math.atan2(Math.sin(r0.yaw - l.bottom.yaw), Math.cos(r0.yaw - l.bottom.yaw)));
      expect(dyaw).toBeLessThan(0.2);

      const y0 = r0.y;
      let last = r0.remaining;
      let arrived = false;
      let steps = 0;
      let maxY = y0;
      while (!arrived && steps < 20 * 60 * 60) {
        arrived = sys.step(DT);
        steps++;
        const r = sys.ride()!;
        expect(r.remaining).toBeLessThanOrEqual(last + 1e-9);
        last = r.remaining;
        maxY = Math.max(maxY, r.y);
      }
      expect(arrived).toBe(true);
      expect(steps * DT).toBeGreaterThan(l.travelTime - 0.5);
      expect(steps * DT).toBeLessThan(l.travelTime + 0.5);
      const r = sys.ride()!;
      expect(r.s).toBe(1);
      expect(r.remaining).toBe(0);
      expect(Math.hypot(r.x - l.top.x, r.z - l.top.z)).toBeLessThan(1);
      expect(Math.abs(r.y - l.top.y)).toBeLessThan(1);
      expect(maxY).toBeGreaterThan(y0);
      // la ligne ne redescend jamais sous la hauteur de depart
      expect(r.y).toBeGreaterThanOrEqual(y0 - 0.01);
      // la position reste sur le terrain
      expect(Math.abs(r.y - hf.heightAt(r.x, r.z))).toBeLessThan(1);
      // une fois arrive, step ne signale plus d'arrivee
      expect(sys.step(DT)).toBe(false);
      sys.stop();
      expect(sys.ride()).toBeNull();
    }
  });

  it('redescend quand on embarque a la gare amont', () => {
    const l = lifts[0];
    const sys = new LiftSystem(lifts);
    sys.start(l, 'top');
    const r0 = sys.ride()!;
    expect(Math.hypot(r0.x - l.top.x, r0.z - l.top.z)).toBeLessThan(1);
    const res = drive(sys);
    expect(res.arrived).toBe(true);
    const r = sys.ride()!;
    expect(Math.hypot(r.x - l.bottom.x, r.z - l.bottom.z)).toBeLessThan(1);
    const toward = Math.atan2(l.bottom.x - l.top.x, l.bottom.z - l.top.z);
    expect(Math.cos(r.yaw - toward)).toBeGreaterThan(0.95);
    expect(sys.rideTime(l, 'top')).toBeCloseTo(l.travelTime, 6);
  });

  it('le funiculaire et le tapis restent aussi utilisables', () => {
    for (const kind of ['funicular', 'carpet', 'drag'] as const) {
      const l = lifts.find((x: LiftDef) => x.kind === kind)!;
      const sys = new LiftSystem(lifts);
      sys.start(l, 'bottom');
      const res = drive(sys);
      expect(res.arrived, kind).toBe(true);
      expect(Math.hypot(sys.ride()!.x - l.top.x, sys.ride()!.z - l.top.z)).toBeLessThan(1);
    }
  });
});

describe('LiftViews — vues 3D', () => {
  it('construit gares, pylones, cables et porteurs, et les porteurs avancent', () => {
    const scene = new THREE.Scene();
    const views = new LiftViews(scene, hf, lifts);
    expect(views.stationCount).toBe(lifts.length * 2);
    const group = views.group;
    expect(group.children.length).toBe(lifts.length);
    let meshes = 0;
    let lines = 0;
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes++;
      if ((o as THREE.Line).isLine) lines++;
    });
    expect(meshes).toBeGreaterThan(200);
    expect(lines).toBeGreaterThan(lifts.length);
    const names = group.children.map((c) => c.name);
    for (const l of lifts) expect(names).toContain(`lift-${l.id}`);

    views.update(0.016, 0);
    const before: THREE.Vector3[] = [];
    group.traverse((o) => {
      if ((o as THREE.Group).isGroup && o.parent && o.parent.name.startsWith('lift-') && o.parent.parent === group) {
        before.push(o.position.clone());
      }
    });
    expect(before.length).toBeGreaterThan(20);
    views.update(0.016, 5);
    const after: THREE.Vector3[] = [];
    group.traverse((o) => {
      if ((o as THREE.Group).isGroup && o.parent && o.parent.name.startsWith('lift-') && o.parent.parent === group) {
        after.push(o.position.clone());
      }
    });
    let moved = 0;
    for (let i = 0; i < before.length; i++) {
      if (before[i].distanceTo(after[i]) > 0.5) moved++;
    }
    // Les porteurs (hors stations, qui ne bougent pas) avancent tous.
    expect(moved).toBeGreaterThan(20);
  });
});
