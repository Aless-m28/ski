import * as THREE from 'three';
import type { TerrainLike } from '../physics/Terrain';
import type { RigState } from '../disciplines/types';
import type { Slots } from './models';
import { clamp, damp } from '../world/Random';
import {
  Body,
  makeMats,
  placeBasis,
  solveJoint,
  tmpA,
  tmpC,
  tmpD,
  tmpX,
  tmpY,
  tmpZ,
  Y,
  NEUTRAL_ANIM,
  type AnimInput,
  type AnimatedModel,
  type PoseDebug,
} from './SkierRig';

// ============================================================ SNOWBOARD

export function buildSnowboardRig(slots: Slots, terrain: TerrainLike): AnimatedModel {
  const group = new THREE.Group();
  group.name = 'snowboard-rig';
  const board = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const deck = new THREE.Mesh(geo, slots.primary);
  deck.scale.set(0.28, 0.032, 1.46);
  deck.castShadow = true;
  board.add(deck);
  const stripe = new THREE.Mesh(geo, slots.accent);
  stripe.scale.set(0.285, 0.016, 0.44);
  stripe.position.set(0, 0.008, 0.02);
  board.add(stripe);
  const tipA = new THREE.Mesh(geo, slots.accent);
  tipA.scale.set(0.28, 0.028, 0.3);
  tipA.position.set(0, 0.065, 0.84);
  tipA.rotation.x = -0.38;
  tipA.castShadow = true;
  board.add(tipA);
  const tipB = new THREE.Mesh(geo, slots.accent);
  tipB.scale.set(0.28, 0.028, 0.3);
  tipB.position.set(0, 0.065, -0.84);
  tipB.rotation.x = 0.38;
  tipB.castShadow = true;
  board.add(tipB);
  for (const z of [0.27, -0.27]) {
    const bind = new THREE.Mesh(geo, slots.secondary);
    bind.scale.set(0.2, 0.07, 0.26);
    bind.position.set(0, 0.055, z);
    bind.castShadow = true;
    board.add(bind);
    const hi = new THREE.Mesh(geo, slots.gear);
    hi.scale.set(0.05, 0.2, 0.24);
    hi.position.set(0.105, 0.15, z);
    hi.rotation.z = -0.35;
    board.add(hi);
  }
  group.add(board);

  // Le personnage est construit dans un repere tourne de 90 deg (stance en travers).
  const rig = new THREE.Group();
  group.add(rig);
  const frame = new THREE.Group();
  frame.rotation.y = Math.PI / 2;
  rig.add(frame);
  const mats = makeMats(slots);
  const body = new Body(mats);
  frame.add(body.g);
  frame.position.set(0, 0.06, 0);

  let input: AnimInput = NEUTRAL_ANIM;
  let time = 0;
  let crouch = 0.3;
  let air = 0;
  let crash = 0;
  let getUp = 0;
  let absorb = 0;
  let prevMode: RigState['mode'] = 'ground';
  let prevLandings = 0;
  let grab = 0;
  let tumble = 0;
  let boardRot = 0;
  let prevYaw = 0;
  const scarfAnchor = new THREE.Vector3();
  const scarfWind = new THREE.Vector3();
  const dbg: PoseDebug = {
    crouch: 0.3, lean: 0, hipX: 0, hipY: 0.9, torsoLean: 0.3, kneeL: 0, kneeR: 0, armL: 0, armR: 0, skiRoll: 0, snowplow: 0,
    plantL: 0, plantR: 0, plantCount: 0, crash: 0, getUp: 0, scarf: 0, grab: 0, air: 0, footLift: 0,
  };

  function pose(v: RigState, dt: number): void {
    time += dt;
    const speedF = clamp(v.speed / 24, 0, 1);
    const slipF = clamp(Math.abs(v.slip) / 6, 0, 1);
    const steer = clamp(v.edge, -1, 1);

    if (v.mode !== prevMode) {
      if (v.mode === 'crashed') {
        crash = 0.0001;
        tumble = 0;
      } else if (prevMode === 'crashed') getUp = 0.85;
      prevMode = v.mode;
    }
    if (v.landings !== prevLandings) {
      prevLandings = v.landings;
      absorb = clamp(0.35 + v.lastImpact * 0.09, 0.35, 1);
    }
    // En l'air : rotation du corps selon le cap (figures) et grab.
    let dyaw = v.yaw - prevYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    prevYaw = v.yaw;
    air = damp(air, v.mode === 'air' ? 1 : 0, 9, dt);
    crash = v.mode === 'crashed' ? Math.min(1, crash + dt * 4.2) : damp(crash, 0, 14, dt);
    tumble = v.mode === 'crashed' ? Math.min(2.4, tumble + dt * 5.5) : 0;
    getUp = Math.max(0, getUp - dt);
    absorb = Math.max(0, absorb - dt * 2.6);
    if (v.mode === 'air') boardRot = damp(boardRot, 0, 5, dt);
    else boardRot += dyaw * (1 - air);
    grab = air > 0.5 && input.steer !== 0 ? damp(grab, 1, 7, dt) : damp(grab, 0, 9, dt);

    const targetCrouch = clamp(0.3 + speedF * 0.12 + Math.abs(steer) * 0.18 + slipF * 0.16 + absorb * 0.3 + air * 0.14 + (input.brake ? 0.22 : 0), 0.12, 0.95);
    crouch = getUp > 0 ? damp(crouch, 0.55, 8, dt) : damp(crouch, targetCrouch, 9, dt);
    const lean = damp(dbg.lean, -steer * 0.3 * (0.4 + speedF * 0.6), 8, dt);

    // Repere du rider (tourne de 90 deg) : x = vers l'avant de la planche, z = vers la carre talons.
    const hipY = 0.9 - crouch * 0.36;
    const hipX = -steer * 0.1;
    const hipZ = -0.03;
    const hipL = new THREE.Vector3(hipX + 0.1, hipY, hipZ);
    const hipR = new THREE.Vector3(hipX - 0.1, hipY, hipZ);
    const pelvis = new THREE.Vector3(hipX, hipY + 0.02, hipZ);
    const torsoPitch = 0.28 + speedF * 0.16 + Math.abs(steer) * 0.14 + crouch * 0.25 + grab * 0.3;
    const shoulderX = hipX + lean * 0.25 - steer * 0.08;
    const shoulderY = hipY + Math.cos(torsoPitch) * 0.5;
    const shoulderZ = hipZ + Math.sin(torsoPitch) * 0.5 - grab * 0.1;
    const shoulderC = new THREE.Vector3(shoulderX, shoulderY, shoulderZ);
    const shoulderL = new THREE.Vector3(shoulderX + 0.2, shoulderY - 0.035, shoulderZ);
    const shoulderR = new THREE.Vector3(shoulderX - 0.2, shoulderY - 0.035, shoulderZ);
    const head = new THREE.Vector3(shoulderX + lean * 0.1, shoulderY + 0.25, shoulderZ + 0.05);

    // Pieds : fixes sur la planche (x = +/-0.27 dans le repere du rider) + lift en l'air.
    const lift = air * (0.16 + 0.1 * Math.sin(time * 3)) + absorb * -0.02;
    const footL = new THREE.Vector3(0.27, -hipY + 0.14 + lift, 0.02);
    const footR = new THREE.Vector3(-0.27, -hipY + 0.14 + lift, 0.02);
    const kneeL = new THREE.Vector3();
    const kneeR = new THREE.Vector3();
    solveJoint(hipL, footL, 0.47, 0.49, new THREE.Vector3(0.25 - steer * 0.25, 0.05, 1), kneeL);
    solveJoint(hipR, footR, 0.47, 0.49, new THREE.Vector3(-0.25 - steer * 0.25, 0.05, 1), kneeR);

    // Bras : ouverts en equilibre ; grab : main avant attrape la carre.
    const handL = new THREE.Vector3(shoulderX + 0.42, shoulderY - 0.24, shoulderZ + 0.14);
    const handR = new THREE.Vector3(shoulderX - 0.42, shoulderY - 0.24, shoulderZ + 0.14);
    handL.y -= steer * 0.14;
    handR.y += steer * 0.14;
    if (grab > 0.001) {
      tmpD.set(0.06, -hipY + 0.13, 0.06);
      handL.lerp(tmpD, grab * 0.85);
      handR.lerp(tmpD, grab * 0.55);
    }
    const elbowL = new THREE.Vector3();
    const elbowR = new THREE.Vector3();
    solveJoint(shoulderL, handL, 0.3, 0.3, new THREE.Vector3(1, -0.2, -0.5), elbowL);
    solveJoint(shoulderR, handR, 0.3, 0.3, new THREE.Vector3(-1, -0.2, -0.5), elbowR);

    body.ball('pelvis', pelvis, 1);
    body.joints.pelvis.scale.set(0.21, 0.15, 0.19);
    tmpD.copy(shoulderC).sub(pelvis).normalize();
    body.joints.torso.position.copy(pelvis).lerp(shoulderC, 0.56);
    body.joints.torso.quaternion.setFromUnitVectors(Y, tmpD);
    body.joints.torso.scale.set(1, 0.78, 1);
    body.joints.chest.position.copy(pelvis).lerp(shoulderC, 0.62).add(tmpC.set(0, 0, -0.17));
    body.joints.chest.quaternion.copy(body.joints.torso.quaternion);
    body.joints.pack.position.copy(pelvis).lerp(shoulderC, 0.6).add(tmpC.set(0, 0, -0.21));
    body.joints.pack.quaternion.copy(body.joints.torso.quaternion);
    body.joints.head.position.copy(head);
    body.joints.head.rotation.set(torsoPitch * 0.8, 0, -lean * 0.5);

    body.ball('hipL', hipL, 0.105);
    body.ball('hipR', hipR, 0.105);
    body.bone('thighL', hipL, kneeL, 0.095);
    body.bone('thighR', hipR, kneeR, 0.095);
    body.ball('kneeL', kneeL, 0.085);
    body.ball('kneeR', kneeR, 0.085);
    body.bone('shinL', kneeL, footL, 0.075);
    body.bone('shinR', kneeR, footR, 0.075);
    body.joints.bootL.scale.set(0.1, 0.07, 0.075);
    body.joints.bootL.position.copy(footL);
    body.joints.bootR.scale.set(0.1, 0.07, 0.075);
    body.joints.bootR.position.copy(footR);
    body.ball('shoulderL', shoulderL, 0.1);
    body.ball('shoulderR', shoulderR, 0.1);
    body.bone('upperArmL', shoulderL, elbowL, 0.068);
    body.bone('upperArmR', shoulderR, elbowR, 0.068);
    body.ball('elbowL', elbowL, 0.07);
    body.ball('elbowR', elbowR, 0.07);
    body.bone('forearmL', elbowL, handL, 0.058);
    body.bone('forearmR', elbowR, handR, 0.058);
    body.ball('handL', handL, 0.068);
    body.ball('handR', handR, 0.068);
    for (const n of ['poleL', 'poleR', 'poleLBasket', 'poleRBasket']) body.joints[n].visible = false;

    // ---------------- planche sur le terrain
    const sx = Math.sin(v.yaw);
    const sz = Math.cos(v.yaw);
    const rx = -sz;
    const rz = sx;
    const half = 0.72;
    if (v.mode === 'air' || v.mode === 'flying') {
      const p = v.pitch * 0.8;
      const cp = Math.cos(p);
      tmpZ.set(sx * cp, Math.sin(p), sz * cp).normalize();
      tmpY.set(0, 1, 0);
      tmpX.crossVectors(tmpY, tmpZ).normalize();
      tmpY.crossVectors(tmpZ, tmpX).normalize();
      placeBasis(board, v.pos.x, v.pos.y + 0.04, v.pos.z, tmpX, tmpY, tmpZ, v.edge * 0.42, tmpZ);
    } else {
      const hF = terrain.heightAt(v.pos.x + sx * half, v.pos.z + sz * half);
      const hB = terrain.heightAt(v.pos.x - sx * half, v.pos.z - sz * half);
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      tmpZ.set(sx * 2 * half, hF - hB, sz * 2 * half).normalize();
      const n = terrain.normalAt(v.pos.x, v.pos.z, tmpA);
      tmpY.set(n.x, n.y, n.z);
      tmpX.crossVectors(tmpY, tmpZ);
      if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
      tmpX.normalize();
      tmpY.crossVectors(tmpZ, tmpX).normalize();
      const roll = v.edge * 0.46 + (v.mode === 'crashed' ? 0.75 : 0);
      placeBasis(board, v.pos.x, Math.max(hC, v.pos.y - 0.25) + 0.04, v.pos.z, tmpX, tmpY, tmpZ, roll, tmpZ);
    }

    // ---------------- transformation globale
    const getUpK = getUp > 0 ? clamp(getUp / 0.85, 0, 1) : 0;
    const lie = Math.max(crash * 0.9, getUpK * 0.9);
    rig.position.set(v.pos.x, v.pos.y, v.pos.z);
    rig.rotation.set(0, v.yaw, 0);
    body.g.rotation.set(-lean * 0.45 - lie * 0.8 - air * 0.1, steer * 0.25, -lean * 0.5 + (crash > 0 ? -1.1 * crash * Math.min(1, tumble) : getUpK * -1.05));
    body.g.position.y = 0.06 + lie * 0.16 - crash * 0.12;

    scarfAnchor.set(head.x, head.y - 0.16, head.z - 0.11);
    scarfWind.set(0, 0.05 + 0.18 * (1 - clamp(v.speed / 25, 0, 1)), -(0.35 + clamp(v.speed / 30, 0, 1) * 1.1));
    // Le vent est exprime dans le repere du rider (tourne) : arriere du rider = +z local... on projette.
    const sw = body.updateScarf(scarfAnchor, scarfWind, dt, time);

    dbg.crouch = crouch;
    dbg.lean = lean;
    dbg.hipX = hipX;
    dbg.hipY = hipY;
    dbg.torsoLean = torsoPitch;
    dbg.kneeL = (hipL.distanceTo(footL) - 0.96) / 0.96;
    dbg.kneeR = (hipR.distanceTo(footR) - 0.96) / 0.96;
    dbg.armL = handL.y - shoulderL.y;
    dbg.armR = handR.y - shoulderR.y;
    dbg.skiRoll = v.edge * 0.46;
    dbg.snowplow = 0;
    dbg.crash = crash;
    dbg.getUp = getUp;
    dbg.scarf = sw;
    dbg.grab = grab;
    dbg.air = air;
  }

  const refreshLook = (): void => {
    if (slots.look) body.applyLook(slots.look.style);
  };
  refreshLook();
  return {
    group,
    slots,
    hideInFP: [rig],
    setInput(i: AnimInput) {
      input = i;
    },
    pose(): PoseDebug {
      return { ...dbg };
    },
    refreshLook,
    update(v: RigState, dt: number) {
      pose(v, dt);
      rig.updateMatrixWorld(true);
    },
  };
}
