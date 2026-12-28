import * as THREE from 'three';
import type { Heightfield } from '../world/Heightfield';
import type { WorldFeatures, LaunchSite, LandingZone, AirCurrent, Track, Poi } from '../world/WorldFeatures';
import { RampField, moduleHeightLocal, fromLocal, type RampModule } from '../world/RampField';
import type { ActivityDef, Gate } from '../activities/Activities';

const COLORS = {
  snow: 0xf2f6fb,
  park: 0xff8a2a,
  rail: 0xef4444,
  wood: 0x9a6b3f,
  woodDark: 0x5c3a21,
  metal: 0x64748b,
  pole: 0xd7dde6,
  cyan: 0x38e8ff,
  cyanEmissive: 0x1fb6d6,
  green: 0x22c55e,
  orange: 0xff8a2a,
  gold: 0xffb02e,
  red: 0xef4444,
  yellow: 0xf2d24b,
  gray: 0x64748b,
  pipeEdge: 0xbfe3ff,
  stone: 0x8b8882,
} as const;

function stdMat(color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0, ...opts });
}

interface GateView {
  mat: THREE.MeshStandardMaterial;
  lineMat: THREE.LineBasicMaterial;
  ring?: THREE.Mesh;
  poles: THREE.Mesh[];
  flags: THREE.Mesh[];
  /** Anneau : orientation de base pour la pulsation. */
  baseQuat?: THREE.Quaternion;
}

interface GateMesh {
  mesh: THREE.Mesh;
  geom: THREE.BufferGeometry;
}

/**
 * Decor des sites du monde : modules de snowpark (memes profils que la physique),
 * passerelle wingsuit, zones de decollage / pose balisees, courants aeriens,
 * pistes luge / snowmobile, points d'interet et portes d'activite.
 */
export class WorldFeatureViews {
  readonly group = new THREE.Group();
  private readonly ramps: RampField;
  private readonly gateGroup = new THREE.Group();
  private readonly gateMeshes: GateMesh[] = [];
  private gateViews: GateView[] = [];
  private gates: Gate[] = [];
  private nextIndex = -1;
  private staticMat: THREE.MeshStandardMaterial;
  private flagGeo: THREE.BoxGeometry;

  constructor(
    scene: THREE.Scene,
    private readonly hf: Heightfield,
    features: WorldFeatures,
  ) {
    this.group.name = 'worldFeatures';
    this.staticMat = stdMat(0xffffff);
    this.flagGeo = new THREE.BoxGeometry(0.72, 0.46, 0.05);
    this.ramps = new RampField(features.ramps);

    for (const m of features.ramps) this.addRamp(m);
    for (const s of features.launchSites) this.addLaunchSite(s);
    for (const l of features.landingZones) this.addLandingZone(l);
    for (const c of features.airCurrents) this.addAirCurrent(c);
    for (const t of features.tracks) this.addTrack(t);
    for (const p of features.pois) this.addPoi(p);

    this.gateGroup.name = 'activityGates';
    this.group.add(this.gateGroup);
    scene.add(this.group);
  }

  /** Sol reel (passerelles et modules compris). */
  private groundY(x: number, z: number): number {
    const deck = this.ramps.deckAt(x, z);
    if (deck !== null) return deck;
    return this.hf.heightAt(x, z) + this.ramps.extraAt(x, z);
  }

  private addMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, cast = true): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  // ------------------------------------------------------------------ rampes

  private markGateMesh(mesh: THREE.Mesh): void {
    this.gateMeshes.push({ mesh, geom: mesh.geometry });
  }

  private addRamp(m: RampModule): void {
    if (m.kind === 'kicker') this.buildKicker(m);
    else if (m.kind === 'rail') this.buildRail(m);
    else if (m.kind === 'deck') this.buildDeck(m);
    else if (m.kind === 'halfpipe') this.buildHalfpipe(m);
  }

  private buildKicker(m: RampModule): void {
    const NS = 12;
    const cols = [-m.width / 2, 0, m.width / 2];
    const NC = cols.length;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const snow = [0.95, 0.97, 1.0];
    const orange = [1.0, 0.54, 0.16];

    // Surface superieure : y = terrain(x,z) + H * s^2 (identique a la physique).
    const topBase = pos.length / 3;
    for (let i = 0; i <= NS; i++) {
      const s = i / NS;
      const along = -m.length / 2 + s * m.length;
      for (let j = 0; j < NC; j++) {
        const p = fromLocal(m, along, cols[j]);
        pos.push(p.x, this.hf.heightAt(p.x, p.z) + m.height * s * s, p.z);
        col.push(snow[0], snow[1], snow[2]);
      }
    }
    for (let i = 0; i < NS; i++) {
      for (let j = 0; j < NC - 1; j++) {
        const a = topBase + i * NC + j;
        const b = topBase + (i + 1) * NC + j;
        const c = topBase + i * NC + j + 1;
        const d = topBase + (i + 1) * NC + j + 1;
        idx.push(a, b, c, c, b, d);
      }
    }
    // Jupe laterale + face de sortie (couleur park).
    const skirtBottom = (along: number, lat: number, drop: number): number[] => {
      const p = fromLocal(m, along, lat);
      return [p.x, this.hf.heightAt(p.x, p.z) - drop, p.z];
    };
    const addSkirtQuad = (a: number[], b: number[], c: number[], d: number[]): void => {
      const base = pos.length / 3;
      pos.push(...a, ...b, ...c, ...d);
      for (let k = 0; k < 4; k++) col.push(orange[0], orange[1], orange[2]);
      idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    };
    for (const j of [0, NC - 1]) {
      for (let i = 0; i < NS; i++) {
        const s0 = i / NS;
        const s1 = (i + 1) / NS;
        const a0 = -m.length / 2 + s0 * m.length;
        const a1 = -m.length / 2 + s1 * m.length;
        const p0 = fromLocal(m, a0, cols[j]);
        const p1 = fromLocal(m, a1, cols[j]);
        const t0 = [p0.x, this.hf.heightAt(p0.x, p0.z) + m.height * s0 * s0, p0.z];
        const t1 = [p1.x, this.hf.heightAt(p1.x, p1.z) + m.height * s1 * s1, p1.z];
        addSkirtQuad(t0, t1, skirtBottom(a0, cols[j], 1.2), skirtBottom(a1, cols[j], 1.2));
      }
    }
    // Face de sortie (chute nette en bout de tremplin).
    for (let j = 0; j < NC - 1; j++) {
      const along = m.length / 2;
      const p0 = fromLocal(m, along, cols[j]);
      const p1 = fromLocal(m, along, cols[j + 1]);
      const g0 = this.hf.heightAt(p0.x, p0.z);
      const g1 = this.hf.heightAt(p1.x, p1.z);
      addSkirtQuad([p0.x, g0 + m.height, p0.z], [p1.x, g1 + m.height, p1.z], [p0.x, g0 - 1.2, p0.z], [p1.x, g1 - 1.2, p1.z]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
    this.addMesh(this.group, geo, mat);
  }

  private buildRail(m: RampModule): void {
    const gy = this.hf.heightAt(m.x, m.z);
    const g = new THREE.Group();
    g.position.set(m.x, 0, m.z);
    g.rotation.y = m.rot;
    const railMat = stdMat(COLORS.rail, { roughness: 0.45, metalness: 0.35 });
    const railTop = stdMat(COLORS.park, { roughness: 0.45, metalness: 0.2 });
    const topY = gy + m.height;
    // Rail principal.
    const rail = new THREE.Mesh(new THREE.BoxGeometry(m.width, 0.14, m.length), railMat);
    rail.position.set(0, topY - 0.02, 0);
    rail.castShadow = true;
    g.add(rail);
    // Bande superieure coloree (fine).
    const strip = new THREE.Mesh(new THREE.BoxGeometry(m.width * 0.96, 0.03, m.length * 0.98), railTop);
    strip.position.set(0, topY + 0.06, 0);
    g.add(strip);
    // Supports.
    const postGeo = new THREE.CylinderGeometry(0.06, 0.07, 1, 6);
    for (const f of [-0.34, 0, 0.34]) {
      const along = f * m.length;
      const wp = fromLocal(m, along, 0);
      const pg = this.hf.heightAt(wp.x, wp.z);
      const h = Math.max(0.1, topY - pg);
      const post = new THREE.Mesh(postGeo, stdMat(COLORS.metal, { metalness: 0.5, roughness: 0.5 }));
      post.scale.y = h;
      post.position.set(0, pg + h / 2, along);
      post.castShadow = true;
      g.add(post);
    }
    this.group.add(g);
  }

  private buildDeck(m: RampModule): void {
    const g = new THREE.Group();
    g.name = 'wingsuitDeck';
    g.position.set(m.x, 0, m.z);
    g.rotation.y = m.rot;
    const topY = m.height;
    const plank = stdMat(COLORS.wood, { roughness: 0.88 });
    const dark = stdMat(COLORS.woodDark, { roughness: 0.9 });
    const metal = stdMat(COLORS.metal, { metalness: 0.5, roughness: 0.5 });

    // Tablier.
    const deck = new THREE.Mesh(new THREE.BoxGeometry(m.width, 0.26, m.length), plank);
    deck.position.set(0, topY - 0.13, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);
    // Poutres longitudinales.
    for (const sx of [-1, 1]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, m.length), dark);
      beam.position.set(sx * (m.width / 2 - 0.25), topY - 0.42, 0);
      beam.castShadow = true;
      g.add(beam);
    }
    // Traverses.
    const nCross = Math.max(3, Math.round(m.length / 3));
    for (let i = 0; i < nCross; i++) {
      const along = -m.length / 2 + 0.6 + (i * (m.length - 1.2)) / (nCross - 1);
      const cross = new THREE.Mesh(new THREE.BoxGeometry(m.width - 0.2, 0.16, 0.18), dark);
      cross.position.set(0, topY - 0.34, along);
      g.add(cross);
    }
    // Pieds + contreventement (vers le terrain, longueur plafonnee pour rester lisible).
    const legGeo = new THREE.BoxGeometry(0.22, 1, 0.22);
    const legPositions: Array<[number, number]> = [
      [-m.width / 2 + 0.35, -m.length / 2 + 1.0],
      [m.width / 2 - 0.35, -m.length / 2 + 1.0],
      [-m.width / 2 + 0.35, m.length / 2 - 1.2],
      [m.width / 2 - 0.35, m.length / 2 - 1.2],
      [-m.width / 2 + 0.35, 0],
      [m.width / 2 - 0.35, 0],
    ];
    for (const [lx, lz] of legPositions) {
      const wp = fromLocal(m, lz, lx);
      const gy = this.hf.heightAt(wp.x, wp.z);
      const topLeg = topY - 0.4;
      const len = Math.min(10, Math.max(0.6, topLeg - gy + 1.2));
      const leg = new THREE.Mesh(legGeo, metal);
      leg.scale.y = len;
      leg.position.set(lx, topLeg - len / 2, lz);
      leg.castShadow = true;
      g.add(leg);
    }
    // Diagonales sous le tablier (cote falaise).
    for (const sx of [-1, 1]) {
      const diag = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, Math.hypot(m.length * 0.35, 3.2)), metal);
      diag.position.set(sx * (m.width / 2 - 0.25), topY - 2.0, 0.6);
      diag.rotation.x = Math.atan2(3.2, m.length * 0.35);
      g.add(diag);
    }
    // Garde-corps lateraux (extremite aval ouverte pour s'elancer).
    const railMat = stdMat(COLORS.orange, { roughness: 0.6 });
    const nPosts = Math.max(4, Math.round(m.length / 2.6));
    for (const sx of [-1, 1]) {
      for (let i = 0; i < nPosts; i++) {
        const along = -m.length / 2 + 0.5 + (i * (m.length - 3.0)) / (nPosts - 1);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.05, 0.1), railMat);
        post.position.set(sx * (m.width / 2 - 0.08), topY + 0.52, along);
        post.castShadow = true;
        g.add(post);
      }
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, m.length - 2.8), railMat);
      rail.position.set(sx * (m.width / 2 - 0.08), topY + 1.05, -0.85);
      g.add(rail);
    }
    // Enseigne d'entree.
    const signPost = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), metal);
    signPost.position.set(-m.width / 2 + 0.25, topY + 1.1, -m.length / 2 + 0.5);
    g.add(signPost);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.75, 0.1), stdMat(COLORS.orange, { roughness: 0.6, emissive: 0x5a2600, emissiveIntensity: 0.5 }));
    sign.position.set(-m.width / 2 + 1.45, topY + 2.0, -m.length / 2 + 0.5);
    sign.castShadow = true;
    g.add(sign);
    this.group.add(g);
  }

  private buildHalfpipe(m: RampModule): void {
    const NA = 14;
    const NL = 18;
    const wall = m.wall ?? m.width * 0.3;
    const start = m.width / 2 - wall;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const white = new THREE.Color(COLORS.snow);
    const edge = new THREE.Color(COLORS.pipeEdge);
    const tmp = new THREE.Color();

    for (let i = 0; i <= NA; i++) {
      const along = -m.length / 2 + (i / NA) * m.length;
      for (let j = 0; j <= NL; j++) {
        const lat = -m.width / 2 + (j / NL) * m.width;
        const p = fromLocal(m, along, lat);
        const h = moduleHeightLocal(m, along, lat) ?? 0;
        pos.push(p.x, this.hf.heightAt(p.x, p.z) + h + 0.06, p.z);
        const a = Math.abs(lat);
        const t = a <= start ? 0 : Math.min(1, (a - start) / wall);
        tmp.copy(white).lerp(edge, t * 0.55);
        col.push(tmp.r, tmp.g, tmp.b);
      }
    }
    for (let i = 0; i < NA; i++) {
      for (let j = 0; j < NL; j++) {
        const a = i * (NL + 1) + j;
        const b = (i + 1) * (NL + 1) + j;
        const c = i * (NL + 1) + j + 1;
        const d = (i + 1) * (NL + 1) + j + 1;
        idx.push(a, b, c, c, b, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, side: THREE.DoubleSide });
    this.addMesh(this.group, geo, mat);
  }

  // ------------------------------------------------------------ sites & zones

  private flag(color: number, poleH: number, flagW = 1): THREE.Group {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, poleH, 6), stdMat(COLORS.pole, { roughness: 0.5 }));
    pole.position.y = poleH / 2;
    pole.castShadow = true;
    g.add(pole);
    const flag = new THREE.Mesh(this.flagGeo, stdMat(color, { roughness: 0.7, side: THREE.DoubleSide }));
    flag.scale.set(flagW, 1, 1);
    flag.position.set(0.72 * flagW * 0.5, poleH - 0.32, 0);
    flag.castShadow = true;
    g.add(flag);
    return g;
  }

  private groundLine(points: Array<[number, number]>, yOffset: number, color: number, closed: boolean, parent: THREE.Object3D): THREE.Line {
    const pts: THREE.Vector3[] = [];
    for (const [x, z] of points) pts.push(new THREE.Vector3(x, this.groundY(x, z) + yOffset, z));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 });
    const line = closed ? new THREE.LineLoop(geo, mat) : new THREE.Line(geo, mat);
    parent.add(line);
    return line;
  }

  private addLaunchSite(s: LaunchSite): void {
    const color = s.discipline === 'wingsuit' ? COLORS.orange : COLORS.green;
    const g = new THREE.Group();
    g.name = `launch-${s.id}`;
    const gy = this.groundY(s.x, s.z);
    // 3 drapeaux autour du point de decollage.
    for (const a of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
      const px = s.x + Math.sin(s.yaw + a) * 2.6;
      const pz = s.z + Math.cos(s.yaw + a) * 2.6;
      const f = this.flag(color, 2.7, 1.1);
      f.position.set(px, this.groundY(px, pz), pz);
      g.add(f);
    }
    // Fleche au sol pointant dans le sens du decollage.
    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    const rx = -fz;
    const rz = fx;
    const arrowPts: number[] = [];
    const add = (d: number, lat: number): void => {
      const x = s.x + fx * d + rx * lat;
      const z = s.z + fz * d + rz * lat;
      arrowPts.push(x, this.groundY(x, z) + 0.12, z);
    };
    add(3.4, 0);
    add(-0.4, 1.3);
    add(-0.4, 0);
    add(-0.4, -1.3);
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.Float32BufferAttribute(arrowPts, 3));
    ag.setIndex([0, 1, 2, 0, 3, 2]);
    ag.computeVertexNormals();
    const arrow = new THREE.Mesh(ag, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }));
    g.add(arrow);
    // Anneau au sol.
    const ringPts: Array<[number, number]> = [];
    const R = s.r * 0.6;
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      ringPts.push([s.x + Math.cos(a) * R, s.z + Math.sin(a) * R]);
    }
    this.groundLine(ringPts, 0.18, color, true, g);
    void gy;
    this.group.add(g);
  }

  private addLandingZone(l: LandingZone): void {
    const color = l.summit ? COLORS.gold : COLORS.green;
    const g = new THREE.Group();
    g.name = `landing-${l.id}`;
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = l.x + Math.cos(a) * l.r;
      const pz = l.z + Math.sin(a) * l.r;
      const f = this.flag(color, 2.8, 1.15);
      f.position.set(px, this.hf.heightAt(px, pz), pz);
      f.rotation.y = a;
      g.add(f);
    }
    const ringPts: Array<[number, number]> = [];
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      ringPts.push([l.x + Math.cos(a) * l.r, l.z + Math.sin(a) * l.r]);
    }
    this.groundLine(ringPts, 0.35, color, true, g);
    // Manche a air au centre.
    const gy = this.hf.heightAt(l.x, l.z);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 5, 6), stdMat(COLORS.pole, { roughness: 0.5 }));
    mast.position.set(l.x, gy + 2.5, l.z);
    mast.castShadow = true;
    g.add(mast);
    const sock = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 1.7, 8, 1, true),
      stdMat(COLORS.orange, { roughness: 0.7, side: THREE.DoubleSide }),
    );
    sock.position.set(l.x + 0.85, gy + 4.7, l.z);
    sock.rotation.z = -Math.PI / 2;
    g.add(sock);
    this.group.add(g);
  }

  private addAirCurrent(c: AirCurrent): void {
    const warm = c.strength > 0;
    const color = warm ? 0xffb86b : 0x7ab8ff;
    const h = Math.max(1, c.y1 - c.y0);
    const geo = new THREE.CylinderGeometry(c.r, c.r, h, 20, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: warm ? 0.07 : 0.06,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: true,
    });
    const cyl = new THREE.Mesh(geo, mat);
    cyl.position.set(c.x, (c.y0 + c.y1) / 2, c.z);
    cyl.renderOrder = 3;
    cyl.frustumCulled = true;
    this.group.add(cyl);
    const wire = new THREE.Mesh(
      new THREE.CylinderGeometry(c.r * 0.985, c.r * 0.985, h, 12, 3, true),
      new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: warm ? 0.045 : 0.035, depthWrite: false, fog: true }),
    );
    wire.position.copy(cyl.position);
    wire.renderOrder = 3;
    this.group.add(wire);
  }

  private addTrack(t: Track): void {
    const color = t.discipline === 'sled' ? COLORS.red : COLORS.yellow;
    const g = new THREE.Group();
    g.name = `track-${t.id}`;
    const pts = t.points;
    if (pts.length < 2) return;
    // Ligne au sol (echantillonnee).
    const line: Array<[number, number]> = [];
    const n = pts.length;
    const segs = t.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 14));
      for (let k = 0; k < steps; k++) {
        const f = k / steps;
        line.push([a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f]);
      }
    }
    if (!t.closed) line.push([pts[n - 1].x, pts[n - 1].z]);
    this.groundLine(line, 0.35, color, t.closed, g);
    // Poles + drapeaux.
    let idx = 0;
    for (let i = 0; i < segs; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      for (const p of [a, mid]) {
        const f = this.flag(color, 1.9, 0.8);
        f.position.set(p.x, this.hf.heightAt(p.x, p.z), p.z);
        f.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2;
        g.add(f);
        idx++;
      }
    }
    void idx;
    this.group.add(g);
  }

  private addPoi(p: Poi): void {
    const g = new THREE.Group();
    g.position.set(p.x, p.y, p.z);
    const stone = stdMat(COLORS.stone, { roughness: 0.95, flatShading: true });
    const sizes: Array<[number, number, number, number]> = [
      [1.3, 0.35, 1.3, 0.17],
      [1.0, 0.32, 1.0, 0.5],
      [0.7, 0.3, 0.7, 0.8],
    ];
    for (const [w, h, d, y] of sizes) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stone);
      b.position.y = y;
      b.castShadow = true;
      b.receiveShadow = true;
      g.add(b);
    }
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.4, 6), stdMat(COLORS.pole, { roughness: 0.5 }));
    mast.position.y = 2.1;
    g.add(mast);
    const flag = new THREE.Mesh(this.flagGeo, stdMat(COLORS.gold, { roughness: 0.7, side: THREE.DoubleSide }));
    flag.position.set(0.38, 3.05, 0);
    g.add(flag);
    this.group.add(g);
  }

  // ------------------------------------------------------------------ portes

  get gateCount(): number {
    return this.gates.length;
  }

  setActivity(def: ActivityDef | null): void {
    for (const gm of this.gateMeshes) gm.geom.dispose();
    this.gateMeshes.length = 0;
    for (const v of this.gateViews) {
      v.mat.dispose();
      v.lineMat.dispose();
    }
    this.gateViews = [];
    this.gates = def ? def.gates : [];
    this.nextIndex = -1;
    while (this.gateGroup.children.length > 0) {
      const c = this.gateGroup.children[0];
      this.gateGroup.remove(c);
    }
    const gates = this.gates;
    for (let i = 0; i < gates.length; i++) {
      const gate = gates[i];
      const prev = gates[i - 1] ?? null;
      const next = gates[i + 1] ?? null;
      const ref = next ?? prev ?? { x: gate.x, z: gate.z + 10 };
      let dx = ref.x - gate.x;
      let dz = ref.z - gate.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const rx = -dz;
      const rz = dx;
      const mat = new THREE.MeshStandardMaterial({
        color: COLORS.cyan,
        emissive: COLORS.cyanEmissive,
        emissiveIntensity: 0.8,
        roughness: 0.4,
        metalness: 0.2,
        transparent: true,
        opacity: 0.95,
      });
      const lineMat = new THREE.LineBasicMaterial({ color: COLORS.cyan, transparent: true, opacity: 0.9 });
      const view: GateView = { mat, lineMat, poles: [], flags: [] };

      if (gate.air) {
        const geo = new THREE.TorusGeometry(gate.r, 0.55, 8, 28);
        const ring = new THREE.Mesh(geo, mat);
        ring.position.set(gate.x, gate.y, gate.z);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(dx, 0, dz).normalize());
        ring.quaternion.copy(q);
        this.markGateMesh(ring);
        this.gateGroup.add(ring);
        view.ring = ring;
        view.baseQuat = q;
        // Petit losange central pour repere de loin.
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 0), mat);
        core.position.copy(ring.position);
        this.markGateMesh(core);
        this.gateGroup.add(core);
      } else {
        const H = 4.2;
        const poleGeo = new THREE.CylinderGeometry(0.07, 0.08, H, 6);
        const tops: THREE.Vector3[] = [];
        for (const s of [-1, 1]) {
          const px = gate.x + rx * s * gate.r;
          const pz = gate.z + rz * s * gate.r;
          const gy = this.hf.heightAt(px, pz);
          const pole = new THREE.Mesh(poleGeo, mat);
          pole.position.set(px, gy + H / 2, pz);
          this.markGateMesh(pole);
          this.gateGroup.add(pole);
          view.poles.push(pole);
          const flag = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.55, 0.06), mat);
          flag.position.set(px, gy + H - 0.4, pz);
          this.markGateMesh(flag);
          this.gateGroup.add(flag);
          view.flags.push(flag);
          tops.push(new THREE.Vector3(px, gy + H - 0.1, pz));
        }
        const lg = new THREE.BufferGeometry().setFromPoints(tops);
        const line = new THREE.Line(lg, lineMat);
        this.gateGroup.add(line);
        this.gateMeshes.push({ mesh: line as unknown as THREE.Mesh, geom: lg });
      }
      this.gateViews.push(view);
    }
    if (this.gateViews.length > 0) this.setNextGate(0);
  }

  setNextGate(index: number): void {
    this.nextIndex = index;
    for (let i = 0; i < this.gateViews.length; i++) {
      const v = this.gateViews[i];
      const ring = v.ring;
      if (i < index) {
        v.mat.color.setHex(COLORS.gray);
        v.mat.emissive.setHex(0x000000);
        v.mat.emissiveIntensity = 0;
        v.mat.opacity = 0.32;
        v.lineMat.color.setHex(COLORS.gray);
        v.lineMat.opacity = 0.32;
        if (ring) ring.scale.setScalar(1);
      } else if (i === index) {
        v.mat.color.setHex(COLORS.cyan);
        v.mat.emissive.setHex(COLORS.cyanEmissive);
        v.mat.emissiveIntensity = 1.25;
        v.mat.opacity = 1;
        v.lineMat.color.setHex(COLORS.cyan);
        v.lineMat.opacity = 1;
        if (ring) ring.scale.setScalar(1.07);
      } else {
        v.mat.color.setHex(COLORS.cyan);
        v.mat.emissive.setHex(COLORS.cyanEmissive);
        v.mat.emissiveIntensity = 0.55;
        v.mat.opacity = 0.88;
        v.lineMat.color.setHex(COLORS.cyan);
        v.lineMat.opacity = 0.8;
        if (ring) ring.scale.setScalar(1);
      }
    }
  }

  update(time: number): void {
    const i = this.nextIndex;
    if (i < 0 || i >= this.gateViews.length) return;
    const v = this.gateViews[i];
    const pulse = 1.0 + Math.sin(time * 4.2) * 0.35;
    v.mat.emissiveIntensity = pulse + 0.4;
    if (v.ring) {
      // Leger balancement visuel de l'anneau (autour de son axe local z).
      const sway = Math.sin(time * 2.1) * 0.05;
      if (v.baseQuat) {
        v.ring.quaternion.copy(v.baseQuat);
        v.ring.rotateZ(sway);
      }
    }
    void this.staticMat;
  }
}
