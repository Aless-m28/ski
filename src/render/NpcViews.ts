import * as THREE from 'three';
import type { Heightfield } from '../world/Heightfield';
import type { LiftDef } from '../world/Lifts';
import type { ResortDef } from '../world/Resorts';
import type { TrailDef, TrailsNetwork } from '../world/Trails';
import { clamp, mulberry32 } from '../world/Random';
import { Kit } from './Kit';

const JACKETS = [0xd8452e, 0x2b6fb3, 0xe0ad19, 0x2f9a5a, 0x7a4fd0, 0xff8a2a, 0x1f3a63, 0xb83a6a];
const PANTS = [0x1f2a3a, 0x2c3440, 0x3a2a22, 0x23324a];
const SKIS = [0xd8452e, 0xe0ad19, 0x2b6fb3, 0x2fa84f, 0xf0f0f0];

interface Person {
  x: number;
  y: number;
  z: number;
  yaw: number;
  jacket: number;
  pants: number;
  accent: number;
  helmet: number;
}

/** Corps humain basique (sans ski) : jambes, torse, bras, tete casquee. */
function addBody(k: Kit, p: Person, lean = 0, seated = false): void {
  const legH = seated ? 0.4 : 0.62;
  for (const sx of [-1, 1]) {
    k.box(0.16, legH, 0.2, p.pants, sx * 0.14, (seated ? 0.5 : 0.52), seated ? 0.14 : 0, 0, sx * 0.08);
    k.box(0.17, 0.12, 0.32, 0x15181c, sx * 0.14, seated ? 0.28 : 0.08, seated ? 0.24 : 0.04);
  }
  k.box(0.42, 0.62, 0.27, p.jacket, 0, 1.12, lean * 0.06, 0, 0, lean * 0.25);
  k.box(0.3, 0.38, 0.15, p.accent, 0, 1.15, -0.2, 0, 0, 0);
  for (const sx of [-1, 1]) {
    // Bras le long du corps, mains legerement en avant.
    k.bar(sx * 0.25, 1.38, 0, sx * 0.34, 1.0, 0.12, 0.065, p.jacket);
    k.sphere(0.075, 0x2a2e33, sx * 0.34, 0.97, 0.15, false, 1, 1, 1, 6);
  }
  k.cyl(0.07, 0.08, 0.14, 0xf0c9a0, 0, 1.5, 0);
  k.sphere(0.165, p.helmet, 0, 1.64, -0.01, false, 1, 0.92, 1.05, 8);
  k.box(0.26, 0.09, 0.1, 0x16202c, 0, 1.6, 0.15); // masque de ski
}

function buildSkier(p: Person): THREE.Group {
  const k = new Kit();
  addBody(k, p, 1);
  for (const sx of [-1, 1]) {
    k.box(0.1, 0.035, 1.65, p.accent, sx * 0.17, 0.03, 0.12);
    k.box(0.15, 0.2, 0.3, 0x1a1c20, sx * 0.17, 0.15, 0.08);
  }
  // Bâtons plantes en arriere.
  for (const sx of [-1, 1]) {
    k.bar(sx * 0.36, 1.0, 0.14, sx * 0.52, 0.2, -0.5, 0.02, 0x2a2e33);
    k.cyl(0.07, 0.07, 0.02, 0x2a2e33, sx * 0.52, 0.22, -0.49, 0, Math.PI / 2, 0, false, 6);
  }
  const g = k.build('npc-skier', false);
  k.dispose();
  return g;
}

function buildPerson(p: Person, seated = false): THREE.Group {
  const k = new Kit();
  addBody(k, p, 0, seated);
  const g = k.build('npc-person', false);
  k.dispose();
  return g;
}

function buildWorker(p: Person): THREE.Group {
  const k = new Kit();
  addBody(k, p, 0.3);
  // Gilet haute visibilite et radio.
  k.box(0.45, 0.3, 0.3, 0xf2e03a, 0, 1.24, 0, 0, 0, 0.08);
  k.box(0.06, 0.2, 0.06, 0x1a1c20, 0.2, 1.35, 0.14);
  const g = k.build('npc-worker', false);
  k.dispose();
  return g;
}

function pick(rnd: () => number): Person {
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    jacket: JACKETS[Math.floor(rnd() * JACKETS.length)],
    pants: PANTS[Math.floor(rnd() * PANTS.length)],
    accent: SKIS[Math.floor(rnd() * SKIS.length)],
    helmet: JACKETS[Math.floor(rnd() * JACKETS.length)],
  };
}

interface SkierNpc {
  trail: TrailDef;
  s: number;
  speed: number;
  lane: number;
  phase: number;
  group: THREE.Group;
  /** Piste suivante en cas de boucle. */
  order: number;
}

interface IdleNpc {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
  amp: number;
}

interface WalkerNpc {
  group: THREE.Group;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  t: number;
  dir: number;
  speed: number;
  phase: number;
  y: number;
}

function sampleTrail(t: TrailDef, s: number): { x: number; y: number; z: number; yaw: number; pitch: number } {
  const pts = t.points;
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (s <= acc + d || i === pts.length - 2) {
      const u = clamp((s - acc) / Math.max(1e-3, d), 0, 1);
      return {
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        z: a.z + (b.z - a.z) * u,
        yaw: Math.atan2(b.x - a.x, b.z - a.z),
        pitch: -Math.atan2(b.y - a.y, Math.max(0.1, d)),
      };
    }
    acc += d;
  }
  const p = pts[pts.length - 1];
  return { x: p.x, y: p.y, z: p.z, yaw: 0, pitch: 0 };
}

/**
 * PNJ vivants : skieurs qui descendent les pistes, clients sur les terrasses
 * et la place des stations, employes de remontee qui patrouillent pres des
 * gares. Tous ont un deplacement et une animation basiques (aucun PNJ fige).
 */
export class NpcViews {
  readonly group = new THREE.Group();
  private readonly skiers: SkierNpc[] = [];
  private readonly idles: IdleNpc[] = [];
  private readonly walkers: WalkerNpc[] = [];
  private readonly trailPool: TrailDef[] = [];
  private readonly rnd = mulberry32(99173);
  count = 0;

  constructor(scene: THREE.Scene, hf: Heightfield, lifts: LiftDef[], net: TrailsNetwork, resorts: ResortDef[]) {
    this.group.name = 'npcs';
    scene.add(this.group);
    const rnd = this.rnd;

    // ---------------------------------------------------------- skieurs
    this.trailPool.push(...net.trails.filter((t) => t.length > 240 && t.type !== 'itinerary'));
    const nSki = 16;
    for (let i = 0; i < nSki; i++) {
      const order = Math.floor((i + 0.5) * (this.trailPool.length / nSki)) % Math.max(1, this.trailPool.length);
      const trail = this.trailPool[order];
      if (!trail) continue;
      const p = pick(rnd);
      const g = buildSkier(p);
      this.group.add(g);
      const sk: SkierNpc = {
        trail,
        s: rnd() * Math.min(trail.length * 0.5, 160),
        speed: 8.5 + rnd() * 5,
        lane: (rnd() - 0.5) * trail.width * 0.45,
        phase: rnd() * 6.28,
        group: g,
        order,
      };
      this.skiers.push(sk);
      this.placeSkier(sk, 0, 0);
    }

    // ---------------------------------------------------------- terrasses / place
    for (const r of resorts) {
      for (const b of r.buildings) {
        if (b.type === 'terrasse') {
          // 5 clients autour des tables, sur le platelage.
          for (let i = 0; i < 5; i++) {
            const lx = -b.w / 2 + 1.4 + (i % 4) * ((b.w - 3.2) / 3) + (i === 4 ? 1.1 : 0);
            const lz = i % 2 === 0 ? 1.45 : -0.6;
            const cs = Math.cos(b.rot);
            const sn = Math.sin(b.rot);
            const p = pick(rnd);
            const g = buildPerson(p, false);
            this.group.add(g);
            const x = b.x + lx * cs + lz * sn;
            const z = b.z - lx * sn + lz * cs;
            const y = Math.max(b.y, hf.heightAt(x, z)) + 36 * 0.01;
            const yaw = b.rot + Math.PI + (i % 2 === 0 ? 0.4 : -0.4);
            g.position.set(x, y, z);
            g.rotation.y = yaw;
            this.idles.push({ group: g, x, y, z, yaw, phase: rnd() * 6.28, amp: 0.05 + rnd() * 0.06 });
            this.count++;
          }
        }
      }
      // Petits groupes sur la place, autour du sapin de Noel.
      const sapin = r.buildings.find((b) => b.type === 'sapin');
      if (sapin) {
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.6;
          const rad = 5.5 + rnd() * 2.5;
          const x = sapin.x + Math.cos(a) * rad;
          const z = sapin.z + Math.sin(a) * rad;
          const p = pick(rnd);
          const g = buildPerson(p, false);
          this.group.add(g);
          const y = hf.heightAt(x, z);
          g.position.set(x, y, z);
          g.rotation.y = Math.atan2(sapin.x - x, sapin.z - z);
          this.idles.push({ group: g, x, y, z, yaw: g.rotation.y, phase: rnd() * 6.28, amp: 0.04 + rnd() * 0.05 });
          this.count++;
        }
      }
    }

    // ---------------------------------------------------------- employes des remontees
    for (const l of lifts) {
      const dx = l.top.x - l.bottom.x;
      const dz = l.top.z - l.bottom.z;
      const dl = Math.hypot(dx, dz) || 1;
      const px = dz / dl;
      const pz = -dx / dl;
      for (let k = 0; k < (l.kind === 'cablecar' || l.kind === 'gondola' ? 2 : 1); k++) {
        const p = pick(rnd);
        p.jacket = 0xe8641c;
        p.pants = 0x1f2a3a;
        p.accent = 0x1f2a3a;
        p.helmet = 0xf0f0f0;
        const g = buildWorker(p);
        this.group.add(g);
        const side = k === 0 ? 1 : -1;
        const ax = l.bottom.x + px * side * 5.2 - (dx / dl) * 3.5;
        const az = l.bottom.z + pz * side * 5.2 - (dz / dl) * 3.5;
        const bx = l.bottom.x + px * side * 5.2 + (dx / dl) * 3.0;
        const bz = l.bottom.z + pz * side * 5.2 + (dz / dl) * 3.0;
        const w: WalkerNpc = {
          group: g,
          ax,
          az,
          bx,
          bz,
          t: rnd(),
          dir: k === 0 ? 1 : -1,
          speed: 0.7 + rnd() * 0.35,
          phase: rnd() * 6.28,
          y: hf.heightAt(ax, az),
        };
        this.walkers.push(w);
        this.count++;
        this.placeWalker(w, 0);
      }
    }
  }

  private placeSkier(sk: SkierNpc, _dt: number, time: number): void {
    const t = sk.trail;
    const p = sampleTrail(t, sk.s);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const sway = Math.sin(time * 0.8 + sk.phase) * 1.15;
    const lane = clamp(sk.lane + sway, -t.width / 2 + 0.4, t.width / 2 - 0.4);
    const g = sk.group;
    g.position.set(p.x + rx * lane, p.y + Math.abs(Math.sin(time * 1.6 + sk.phase)) * 0.03, p.z + rz * lane);
    g.rotation.order = 'YXZ';
    g.rotation.y = p.yaw + Math.cos(time * 0.8 + sk.phase) * 0.16;
    g.rotation.x = p.pitch;
    // Inclinaison en virage (carving) et leger balancement.
    g.rotation.z = Math.sin(time * 1.6 + sk.phase) * 0.3;
    g.scale.setScalar(1);
    void _dt;
  }

  private placeWalker(w: WalkerNpc, time: number): void {
    const x = w.ax + (w.bx - w.ax) * w.t;
    const z = w.az + (w.bz - w.az) * w.t;
    const g = w.group;
    const step = Math.sin(time * 6.2 + w.phase);
    g.position.set(x, w.y + Math.abs(step) * 0.04, z);
    g.rotation.order = 'YXZ';
    const dirX = (w.bx - w.ax) * w.dir;
    const dirZ = (w.bz - w.az) * w.dir;
    g.rotation.y = Math.atan2(dirX, dirZ);
    g.rotation.z = step * 0.05;
    g.rotation.x = 0.03;
  }

  /** Avance les skieurs, les employes et anime les personnes en terrasse. */
  update(dt: number, time: number): void {
    for (const sk of this.skiers) {
      sk.s += sk.speed * dt;
      if (sk.s >= sk.trail.length - 4) {
        // Nouvelle descente sur une autre piste du domaine.
        sk.order = (sk.order + 7 + Math.floor(this.rnd() * 5)) % Math.max(1, this.trailPool.length);
        sk.trail = this.trailPool[sk.order];
        sk.s = 0;
        sk.lane = (this.rnd() - 0.5) * sk.trail.width * 0.45;
        sk.speed = 8.5 + this.rnd() * 5;
      }
      this.placeSkier(sk, dt, time);
    }
    for (const w of this.walkers) {
      w.t += w.dir * w.speed * dt / Math.max(1, Math.hypot(w.bx - w.ax, w.bz - w.az));
      if (w.t > 1) {
        w.t = 1;
        w.dir = -1;
      } else if (w.t < 0) {
        w.t = 0;
        w.dir = 1;
      }
      this.placeWalker(w, time);
    }
    for (const n of this.idles) {
      // Balancement d'appui et petits mouvements de tete : jamais figes.
      const s = Math.sin(time * 0.9 + n.phase);
      n.group.position.y = n.y + Math.abs(Math.sin(time * 1.3 + n.phase)) * 0.012;
      n.group.rotation.y = n.yaw + s * n.amp * 2.2;
      n.group.rotation.z = s * n.amp;
    }
  }
}
