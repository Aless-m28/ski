import * as THREE from 'three';
import type { BuildingSite } from '../world/Heightfield';
import type { BuildingDef } from '../world/WorldProps';

/** Construit les refuges de montagne (petits chalets en bois) et leurs volumes de collision. */
export function createBuildings(sites: BuildingSite[]): { group: THREE.Group; defs: BuildingDef[] } {
  const group = new THREE.Group();
  group.name = 'buildings';
  const defs: BuildingDef[] = [];

  const wood = new THREE.MeshStandardMaterial({ color: 0x6e4a2e, roughness: 0.9 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.9 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x8b8882, roughness: 0.95 });
  const roofSnow = new THREE.MeshStandardMaterial({ color: 0xf1f5fb, roughness: 0.85 });
  const door = new THREE.MeshStandardMaterial({ color: 0x2f1d10, roughness: 0.9 });
  const windowMat = new THREE.MeshStandardMaterial({ color: 0x22364d, roughness: 0.3, metalness: 0.2 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.8 });

  const W = 7;
  const D = 9;
  const H = 4.2;

  for (const s of sites) {
    const hut = new THREE.Group();
    hut.position.set(s.x, s.y - 0.4, s.z);
    hut.rotation.y = s.rot;

    // Soubassement en pierre (porte sur la pente).
    const base = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 2.4, D + 0.5), stone);
    base.position.y = -0.6;
    base.castShadow = true;
    base.receiveShadow = true;
    hut.add(base);

    // Murs en bois.
    const walls = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wood);
    walls.position.y = H / 2 + 0.5;
    walls.castShadow = true;
    walls.receiveShadow = true;
    hut.add(walls);

    // Poutres d'angle decoratives.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, H + 0.1, 0.28), woodDark);
        post.position.set(sx * (W / 2 - 0.05), H / 2 + 0.5, sz * (D / 2 - 0.05));
        hut.add(post);
      }
    }

    // Toit a deux pans (faitage le long de z), avec neige dessus.
    const slope = 0.62;
    const panW = Math.hypot(W / 2 + 0.7, (W / 2 + 0.7) * Math.tan(slope)) + 0.15;
    const roofBaseY = H + 0.5;
    const ridgeY = roofBaseY + (W / 2 + 0.55) * Math.tan(slope);
    for (const side of [-1, 1]) {
      const pan = new THREE.Mesh(new THREE.BoxGeometry(panW, 0.22, D + 1.3), woodDark);
      pan.position.set(side * (W / 4 + 0.3), roofBaseY + (W / 4 + 0.3) * Math.tan(slope), 0);
      pan.rotation.z = -side * slope;
      pan.castShadow = true;
      pan.receiveShadow = true;
      hut.add(pan);

      const snow = new THREE.Mesh(new THREE.BoxGeometry(panW * 0.96, 0.24, D + 1.26), roofSnow);
      snow.position.copy(pan.position);
      snow.position.y += 0.24;
      snow.position.x -= side * 0.05;
      snow.rotation.z = -side * slope;
      snow.castShadow = true;
      snow.receiveShadow = true;
      hut.add(snow);
    }
    // Pignon (triangle approxime par une cale sous le faitage).
    const gable = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, 0.5, D - 0.4), wood);
    gable.position.y = ridgeY - 0.45;
    hut.add(gable);

    // Cheminee.
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.9, 0.7), stone);
    chimney.position.set(W * 0.22, ridgeY + 0.35, -D * 0.22);
    chimney.castShadow = true;
    hut.add(chimney);
    const chimneyCap = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 0.95), roofSnow);
    chimneyCap.position.set(W * 0.22, ridgeY + 1.38, -D * 0.22);
    hut.add(chimneyCap);

    // Porte (face avant, cote +z) et fenetres.
    const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.15, 0.14), door);
    doorMesh.position.set(-0.9, 1.58, D / 2 + 0.05);
    hut.add(doorMesh);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 0.2), trim);
    lintel.position.set(-0.9, 2.74, D / 2 + 0.07);
    hut.add(lintel);
    for (const wx of [1.2, -1.2]) {
      for (const wz of [-D / 2 - 0.06, D / 2 + 0.06]) {
        if (wz > 0 && wx < 0) continue;
        const win = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 0.12), windowMat);
        win.position.set(wx, 2.6, wz);
        hut.add(win);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.16), trim);
        frame.position.set(wx, 2.08, wz);
        hut.add(frame);
      }
    }
    // Enseigne au-dessus de la porte.
    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 0.1), trim);
    sign.position.set(1.2, 3.65, D / 2 + 0.07);
    hut.add(sign);

    group.add(hut);

    defs.push({
      name: s.name,
      x: s.x,
      y: s.y,
      z: s.z,
      rot: s.rot,
      w: W,
      d: D,
      h: H,
      r: Math.hypot(W, D) / 2 * 0.86,
      base: s.y - 3,
      top: s.y + ridgeY + 1.0,
    });
  }
  return { group, defs };
}
