import * as THREE from 'three';
import type { Game } from './Game';
import { CAMERA_MODES, QUALITY_PRESETS, type CameraMode, type QualityName } from './Settings';

export function applyCamera(mode: CameraMode, g: Game) : void {
    g.settings.data.camera = mode;
    g.rig.setMode(mode);
    g.player.setFirstPerson(mode === 'fp');
}

export function setCamera(mode: CameraMode, g: Game) : void {
    g.applyCamera(mode);
    g.settings.save();
    g.refreshMenu();
    g.hud.toast(`Caméra : ${CAMERA_MODES.find((c) => c.id === mode)?.label} (V)`);
}

export function setQuality(q: QualityName, g: Game) : void {
    g.applyQuality(q, true);
    g.settings.save();
    g.refreshMenu();
    g.hud.toast(`Qualité graphique : ${QUALITY_PRESETS[q].label}`);
}

export function applyQuality(q: QualityName, notifyStreamer: boolean, g: Game) : void {
    g.settings.data.quality = q;
    const preset = QUALITY_PRESETS[q];
    g.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    g.renderer.shadowMap.enabled = preset.shadows;
    g.sky.applyOptions({
      shadows: preset.shadows,
      clouds: preset.clouds,
      shadowMapSize: preset.shadowMapSize,
      shadowRadius: preset.shadowRadius,
    });
    g.fogBase = preset.fogDensity;
    g.scene.fog = new THREE.FogExp2(g.sky.fogColor().getHex(), preset.fogDensity);
    g.streamer.quality = { ...preset.stream };
    g.posts.setOptions(preset.post);
    g.posts.setSize(window.innerWidth, Math.max(1, window.innerHeight), Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    g.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m.needsUpdate = true;
      }
    });
    if (notifyStreamer) {
      g.streamer.update(g.rig.camera.position.x, g.rig.camera.position.z, g.elapsed + 1);
    }
    g.onResize();
}

export function onResize(g: Game) : void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    g.renderer.setSize(w, h, false);
    const preset = QUALITY_PRESETS[g.settings.data.quality];
    g.posts.setSize(w, h, Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    g.rig.camera.aspect = w / h;
    g.rig.camera.updateProjectionMatrix();
}

export function updateWorldStreaming(g: Game) : void {
    const cam = g.rig.camera;
    if (!g.liftSys.ride()) g.rig.lateral = 0;
    g.streamer.update(cam.position.x, cam.position.z, g.elapsed);
    const v = g.liftSys.ride() ? g.rideView : g.dm.view();
    g.sky.update(cam, v.pos.x, v.pos.y, v.pos.z);
}
