import type { TerrainLike, Vec3 } from '../physics/Terrain';
import { SkiPhysics, createSkiState, type CollisionProbe, type SkiState } from '../physics/SkiPhysics';
import { DISCIPLINE_IDS, NEUTRAL_INPUT, type Controller, type DisciplineId, type PlayerInput, type RigState, type StepContext } from './types';
import { SnowboardPhysics, type BoardState } from './SnowboardPhysics';
import { WingsuitPhysics } from './WingsuitPhysics';
import { ParagliderPhysics } from './ParagliderPhysics';
import { SledPhysics } from './SledPhysics';
import { SnowmobilePhysics } from './SnowmobilePhysics';
import { VttPhysics, type VttState } from './VttPhysics';
import { SpeedRidingPhysics } from './SpeedRidingPhysics';
import { SkatingPhysics, type SkatingState } from './SkatingPhysics';
import { AlpinismPhysics } from './AlpinismPhysics';
import type { LaunchSite, WorldFeatures } from '../world/WorldFeatures';
import { DISCIPLINE_META } from '../equipment/Equipment';

/** Adaptateur du controleur de ski existant (SkiPhysics) sur l'interface Controller. */
export class SkiController implements Controller<SkiState> {
  readonly id = 'ski' as const;
  readonly state: SkiState = createSkiState();
  readonly phys: SkiPhysics;

  constructor(terrain: TerrainLike, probe: CollisionProbe | null = null) {
    this.phys = new SkiPhysics(terrain, probe);
  }

  place(x: number, z: number, yaw: number, speed = 0): void {
    this.phys.place(this.state, x, z, yaw);
    const s = this.state;
    s.vel.x = Math.sin(yaw) * speed;
    s.vel.z = Math.cos(yaw) * speed;
    s.speed = Math.abs(speed);
  }

  setStats(stats: readonly [number, number, number]): void {
    this.phys.stats = [stats[0], stats[1], stats[2]];
  }

  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    this.phys.terrain = ctx.terrain;
    this.phys.probe = ctx.probe;
    this.phys.step(
      this.state,
      {
        steer: input.steer,
        push: input.forward,
        drift: input.back,
        tuck: input.tuck,
        brake: input.brake,
        jump: input.jump,
        recover: input.recover,
      },
      dt,
      ctx.snow,
    );
  }

  view(): RigState {
    const s = this.state;
    return {
      pos: s.pos,
      yaw: s.yaw,
      speed: s.speed,
      mode: s.mode === 'ski' ? 'ground' : s.mode,
      grounded: s.grounded,
      lean: s.lean,
      edge: s.edge,
      slip: s.slip,
      carve: s.carve,
      pitch: s.pitch,
      slopeAngle: s.slopeAngle,
      snow: s.snow,
      crashTimer: s.crashTimer,
      crashReason: s.crashReason,
      lastImpact: s.lastImpact,
      jumps: s.jumps,
      landings: s.landings,
      crashes: s.crashes,
      distance: s.distance,
      maxSpeed: s.maxSpeed,
      deploy: 0,
      climb: s.vel.y,
      agl: 0,
    };
  }
}

export interface SwitchCheck {
  ok: boolean;
  reason?: string;
  /** Site de decollage sur lequel le joueur sera place (wingsuit / parapente). */
  launch?: LaunchSite;
}

export interface Transition {
  from: DisciplineId;
  to: DisciplineId;
  /** 0..1 */
  t: number;
  duration: number;
  swapped: boolean;
  launch: LaunchSite | null;
}

/**
 * Gestion des disciplines : controleurs, changement instantane avec transition,
 * regles de compatibilite (pas de wingsuit sur une piste, pas de snowboard en vol...).
 */
export class DisciplineManager {
  readonly controllers: Record<DisciplineId, Controller<unknown>>;
  current: DisciplineId = 'ski';
  transition: Transition | null = null;

  constructor(
    readonly terrain: TerrainLike,
    probe: CollisionProbe | null,
    private readonly features: WorldFeatures,
  ) {
    this.controllers = {
      ski: new SkiController(terrain, probe) as Controller<unknown>,
      snowboard: new SnowboardPhysics(terrain, probe) as Controller<unknown>,
      wingsuit: new WingsuitPhysics(terrain, probe) as Controller<unknown>,
      paraglider: new ParagliderPhysics(terrain, probe) as Controller<unknown>,
      sled: new SledPhysics(terrain, probe) as Controller<unknown>,
      snowmobile: new SnowmobilePhysics(terrain, probe) as Controller<unknown>,
      vtt: new VttPhysics(terrain, probe) as Controller<unknown>,
      speedriding: new SpeedRidingPhysics(terrain, probe) as Controller<unknown>,
      skating: new SkatingPhysics(terrain, probe, features) as Controller<unknown>,
      alpinism: new AlpinismPhysics(terrain, probe, features) as Controller<unknown>,
    };
  }

  setStats(id: DisciplineId, stats: readonly [number, number, number]): void {
    this.controllers[id].setStats(stats);
  }

  view(): RigState {
    return this.controllers[this.current].view();
  }

  /** Score de tricks cumule (snowboard, VTT, patinage) ; 0 pour les autres disciplines. */
  trickScore(): number {
    const id = this.current;
    if (id === 'snowboard') {
      const b = this.controllers.snowboard.state as BoardState;
      return typeof b.trickScore === 'number' ? b.trickScore : 0;
    }
    if (id === 'vtt') {
      const b = this.controllers.vtt.state as VttState;
      return typeof b.trickScore === 'number' ? b.trickScore : 0;
    }
    if (id === 'skating') {
      const b = this.controllers.skating.state as SkatingState;
      return typeof b.trickScore === 'number' ? b.trickScore : 0;
    }
    return 0;
  }

  /** Place un controleur donne en (x, z), oriente vers yaw (change la discipline active). */
  place(id: DisciplineId, x: number, z: number, yaw: number, speed = 0): void {
    this.current = id;
    this.transition = null;
    this.controllers[id].place(x, z, yaw, speed);
  }

  /** Peut-on passer a `to` maintenant ? Renvoie la raison si c'est impossible. */
  canSwitch(to: DisciplineId): SwitchCheck {
    const v = this.view();
    if (to === this.current) return { ok: false, reason: 'Déjà équipé' };
    if (this.transition) return { ok: false, reason: 'Changement en cours…' };
    if (v.mode === 'crashed') return { ok: false, reason: 'Relevez-vous d’abord (R)' };
    if (v.mode === 'flying') {
      // Seul le parapente peut s'ouvrir en vol, depuis un wingsuit, avec assez de hauteur.
      if (to === 'paraglider' && this.current === 'wingsuit') {
        if (v.agl < 35) return { ok: false, reason: 'Trop bas pour ouvrir la voile (35 m minimum)' };
        return { ok: true };
      }
      return { ok: false, reason: 'Impossible en vol' };
    }
    if (v.mode === 'air' || !v.grounded) return { ok: false, reason: 'Impossible en l’air : attendez l’atterrissage' };
    if (to === 'wingsuit' || to === 'paraglider') {
      const site = this.features.launchAt(v.pos.x, v.pos.z, to);
      if (!site) {
        return {
          ok: false,
          reason: to === 'wingsuit' ? 'Wingsuit : uniquement depuis une zone de décollage (falaise)' : 'Parapente : uniquement depuis un décollage balisé',
        };
      }
      return { ok: true, launch: site };
    }
    if (to === 'vtt') {
      if (v.snow === 'powder' && !this.features.areaAt(v.pos.x, v.pos.z, 'vtt-piste') && !this.features.areaAt(v.pos.x, v.pos.z, 'vtt-foret')) {
        return { ok: false, reason: 'VTT : impossible dans la neige poudreuse' };
      }
      if (v.slopeAngle > 0.72) return { ok: false, reason: 'Pente trop raide pour le VTT (41° max)' };
    }
    if (to === 'speedriding') {
      if (!this.features.areaAt(v.pos.x, v.pos.z, 'speedriding')) {
        return { ok: false, reason: 'Speed riding : uniquement sur les pentes balisées' };
      }
    }
    if (to === 'skating') {
      const ice = v.snow === 'ice' || !!this.features.areaAt(v.pos.x, v.pos.z, 'skating');
      if (!ice && v.snow === 'powder') return { ok: false, reason: 'Patinage : impossible sur la neige poudreuse' };
      if (!ice) return { ok: false, reason: 'Patinage : lac gelé ou piste de glace uniquement' };
    }
    if (v.speed > 6) return { ok: false, reason: 'Trop rapide : freinez avant de changer' };
    return { ok: true };
  }

  /** Demarre une transition animee vers `to` (a valider avec canSwitch avant). */
  beginSwitch(to: DisciplineId, launch: LaunchSite | null = null): boolean {
    if (this.transition || to === this.current) return false;
    this.transition = { from: this.current, to, t: 0, duration: 0.95, swapped: false, launch };
    return true;
  }

  private swapTo(tr: Transition, ctx: StepContext): void {
    const prevView = this.view();
    const prevState = this.controllers[tr.from].state as { vel?: Vec3; yaw?: number };
    const target = this.controllers[tr.to];

    if (tr.to === 'paraglider' && prevView.mode === 'flying' && prevState.vel) {
      // Ouverture de la voile en plein vol depuis le wingsuit.
      const vel = prevState.vel;
      const tgt = target as unknown as { placeInAir: ParagliderPhysics['placeInAir'] };
      tgt.placeInAir(prevView.pos.x, prevView.pos.y, prevView.pos.z, vel.x, vel.y, vel.z, prevView.yaw);
    } else if (tr.launch) {
      target.place(tr.launch.x, tr.launch.z, tr.launch.yaw, 0);
    } else {
      const keep = prevView.grounded ? Math.min(prevView.speed, 4.5) : 0;
      target.place(prevView.pos.x, prevView.pos.z, prevView.yaw, keep);
    }
    this.current = tr.to;
    tr.swapped = true;
    void ctx;
  }

  /** Avance la physique (pas fixe). La transition continue pendant les premiers pas. */
  step(input: PlayerInput, dt: number, ctx: StepContext): void {
    const tr = this.transition;
    if (tr) {
      tr.t += dt / tr.duration;
      if (!tr.swapped && tr.t >= 0.5) this.swapTo(tr, ctx);
      if (tr.t >= 1) this.transition = null;
    }
    const ctl = this.controllers[this.current];
    if (tr && !tr.swapped) {
      // L'ancienne discipline garde son elan pendant que le joueur se change.
      ctl.step({ ...NEUTRAL_INPUT, forward: input.forward, back: input.back, brake: input.brake }, dt, ctx);
    } else {
      ctl.step(input, dt, ctx);
    }
  }

  /** Etat interne du controleur courant (pour le diagnostic). */
  debugInfo(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const id of DISCIPLINE_IDS) out[id] = DISCIPLINE_META[id].name;
    return { current: this.current, transition: this.transition ? { ...this.transition, launch: this.transition.launch?.id ?? null } : null, names: out };
  }
}
