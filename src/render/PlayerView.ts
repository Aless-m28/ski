import * as THREE from 'three';
import type { TerrainLike } from '../physics/Terrain';
import type { DisciplineId, RigState } from '../disciplines/types';
import { DISCIPLINE_IDS } from '../disciplines/types';
import type { Palette } from '../equipment/Equipment';
import { defaultLookEquipped, resolveLook, type LookStyle } from '../character/Look';
import {
  applyLook,
  applyPalette,
  makeSlots,
  buildAlpinismModel,
  buildParagliderModel,
  buildSkatingModel,
  buildSkiModel,
  buildSledModel,
  buildSnowboardModel,
  buildSnowmobileModel,
  buildSpeedRidingModel,
  buildVttModel,
  buildWingsuitModel,
  type Model,
} from './models';
import { buildSkierRig, buildSnowboardRig, NEUTRAL_ANIM, type AnimInput, type AnimatedModel, type PoseDebug } from './SkierRig';
import { clamp } from '../world/Random';

/** Palettes par defaut (avant application de l'equipement). */
export const DEFAULT_PALETTES: Record<DisciplineId, Palette> = {
  ski: { primary: 0x2f6fd6, secondary: 0x1c2a44, accent: 0xffd23f, gear: 0x2f6fd6 },
  snowboard: { primary: 0x7c3aed, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
  wingsuit: { primary: 0xff7a1a, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
  paraglider: { primary: 0x0ea5e9, secondary: 0xf8fafc, accent: 0xffb02e, gear: 0x1f2937 },
  sled: { primary: 0x9a6b3f, secondary: 0x4b2e1a, accent: 0xfef3c7, gear: 0x7c2d12 },
  snowmobile: { primary: 0xf59e0b, secondary: 0x1f2937, accent: 0x111827, gear: 0x111827 },
  vtt: { primary: 0x65a30d, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
  speedriding: { primary: 0xec4899, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
  skating: { primary: 0x0ea5e9, secondary: 0x1f2937, accent: 0xffffff, gear: 0x0f172a },
  alpinism: { primary: 0xc2410c, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
};

interface Entry {
  model: Model;
  group: THREE.Group;
  hideInFP: THREE.Object3D[];
  animated: AnimatedModel | null;
}

interface Transition {
  from: DisciplineId;
  to: DisciplineId;
  t: number;
}

/**
 * Modele du joueur, toutes disciplines : choix du modele actif, couleurs de
 * l'equipement, animation de transition (l'ancien s'efface, le nouveau monte en
 * echelle autour du joueur), masquage du corps en 1re personne.
 *
 * Ski et snowboard utilisent des personnages articules animes (SkierRig) :
 * la pose depend de l'etat physique et des entrees (virage, prise de care,
 * position groupee, chasse-neige, saut, chute, releve).
 *
 * Ordre conseille par image : setTransition(...) puis update(active, view, dt, anim).
 */
export class PlayerView {
  private readonly entries = {} as Record<DisciplineId, Entry>;
  private readonly pivot = new THREE.Vector3();
  private transition: Transition | null = null;
  private firstPerson = false;
  private anim: AnimInput = NEUTRAL_ANIM;
  private look: LookStyle = resolveLook(defaultLookEquipped());

  constructor(
    private readonly scene: THREE.Scene,
    private readonly terrain: TerrainLike,
  ) {
    const builders: Record<DisciplineId, (slots: Model['slots'], t: TerrainLike) => Model> = {
      ski: buildSkiModel,
      snowboard: buildSnowboardModel,
      wingsuit: buildWingsuitModel,
      paraglider: buildParagliderModel,
      sled: buildSledModel,
      snowmobile: buildSnowmobileModel,
      vtt: buildVttModel,
      speedriding: buildSpeedRidingModel,
      skating: buildSkatingModel,
      alpinism: buildAlpinismModel,
    };
    for (const id of DISCIPLINE_IDS) {
      const group = new THREE.Group();
      group.name = `player-${id}`;
      group.visible = false;
      // Chaque modele possede ses propres materiaux (palette par discipline).
      const slots = makeSlots(DEFAULT_PALETTES[id]);
      let model: Model;
      let animated: AnimatedModel | null = null;
      if (id === 'ski') {
        animated = buildSkierRig(slots, this.terrain);
        model = animated;
      } else if (id === 'snowboard') {
        animated = buildSnowboardRig(slots, this.terrain);
        model = animated;
      } else {
        model = builders[id](slots, this.terrain);
      }
      group.add(model.group);
      this.scene.add(group);
      this.entries[id] = { model, group, hideInFP: model.hideInFP, animated };
    }
  }

  setPalette(id: DisciplineId, palette: Palette): void {
    const e = this.entries[id];
    if (!e) return;
    applyPalette(e.model.slots, palette);
  }

  /** Apparence du personnage (tenue, casque, masque, sac, echarpe), toutes disciplines. */
  setLook(look: LookStyle): void {
    this.look = look;
    for (const id of DISCIPLINE_IDS) {
      const e = this.entries[id];
      if (!e) continue;
      applyLook(e.model.slots, look);
      e.animated?.refreshLook?.();
    }
  }

  currentLook(): LookStyle {
    return this.look;
  }

  setFirstPerson(fp: boolean): void {
    this.firstPerson = fp;
  }

  /** Entrees d'animation (virage, position groupee, frein, saut) pour la pose du personnage. */
  setAnimInput(anim: AnimInput): void {
    this.anim = anim;
  }

  /** Etat de pose du personnage articule (diagnostic / tests). */
  pose(): PoseDebug | null {
    return this.entries[this.activeId]?.animated?.pose() ?? null;
  }

  private activeId: DisciplineId = 'ski';

  /**
   * Transition entre deux disciplines. t dans [0, 1] : l'ancien modele s'efface
   * (t < 0.5), le nouveau apparait (t >= 0.45). Appeler avec from=null ou to=null
   * (ou t >= 1) pour terminer la transition.
   */
  setTransition(from: DisciplineId | null, to: DisciplineId | null, t: number): void {
    if (!from || !to || from === to || t >= 1) {
      this.transition = null;
      return;
    }
    this.transition = { from, to, t: clamp(t, 0, 1) };
  }

  /** Affiche et met a jour le modele de la discipline active. */
  update(active: DisciplineId, view: RigState, dt: number): void {
    this.activeId = active;
    this.pivot.set(view.pos.x, view.pos.y, view.pos.z);
    const tr = this.transition;

    // Etat du modele actif.
    const act = this.entries[active];
    act.animated?.setInput(this.anim);
    act.model.update(view, dt);
    // Pendant la transition, l'ancien modele continue de suivre le joueur.
    let fromEntry: Entry | null = null;
    if (tr && tr.from !== active) {
      fromEntry = this.entries[tr.from];
      fromEntry.model.update(view, dt);
    }

    for (const id of DISCIPLINE_IDS) {
      const e = this.entries[id];
      e.group.visible = false;
      for (const o of e.hideInFP) o.visible = !this.firstPerson;
    }

    // Modele actif.
    let scale = 1;
    let lift = 0;
    if (tr && tr.to === active) {
      const k = clamp((tr.t - 0.45) / 0.55, 0, 1);
      const ks = k * k * (3 - 2 * k);
      scale = 0.55 + 0.45 * ks;
      lift = (1 - ks) * 0.55;
    }
    act.group.visible = true;
    this.applyPivot(act.group, scale, lift);

    // Ancien modele : s'enfonce et retrecit jusqu'a disparaitre.
    if (tr && fromEntry && tr.t < 0.55) {
      const k = clamp(tr.t / 0.5, 0, 1);
      fromEntry.group.visible = true;
      this.applyPivot(fromEntry.group, 1 - 0.45 * k, -k * 0.35);
    }
  }

  /** Applique echelle + levee autour du joueur (pivot = position courante). */
  private applyPivot(group: THREE.Group, s: number, lift: number): void {
    group.scale.setScalar(s);
    group.position.set(this.pivot.x * (1 - s), this.pivot.y * (1 - s) + lift, this.pivot.z * (1 - s));
  }
}
