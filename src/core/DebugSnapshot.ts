import type { Game } from './Game';
import { DISCIPLINE_IDS, type RigState } from '../disciplines/types';

export function debugSnapshot(g: Game) : Record<string, unknown> {
    const cam = g.rig.camera;
    const ride = g.liftSys.ride();
    const v: RigState = ride ? g.rideView : g.dm.view();
    const run = g.runner.run;
    const canSwitch: Record<string, { ok: boolean; reason?: string }> = {};
    for (const id of DISCIPLINE_IDS) canSwitch[id] = g.dm.canSwitch(id);
    return {
      phase: g.phase,
      frames: g.frames,
      fps: Math.round(g.fps * 10) / 10,
      pos: { x: Math.round(v.pos.x * 100) / 100, y: Math.round(v.pos.y * 100) / 100, z: Math.round(v.pos.z * 100) / 100 },
      speedKmh: Math.round(v.speed * 3.6 * 10) / 10,
      yaw: Math.round(v.yaw * 1000) / 1000,
      mode: v.mode,
      snow: v.snow,
      distance: Math.round(v.distance * 10) / 10,
      crashes: v.crashes,
      jumps: v.jumps,
      landings: v.landings,
      agl: Math.round(v.agl * 10) / 10,
      climb: Math.round(v.climb * 10) / 10,
      deploy: Math.round(v.deploy * 100) / 100,
      trickScore: g.dm.trickScore(),
      discipline: g.dm.current,
      transition: g.dm.transition
        ? { from: g.dm.transition.from, to: g.dm.transition.to, t: Math.round(g.dm.transition.t * 100) / 100, swapped: g.dm.transition.swapped }
        : null,
      equipment: g.equip.equippedItem(g.dm.current).name,
      equipmentId: g.equip.equippedItem(g.dm.current).id,
      stats: g.equip.stats(g.dm.current),
      credits: g.progress.data.credits,
      level: g.progress.level(),
      xp: g.progress.data.xp,
      xpInfo: g.progress.levelInfo(),
      lookEquipped: g.progress.lookEquipped(),
      lookStyle: g.player.currentLook(),
      unlocks: { unlocked: g.progress.level() >= 1 ? undefined : null, level: g.progress.level(), objectiveDay: g.progress.data.objectives.day, collected: { trails: Object.keys(g.progress.data.trails).length, lifts: g.progress.data.lifts.length, summits: g.progress.data.summits.length, activities: g.progress.data.activitiesDone.length, recordsBeaten: g.progress.data.recordsBeaten } },
      cameraClearance: Math.round(g.rig.clearance * 100) / 100,
      canSwitch,
      keys: { ...g.settings.data.keys },
      activity: run
        ? {
            id: run.def.id,
            discipline: run.def.discipline,
            name: run.def.name,
            status: run.status,
            gateIndex: run.gateIndex,
            gates: run.def.gates.length,
            time: Math.round(run.time * 10) / 10,
            progress: g.runner.progressText(v, g.dm.trickScore()),
          }
        : null,
      features: {
        launchSites: g.features.launchSites.map((s) => ({ id: s.id, name: s.name, x: Math.round(s.x), y: Math.round(s.y), z: Math.round(s.z), r: s.r })),
        landingZones: g.features.landingZones.map((l) => ({ id: l.id, name: l.name, x: Math.round(l.x), y: Math.round(l.y), z: Math.round(l.z), r: l.r, summit: l.summit })),
        airCurrents: g.features.airCurrents.map((c) => ({ id: c.id, strength: c.strength })),
        ramps: g.features.ramps.map((r) => r.id),
        tracks: g.features.tracks.map((t) => ({ id: t.id, points: t.points.length })),
        areas: g.features.areas.map((a) => a.id),
      },
      lifts: g.lifts.map((l) => ({ id: l.id, name: l.name, kind: l.kind, travelTime: Math.round(l.travelTime), rise: Math.round(l.rise), bottom: { x: Math.round(l.bottom.x), z: Math.round(l.bottom.z) }, top: { x: Math.round(l.top.x), z: Math.round(l.top.z) } })),
      liftRide: ride
        ? { lift: ride.lift.id, kind: ride.lift.kind, side: ride.side, s: Math.round(ride.s * 100) / 100, remaining: Math.round(ride.remaining) }
        : null,
      nearLift: g.nearLift ? { lift: g.nearLift.lift.id, side: g.nearLift.side, dist: Math.round(g.nearLift.dist * 10) / 10 } : null,
      destinations: g.mapDests.length,
      trails: g.trails.trails.length,
      trailsByDifficulty: g.trails.trails.reduce((a, t) => { a[t.difficulty] = (a[t.difficulty] ?? 0) + 1; return a; }, {} as Record<string, number>),
      currentTrail: g.currentTrail
        ? { id: g.currentTrail.id, name: g.currentTrail.name, difficulty: g.currentTrail.difficulty, type: g.currentTrail.type, massif: g.currentTrail.massif }
        : null,
      trailAt: (() => { const v2 = ride ? g.rideView : g.dm.view(); const h = ride ? null : g.trails.trailAt(v2.pos.x, v2.pos.z, 1.5); return h ? { id: h.trail.id, name: h.trail.name, remaining: Math.round(g.trails.remainDrop(h)) } : null; })(),
      resorts: g.resorts.map((r) => ({ id: r.id, name: r.name, x: Math.round(r.x), y: Math.round(r.y), z: Math.round(r.z), buildings: r.buildings.length })),
      resortBuildings: g.buildingDefs.length,
      trailRefuges: g.trailRefuges.length,
      npcs: g.npcViews.count,
      mapLayers: { ...g.map.layers },
      selectedDest: g.map.getSelectedId ? g.map.getSelectedId() : null,
      nearLaunch: {
        wingsuit: g.features.launchAt(v.pos.x, v.pos.z, 'wingsuit')?.name ?? null,
        paraglider: g.features.launchAt(v.pos.x, v.pos.z, 'paraglider')?.name ?? null,
      },
      nearLanding: g.features.landingAt(v.pos.x, v.pos.z)?.name ?? null,
      activities: g.activities.length,
      cameraMode: g.rig.mode,
      cameraPos: { x: Math.round(cam.position.x), y: Math.round(cam.position.y), z: Math.round(cam.position.z) },
      quality: g.settings.data.quality,
      post: { ...g.posts.options },
      pose: g.player.pose(),
      tiles: g.streamer.tileCount,
      queued: g.streamer.queuedCount,
      pendingNear: g.streamer.pendingNear(v.pos.x, v.pos.z, 600),
      buildings: g.buildingDefs.length,
      checkpoint: g.checkpoint?.name ?? null,
      locked: g.input.locked,
    };
}
