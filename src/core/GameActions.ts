import type { Game } from './Game';
import { downhillAt } from '../world/WorldFeatures';
import { LiftSystem, LIFT_KIND_LABEL, type LiftDef, type LiftKind } from '../world/Lifts';
import { DISCIPLINE_META } from '../equipment/Equipment';
import type { MapDest } from '../ui/Destinations';
import { trackMetric } from './ProgressionFlow';
import { announceUnlocks } from './ActivityFlow';

/** Hauteur du joueur au-dessus du sol (m) quand il est sur une remontee. */
export const LIFT_HANG: Record<LiftKind, number> = {
  gondola: 5.2,
  cablecar: 7.5,
  chairlift: 3.4,
  drag: 0.05,
  carpet: 0.08,
  funicular: 0.25,
};

export function updateDestBanner(dt: number, g: Game) : void {
    if (g.destBannerT > 0) {
      g.destBannerT -= dt;
      if (g.destBannerT <= 0) g.hud.setDest(null);
    }
}

export function embarkLift(lift: LiftDef, side: 'bottom' | 'top', g: Game) : void {
    const v = g.dm.view();
    if (v.mode !== 'ground') {
      g.hud.toast('Impossible d’embarquer maintenant', 1800);
      return;
    }
    if (g.runner.run) g.stopActivity();
    g.liftSys.start(lift, side);
    const before = g.progress.level();
    const first = g.progress.rideLift(lift.id);
    let msg = `Embarquement : ${lift.name} (${LIFT_KIND_LABEL[lift.kind]}) — E pour descendre`;
    if (first.first) msg += ` · Première remontée : +${first.xp} XP`;
    if (g.progress.level() > before) msg += ` · Niveau ${g.progress.level()} atteint !` + announceUnlocks(before, g.progress.level());
    g.hud.toast(msg, 3000);
    trackMetric(g, 'lifts', 1);
    g.rig.reset();
}

export function updateDestBannerLegacy(): void {
    // (reserve)
}

export function stepLiftRide(ride: NonNullable<ReturnType<LiftSystem['ride']>>, dt: number, time: number, g: Game) : void {
    const lift = ride.lift;
    const arrival = ride.side === 'bottom' ? lift.top : lift.bottom;
    const arrivalName = ride.side === 'bottom' ? lift.topName : lift.bottomName;
    let arrived = false;
    if (g.input.consumePressed('KeyE')) {
      // Descente volontaire a mi-parcours.
      g.liftSys.stop();
      const px = ride.x;
      const pz = ride.z;
      g.placeAt(g.dm.current, px, pz, ride.yaw, 0);
      g.hud.toast(`Descente de la remontée : ${lift.name}`, 2000);
      g.hud.setLift(null);
      return;
    }
    arrived = g.liftSys.step(dt);
    const r = g.liftSys.ride() ?? ride;

    // Vue synthetique du joueur transporte par la remontee.
    const base = g.dm.view();
    const rv = g.rideView;
    rv.pos = rv.pos ?? { x: 0, y: 0, z: 0 };
    rv.pos.x = r.x;
    rv.pos.y = r.y + LIFT_HANG[lift.kind];
    rv.pos.z = r.z;
    rv.yaw = r.yaw;
    rv.speed = lift.speed;
    rv.mode = 'ground';
    rv.grounded = true;
    rv.lean = 0;
    rv.edge = 0;
    rv.slip = 0;
    rv.carve = 0;
    rv.pitch = 0;
    rv.slopeAngle = base.slopeAngle;
    rv.snow = base.snow;
    rv.crashTimer = 0;
    rv.crashReason = '';
    rv.lastImpact = 0;
    rv.jumps = base.jumps;
    rv.landings = base.landings;
    rv.crashes = base.crashes;
    rv.distance = base.distance;
    rv.maxSpeed = base.maxSpeed;
    rv.deploy = 0;
    rv.climb = 0;
    rv.agl = LIFT_HANG[lift.kind];

    const mouse = g.input.consumeMouse();
    if (mouse.dx !== 0 || mouse.dy !== 0) g.rig.addMouse(mouse.dx, mouse.dy);
    const wheel = g.input.consumeWheel();
    if (wheel !== 0) g.rig.addZoom(wheel);
    // Decale la camera 3e personne sur le cote : le cable et les sieges ne la traversent plus.
    g.rig.lateral = 3.2;
    g.rig.update(rv, dt, time);
    // Pose du skieur sur la remontee : debout, bras le long du corps.
    g.player.setAnimInput({ steer: 0, forward: false, back: false, tuck: false, brake: false, jump: false });
    g.player.update(g.dm.current, rv, dt);
    g.spray.update(rv, false, dt, g.terrain);
    g.updateWorldStreaming();

    g.updateGps(rv, dt, time);

    g.hudTimer += dt;
    if (g.hudTimer >= 0.08) {
      g.hudTimer = 0;
      const remaining = Math.max(0, Math.ceil(r.remaining));
      const mm = Math.floor(remaining / 60);
      const ss = remaining % 60;
      g.hud.setLift({
        name: lift.name,
        kind: LIFT_KIND_LABEL[lift.kind],
        remaining: `${mm}:${ss.toString().padStart(2, '0')}`,
        arrival: arrivalName,
      });
      g.hud.update(rv, {
        massif: `${g.hf.massifNameAt(rv.pos.x, rv.pos.z)} · ${Math.round(g.fps)} i/s`,
        camera: g.rig.mode,
        hint: 'E — Descendre de la remontée',
        checkpointName: g.checkpoint?.name ?? null,
      });
      g.updateDisciplineHud();
      g.updateActivityHud();
      g.updateTrailHud();
    }
    if (g.destBannerT > 0) {
      g.destBannerT -= dt;
      if (g.destBannerT <= 0) g.hud.setDest(null);
    }

    if (arrived) {
      // Arrivee en gare : le joueur descend et se place face a la pente.
      g.liftSys.stop();
      g.hud.setLift(null);
      const down = downhillAt(g.hf, arrival.x, arrival.z);
      const yaw = down.slope > 0.05 ? down.yaw : arrival.yaw;
      g.placeAt(g.dm.current, arrival.x, arrival.z, yaw, 1.2);
      g.hud.toast(`Arrivée : ${arrivalName} (${Math.round(arrival.y)} m)`, 3000);
    }
}

export function teleportTo(dest: MapDest, g: Game) : void {
    if (g.phase !== 'map' || g.teleporting) return;
    g.teleporting = true;
    // 1) fondu au noir.
    g.fadeEl.classList.add('on');
    window.setTimeout(() => {
      // 2) apparition sur place, compatible avec la discipline de la destination.
      g.map.close();
      g.stopActivity();
      g.liftSys.stop();
      g.hud.setLift(null);
      const disc = dest.discipline ?? 'ski';
      // Gare aval : le joueur arrive sur le quai ouvert, cote amont de la gare,
      // face a la pente. La camera (derriere lui) reste ainsi hors de la toiture.
      let px = dest.x;
      let pz = dest.z;
      let pyaw = dest.yaw;
      if (dest.kind === 'gare' && dest.id.startsWith('gare-') && dest.id.endsWith('-aval')) {
        const lift = g.lifts.find((l) => `gare-${l.id}-aval` === dest.id);
        if (lift) {
          const off = 9;
          px = lift.bottom.x + Math.sin(lift.bottom.yaw) * off;
          pz = lift.bottom.z + Math.cos(lift.bottom.yaw) * off;
          pyaw = lift.bottom.yaw + Math.PI;
        }
      }
      g.placeAt(disc, px, pz, pyaw, dest.speed ?? 0);
      if (g.guide && g.guide.dest.id === dest.id) g.stopGuide(true);
      g.applyEquipment();
      g.startEl.classList.add('hidden');
      g.phase = 'playing';
      g.hud.show();
      g.input.mouseActive = true;
      g.input.flush();
      g.wasLocked = false;
      g.applyCamera(g.settings.data.camera);
      g.requestLock();
      const label = `${dest.name}`;
      g.hud.toast(`Téléporté : ${label} · ${dest.hint}`, 3600);
      g.hud.setDest(`${label}`, `${dest.hint} · ${DISCIPLINE_META[disc].name}`);
      g.destBannerT = 4.5;
      g.map.select(dest.id);
      // 3) fondu inverse.
      window.setTimeout(() => {
        g.fadeEl.classList.remove('on');
        g.teleporting = false;
      }, 90);
    }, 240);
}
