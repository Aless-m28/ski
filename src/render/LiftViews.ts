import * as THREE from 'three';
import type { Heightfield } from '../world/Heightfield';
import type { LiftDef, LiftKind } from '../world/Lifts';

/**
 * Vues 3D des remontees mecaniques : gares (batiment, quai, enseigne), pylones,
 * cables avec fleche, cabines / sieges / perches / bennes qui avancent en boucle.
 * Tout est construit avec des primitives Three.js (aucune texture externe).
 */

const KIND_COLOR: Record<LiftKind, number> = {
  gondola: 0xe11d48,
  cablecar: 0xf59e0b,
  chairlift: 0x2563eb,
  drag: 0x16a34a,
  carpet: 0x7c3aed,
  funicular: 0xb91c1c,
};

const STATION_CABLE_H: Record<LiftKind, number> = {
  gondola: 6.2,
  cablecar: 9,
  chairlift: 5.6,
  drag: 2.3,
  carpet: 0.9,
  funicular: 1.2,
};

interface Support {
  d: number;
  y: number;
}

interface Carrier {
  obj: THREE.Object3D;
  /** Decalage sur la boucle (m). */
  offset: number;
}

interface LiftView {
  def: LiftDef;
  dx: number;
  dz: number;
  rx: number;
  rz: number;
  supports: Support[];
  carriers: Carrier[];
  lamps: THREE.Mesh[];
  lampMat: THREE.MeshStandardMaterial;
  hang: number;
}

function mat(color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...opts });
}

function box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0, cast = true): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

function cyl(rt: number, rb: number, h: number, material: THREE.Material, radial = 8): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, radial), material);
  m.castShadow = true;
  return m;
}

/** Coupe entre deux points (pour les cables et les contreventements). */
function strut(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material): THREE.Mesh {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 5), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  m.castShadow = true;
  return m;
}

export class LiftViews {
  readonly group = new THREE.Group();
  stationCount = 0;
  private readonly views: LiftView[] = [];
  private readonly steel = mat(0x8a94a3, { metalness: 0.55, roughness: 0.45 });
  private readonly steelDark = mat(0x4b5563, { metalness: 0.5, roughness: 0.5 });
  private readonly concrete = mat(0xa7a9a8, { roughness: 0.95 });
  private readonly wood = mat(0x8a5a33, { roughness: 0.88 });
  private readonly woodDark = mat(0x5b3a20, { roughness: 0.9 });
  private readonly snow = mat(0xf4f8fd, { roughness: 0.92 });
  private readonly glass = mat(0x1d2b3a, { roughness: 0.15, metalness: 0.6 });
  private readonly cableMat = mat(0x3d444e, { metalness: 0.5, roughness: 0.55 });
  private readonly railMat = mat(0x3a3f47, { metalness: 0.65, roughness: 0.4 });
  private readonly beltMat = mat(0x24344a, { roughness: 0.75 });

  constructor(
    scene: THREE.Scene,
    hf: Heightfield,
    defs: LiftDef[],
  ) {
    void hf;
    this.group.name = 'lifts';
    for (const def of defs) this.buildLift(def);
    scene.add(this.group);
  }

  private buildLift(def: LiftDef): void {
    const dx = Math.sin(def.bottom.yaw);
    const dz = Math.cos(def.bottom.yaw);
    const rx = dz;
    const rz = -dx;
    const g = new THREE.Group();
    g.name = `lift-${def.id}`;
    this.group.add(g);

    const color = KIND_COLOR[def.kind];
    this.buildStation(g, def, def.bottom.x, def.bottom.y, def.bottom.z, def.bottom.yaw, color, false);
    this.buildStation(g, def, def.top.x, def.top.y, def.top.z, def.top.yaw, color, true);
    this.stationCount += 2;

    // Supports de cable : gares aux extremites + tetes de pylones.
    const supports: Support[] = [{ d: 0, y: def.bottom.y + STATION_CABLE_H[def.kind] }];
    for (const t of def.towers) {
      const d = Math.hypot(t.x - def.bottom.x, t.z - def.bottom.z);
      supports.push({ d, y: t.topY + 1.0 });
    }
    supports.push({ d: def.length, y: def.top.y + STATION_CABLE_H[def.kind] });

    for (const t of def.towers) this.buildTower(g, def, t.x, t.baseY, t.topY, t.z, dx, dz, rx, rz);

    if (def.kind === 'funicular') {
      this.buildRails(g, def, rx, rz);
    } else if (def.kind === 'carpet') {
      this.buildCarpet(g, def, rx, rz);
    } else {
      const twoCables = def.kind !== 'drag';
      this.buildCables(g, def, supports, rx, rz, twoCables);
      if (def.kind === 'drag') this.buildDragCable(g, def, rx, rz);
    }

    // Porteurs (cabines, sieges, perches, bennes).
    const carriers = this.buildCarriers(g, def, rx, rz);

    // Feux de gare (clignotants).
    const lampMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.2, roughness: 0.4 });
    const lamps: THREE.Mesh[] = [];
    for (const st of [def.bottom, def.top]) {
      for (const s of [-1, 1]) {
        const l = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), lampMat);
        l.position.set(st.x + Math.cos(st.yaw) * -1.8 + rx * s * (def.kind === 'cablecar' || def.kind === 'gondola' ? 3.2 : 2.2), st.y + 5.6, st.z + Math.sin(st.yaw) * 1.8 + rz * s * (def.kind === 'cablecar' || def.kind === 'gondola' ? 3.2 : 2.2));
        g.add(l);
        lamps.push(l);
      }
    }

    const hang: number = def.kind === 'cablecar' ? 3.4 : def.kind === 'gondola' ? 2.8 : def.kind === 'chairlift' ? 2.3 : def.kind === 'drag' ? 1.3 : 0.2;
    // Les supports sont exprimes en distance horizontale ; on aligne les porteurs sur la distance curviligne (egale, ligne droite).
    this.views.push({ def, dx, dz, rx, rz, supports, carriers, lamps, lampMat, hang });
  }

  // ---------------------------------------------------------------- gares

  private buildStation(
    parent: THREE.Group,
    def: LiftDef,
    x: number,
    y: number,
    z: number,
    yaw: number,
    color: number,
    isTop: boolean,
  ): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    g.name = isTop ? `station-top-${def.id}` : `station-bottom-${def.id}`;
    const band = mat(color, { roughness: 0.55, metalness: 0.15 });
    const big = def.kind === 'cablecar' || def.kind === 'gondola' || def.kind === 'funicular';
    const W = big ? 13 : def.kind === 'chairlift' ? 9 : def.kind === 'drag' ? 6 : 4.2;
    const D = big ? 9 : def.kind === 'chairlift' ? 7 : def.kind === 'drag' ? 5 : 3.2;
    const H = def.kind === 'cablecar' ? 9.5 : big ? 7.5 : def.kind === 'chairlift' ? 5.4 : def.kind === 'drag' ? 4.2 : 2.4;

    // Socle et quai (le cote aval est ouvert sur la pente).
    g.add(box(W + 1.2, 1.0, D + 1.2, this.concrete, 0, 0.1, 0));
    g.add(box(W, 0.35, D, this.wood, 0, 0.75, 0));

    // Piliers d'angle.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (W / 2 - 0.3);
        const pz = sz * (D / 2 - 0.3);
        const h = H - 0.4;
        const p = box(0.45, h, 0.45, sz > 0 ? this.wood : this.steelDark, px, 0.75 + h / 2, pz);
        g.add(p);
      }
    }
    // Murs lateraux (cote amont ferme, cote aval ouvert pour l'embarquement).
    for (const sx of [-1, 1]) {
      g.add(box(0.35, H - 1.4, D * 0.82, this.woodDark, sx * (W / 2 - 0.3), 0.75 + (H - 1.4) / 2, -D * 0.05));
      // Bandeau de l'enseigne.
      g.add(box(0.42, 1.1, D * 0.9, band, sx * (W / 2 - 0.25), H - 1.5, 0));
    }
    // Mur du fond (cote oppose a la montee), avec grandes baies vitrees.
    g.add(box(W * 0.96, H - 1.4, 0.35, this.woodDark, 0, 0.75 + (H - 1.4) / 2, -D / 2 + 0.3));
    for (let i = 0; i < 3; i++) {
      const wx = (i - 1) * (W / 3.6);
      g.add(box(1.7, 1.5, 0.12, this.glass, wx, H * 0.56, -D / 2 + 0.52));
    }
    // Toit a deux pans legerement deborde, charge de neige.
    const roofLen = D + 1.8;
    for (const sx of [-1, 1]) {
      const slope = 0.5;
      const pan = box(W / 2 + 1.0, 0.24, roofLen, this.steelDark, sx * (W / 4 + 0.25), H + 0.75 + 0.12, 0);
      pan.rotation.z = sx * -slope;
      g.add(pan);
      const snowPan = box(W / 2 + 0.9, 0.16, roofLen - 0.3, this.snow, sx * (W / 4 + 0.25) + sx * 0.08, H + 0.95 + 0.12, 0);
      snowPan.rotation.z = sx * -slope;
      g.add(snowPan);
    }
    // Enseigne colorée en facade.
    g.add(box(W * 0.6, 0.9, 0.2, band, 0, H - 1.0, D / 2 - 0.15));

    // Elements specifiques.
    if (def.kind === 'gondola' || def.kind === 'cablecar') {
      // Poutre de renvoi au-dessus du quai.
      const beamH = STATION_CABLE_H[def.kind];
      for (const sx of [-1, 1]) {
        g.add(box(0.5, beamH + 1.2, 0.5, this.steel, sx * 2.2, 0.75 + (beamH + 1.2) / 2, 0));
      }
      g.add(box(5.6, 0.55, 3.4, this.steel, 0, 0.75 + beamH + 1.1, 0));
      // Paliers de guidage.
      for (const sx of [-1, 1]) {
        const wheel = cyl(0.9, 0.9, 0.35, this.steelDark, 12);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx * 2.0, 0.75 + beamH + 0.45, 1.2);
        g.add(wheel);
      }
      if (def.kind === 'gondola') {
        // Cabine de gare et guichet.
        g.add(box(3.2, 2.6, 2.4, band, -W / 2 + 2.0, 2.1, D / 2 + 0.6));
        g.add(box(3.5, 0.2, 2.7, this.snow, -W / 2 + 2.0, 3.5, D / 2 + 0.6));
      }
    } else if (def.kind === 'chairlift') {
      const wheel = cyl(2.2, 2.2, 0.4, this.steelDark, 16);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(1.2, 0.75 + 4.2, -0.4);
      g.add(wheel);
      g.add(box(0.5, 4.0, 0.5, this.steel, 1.2, 0.75 + 2.0, -0.4));
      // Barre d'embarquement.
      g.add(box(W * 0.7, 0.12, 0.16, band, 0, 1.15, D / 2 - 0.1));
    } else if (def.kind === 'drag') {
      g.add(box(0.35, 3.2, 0.35, this.steel, 0, 0.75 + 1.6, -D / 2 + 1.2));
      const wheel = cyl(0.7, 0.7, 0.25, this.steelDark, 10);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(0, 0.75 + 3.1, -D / 2 + 1.2);
      g.add(wheel);
    } else if (def.kind === 'carpet') {
      g.add(box(W * 0.9, 0.5, 0.9, band, 0, 1.15, D / 2 - 0.45));
    } else if (def.kind === 'funicular') {
      // Grande halle vitree de station.
      for (let i = 0; i < 4; i++) {
        const wx = (i - 1.5) * (W / 5.2);
        g.add(box(1.9, 2.4, 0.12, this.glass, wx, H * 0.42, D / 2 - 0.12));
      }
      g.add(box(W + 1.6, 0.22, D + 1.2, band, 0, H + 0.5, 0));
    }
    parent.add(g);
  }

  // --------------------------------------------------------------- pylones

  private buildTower(
    parent: THREE.Group,
    def: LiftDef,
    x: number,
    baseY: number,
    topY: number,
    z: number,
    dx: number,
    dz: number,
    rx: number,
    rz: number,
  ): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = Math.atan2(dx, dz);
    const h = topY - baseY + 2.2;
    // Deux jambes legerement rentrantes + traverses.
    const legMat = this.steel;
    const gap = 1.5;
    const spread = 0.45;
    for (const s of [-1, 1]) {
      const a = new THREE.Vector3(s * gap * spread, baseY, 0);
      const b = new THREE.Vector3(s * gap * (1 - spread), topY + 1.4, 0);
      g.add(strut(a, b, 0.17, legMat));
    }
    const rungs = Math.max(3, Math.floor(h / 4));
    for (let i = 0; i < rungs; i++) {
      const k = (i + 0.5) / rungs;
      const y = baseY + (topY + 1.2 - baseY) * k;
      const half = gap * (spread + (1 - 2 * spread) * k);
      g.add(box(half * 2, 0.12, 0.12, legMat, 0, y, 0));
      if (i < rungs - 1) {
        const k2 = (i + 1) / rungs;
        const y2 = baseY + (topY + 1.2 - baseY) * k2;
        const half2 = gap * (spread + (1 - 2 * spread) * k2);
        g.add(strut(new THREE.Vector3(-half, y, 0), new THREE.Vector3(half2, y2, 0), 0.06, this.steelDark));
        g.add(strut(new THREE.Vector3(half, y, 0), new THREE.Vector3(-half2, y2, 0), 0.06, this.steelDark));
      }
    }
    // Chapeau + bras porteur perpendiculaire a la ligne.
    g.add(box(0.9, 0.5, 0.9, this.steelDark, 0, topY + 1.5, 0));
    const armLen = def.kind === 'drag' ? 1.6 : 4.6;
    g.add(box(armLen, 0.3, 0.5, this.steel, 0, topY + 1.35, 0));
    for (const s of [-1, 1]) {
      if (def.kind === 'drag' && s > 0) continue;
      // Galets (sheaves) sous le bras.
      for (let k = -1; k <= 1; k++) {
        const wheel = cyl(0.26, 0.26, 0.16, this.steelDark, 8);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(k * 0.5, topY + 1.02, s * (armLen / 2 - 0.6));
        g.add(wheel);
      }
    }
    void rx;
    void rz;
    parent.add(g);
  }

  // ---------------------------------------------------------------- cables

  private cableHeight(view: { supports: Support[] }, d: number): number {
    const sup = view.supports;
    if (d <= sup[0].d) return sup[0].y;
    for (let i = 0; i < sup.length - 1; i++) {
      const a = sup[i];
      const b = sup[i + 1];
      if (d <= b.d) {
        const u = (d - a.d) / Math.max(1e-6, b.d - a.d);
        const span = b.d - a.d;
        const sag = Math.min(3.5, 0.0045 * span * span) * 4 * u * (1 - u);
        return a.y + (b.y - a.y) * u - sag;
      }
    }
    return sup[sup.length - 1].y;
  }

  private buildCables(parent: THREE.Group, def: LiftDef, supports: Support[], rx: number, rz: number, two: boolean): void {
    const sides = two ? [-1.35, 1.35] : [0];
    const view = { supports };
    const path = def.path;
    const pts = 60;
    for (const side of sides) {
      const arr: THREE.Vector3[] = [];
      for (let i = 0; i <= pts; i++) {
        const d = (def.length * i) / pts;
        const f = (path.length - 1) * (i / pts);
        const i0 = Math.min(path.length - 2, Math.floor(f));
        const k = f - i0;
        const a = path[i0];
        const b = path[i0 + 1];
        const x = a.x + (b.x - a.x) * k + rx * side;
        const z = a.z + (b.z - a.z) * k + rz * side;
        arr.push(new THREE.Vector3(x, this.cableHeight(view, d), z));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(arr);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x2b2f36 }));
      parent.add(line);
      // Cable principal tres fin (cylindres) pour la lisibilite de loin : un rayon
      // de quelques centimetres suffit et evite qu'un cable ne traverse la camera.
      for (let i = 1; i <= 20; i++) {
        const a = arr[Math.round(((i - 1) / 20) * pts)];
        const b = arr[Math.round((i / 20) * pts)];
        parent.add(strut(a, b, 0.035, this.cableMat));
      }
    }
  }

  private buildDragCable(parent: THREE.Group, def: LiftDef, _rx: number, _rz: number): void {
    // Cable au sol du teleski, le long de la ligne.
    const arr: THREE.Vector3[] = [];
    for (let i = 0; i < def.path.length; i++) {
      const p = def.path[i];
      arr.push(new THREE.Vector3(p.x, p.y + 0.22, p.z));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(arr);
    // Evite les faux positifs de frustum culling.
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x1f2937 }));
    line.frustumCulled = false;
    parent.add(line);
  }

  private buildRails(parent: THREE.Group, def: LiftDef, rx: number, rz: number): void {
    const path = def.path;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      for (const side of [-0.85, 0.85]) {
        parent.add(
          strut(
            new THREE.Vector3(a.x + rx * side, a.y + 0.22, a.z + rz * side),
            new THREE.Vector3(b.x + rx * side, b.y + 0.22, b.z + rz * side),
            0.085,
            this.railMat,
          ),
        );
      }
      if (i % 2 === 0) {
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        const my = (a.y + b.y) / 2;
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const sl = box(2.6, 0.14, 0.34, this.woodDark, mx, my + 0.08, mz);
        sl.rotation.y = yaw;
        parent.add(sl);
        // Rail central (cremaillere).
        parent.add(
          strut(new THREE.Vector3(a.x, a.y + 0.3, a.z), new THREE.Vector3(b.x, b.y + 0.3, b.z), 0.05, this.steelDark),
        );
      }
    }
  }

  private buildCarpet(parent: THREE.Group, def: LiftDef, rx: number, rz: number): void {
    const path = def.path;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      const mx = (a.x + b.x) / 2;
      const mz = (a.z + b.z) / 2;
      const my = (a.y + b.y) / 2;
      const len = Math.hypot(b.x - a.x, b.z - a.z) + 0.05;
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const pitch = -Math.atan2(b.y - a.y, len);
      const seg = box(2.8, 0.18, len, this.beltMat, mx, my + 0.32, mz);
      seg.rotation.order = 'YXZ';
      seg.rotation.y = yaw;
      seg.rotation.x = pitch;
      parent.add(seg);
      for (const s of [-1, 1]) {
        const edge = box(0.18, 0.42, len, this.steelDark, mx + rx * s * 1.45, my + 0.36, mz + rz * s * 1.45);
        edge.rotation.order = 'YXZ';
        edge.rotation.y = yaw;
        edge.rotation.x = pitch;
        parent.add(edge);
      }
    }
    void def;
  }

  // -------------------------------------------------------------- porteurs

  private buildCarriers(parent: THREE.Group, def: LiftDef, rx: number, rz: number): Carrier[] {
    const carriers: Carrier[] = [];
    const color = KIND_COLOR[def.kind];
    const band = mat(color, { roughness: 0.45, metalness: 0.15 });
    let count = 0;
    switch (def.kind) {
      case 'gondola':
        count = Math.max(4, Math.min(14, Math.round((def.length * 2) / 78)));
        break;
      case 'cablecar':
        count = 2;
        break;
      case 'chairlift':
        count = Math.max(6, Math.min(20, Math.round((def.length * 2) / 58)));
        break;
      case 'drag':
        count = 4;
        break;
      case 'funicular':
        count = 2;
        break;
      case 'carpet':
        count = 0;
        break;
    }
    const loop = def.length * 2;
    for (let i = 0; i < count; i++) {
      let obj: THREE.Group;
      if (def.kind === 'gondola') obj = this.makeGondola(band);
      else if (def.kind === 'cablecar') obj = this.makeCableCar(band);
      else if (def.kind === 'chairlift') obj = this.makeChair(band);
      else if (def.kind === 'drag') obj = this.makeDragPlatter(band);
      else obj = this.makeFunicularCar(band);
      parent.add(obj);
      let offset: number;
      if (def.kind === 'cablecar' || def.kind === 'funicular') offset = i === 0 ? 0 : loop / 2;
      else offset = (i / count) * loop;
      carriers.push({ obj, offset });
    }
    void rx;
    void rz;
    return carriers;
  }

  private makeGondola(band: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    // Bras et pince.
    g.add(box(0.12, 2.3, 0.12, this.steel, 0, 1.15, 0));
    g.add(box(0.5, 0.22, 0.3, this.steelDark, 0, 2.3, 0));
    // Cabine.
    g.add(box(2.1, 0.28, 1.7, band, 0, 0, 0));
    g.add(box(1.95, 1.25, 1.6, band, 0, -0.75, 0));
    g.add(box(1.97, 0.62, 1.62, this.glass, 0, -0.55, 0));
    g.add(box(2.0, 0.2, 1.65, this.steelDark, 0, -1.42, 0));
    g.add(box(1.6, 0.12, 1.3, this.snow, 0, 0.17, 0));
    return g;
  }

  private makeCableCar(band: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    g.add(box(0.2, 2.6, 0.2, this.steel, 0, 1.3, 0));
    g.add(box(0.9, 0.3, 0.5, this.steelDark, 0, 2.6, 0));
    // Grande benne.
    g.add(box(3.6, 0.32, 2.6, band, 0, 0, 0));
    g.add(box(3.3, 2.1, 2.4, band, 0, -1.2, 0));
    for (const sx of [-1, 1]) {
      g.add(box(0.1, 0.95, 2.1, this.glass, sx * 1.66, -0.85, 0));
      g.add(box(2.9, 0.95, 0.1, this.glass, 0, -0.85, sx * 1.21));
    }
    g.add(box(3.4, 0.24, 2.5, this.steelDark, 0, -2.32, 0));
    g.add(box(3.2, 0.14, 2.2, this.snow, 0, 0.2, 0));
    return g;
  }

  private makeChair(band: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    // Suspente et barre.
    g.add(box(0.1, 2.0, 0.1, this.steel, 0, 1.0, 0));
    g.add(box(0.55, 0.2, 0.28, this.steelDark, 0, 2.0, 0));
    g.add(box(2.5, 0.14, 0.16, this.steel, 0, -0.98, 0));
    // Assise et dossier.
    g.add(box(2.6, 0.14, 0.62, band, 0, -1.06, 0.05));
    g.add(box(2.6, 0.78, 0.12, band, 0, -0.68, -0.28));
    g.add(box(2.62, 0.1, 0.16, this.snow, 0, -0.27, -0.28));
    // Barre de securite relevee.
    g.add(box(2.5, 0.08, 0.08, this.steelDark, 0, -0.72, 0.42));
    for (const s of [-1, 1]) {
      g.add(box(0.08, 0.08, 0.46, this.steelDark, s * 1.22, -0.72, 0.22));
    }
    // Sieges individuels (couleur).
    for (let i = 0; i < 4; i++) {
      const x = -0.95 + i * 0.633;
      g.add(box(0.52, 0.06, 0.5, this.woodDark, x, -0.98, 0.06));
    }
    return g;
  }

  private makeDragPlatter(band: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    // Perche, enrouleur, sellette.
    g.add(box(0.06, 2.6, 0.06, this.steel, 0, 0.2, 0));
    g.add(box(0.3, 0.24, 0.24, band, 0, 1.55, 0));
    g.add(box(0.55, 0.1, 0.12, this.steelDark, 0, -1.05, 0));
    const platter = cyl(0.34, 0.34, 0.08, band, 10);
    platter.position.set(0, -1.12, 0);
    g.add(platter);
    return g;
  }

  private makeFunicularCar(band: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    // Caisse de funiculaire, vitree sur les cotes, toit charge de neige.
    g.add(box(8.6, 0.3, 2.6, this.steelDark, 0, 0.2, 0));
    g.add(box(8.4, 2.5, 2.5, band, 0, 1.6, 0));
    g.add(box(8.42, 1.05, 2.52, this.glass, 0, 2.0, 0));
    for (let i = 0; i < 5; i++) {
      g.add(box(0.16, 2.5, 2.56, this.steelDark, -3.6 + i * 1.8, 1.6, 0));
    }
    g.add(box(8.7, 0.22, 2.8, this.steelDark, 0, 2.95, 0));
    g.add(box(8.5, 0.16, 2.6, this.snow, 0, 3.12, 0));
    // Bogies.
    for (const sx of [-2.8, 2.8]) {
      g.add(box(1.6, 0.42, 2.2, this.steelDark, sx, -0.05, 0));
    }
    return g;
  }

  // ---------------------------------------------------------------- update

  update(dt: number, timeSec: number): void {
    void dt;
    for (const v of this.views) {
      const def = v.def;
      const loop = def.length * 2;
      const pulse = 0.9 + 0.5 * Math.sin(timeSec * 3.0 + def.length * 0.01);
      v.lampMat.emissiveIntensity = pulse;
      if (v.carriers.length === 0) continue;
      const path = def.path;
      for (const c of v.carriers) {
        const pos = (c.offset + timeSec * def.speed) % loop;
        const up = pos < def.length;
        const d = up ? pos : loop - pos;
        const f = (path.length - 1) * (d / def.length);
        const i0 = Math.max(0, Math.min(path.length - 2, Math.floor(f)));
        const k = f - i0;
        const a = path[i0];
        const b = path[i0 + 1];
        const bx = a.x + (b.x - a.x) * k;
        const bz = a.z + (b.z - a.z) * k;
        const by = a.y + (b.y - a.y) * k;
        const dir = up ? 1 : -1;
        const side = up ? 1 : -1;
        const x = bx + v.rx * side * 1.35;
        const z = bz + v.rz * side * 1.35;
        let y: number;
        if (def.kind === 'funicular') {
          y = by + 0.32 + v.hang;
        } else if (def.kind === 'drag') {
          y = by + 0.35 + v.hang;
        } else {
          const cy = this.cableHeight(v, Math.max(0, Math.min(def.length, d)));
          y = cy - v.hang;
        }
        c.obj.position.set(x, y, z);
        const yaw = Math.atan2(v.dx * dir, v.dz * dir);
        c.obj.rotation.set(0, yaw, 0);
        // Les cabines restent pendulees bien droites : seule la rotation en lacet est appliquee.
      }
    }
  }
}
