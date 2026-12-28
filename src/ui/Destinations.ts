import type { DisciplineId } from '../disciplines/types';
import type { Heightfield, SpawnPoint } from '../world/Heightfield';
import { downhillAt, type WorldFeatures } from '../world/WorldFeatures';
import { MASSIFS, WORLD } from '../world/WorldConfig';
import { clamp } from '../world/Random';
import type { ActivityDef } from '../activities/Activities';

/** Destination cliquable sur la carte (teleportation). Logique pure, sans DOM ni Three.js. */
export type DestKind = 'sommet' | 'station' | 'gare' | 'piste' | 'vol' | 'park' | 'refuge' | 'depart' | 'vtt' | 'speedriding' | 'skating' | 'climbing' | 'alpinism';

export interface MapDest {
  id: string;
  name: string;
  kind: DestKind;
  /** Titre de section dans la liste. */
  group: string;
  x: number;
  z: number;
  /** Altitude (m) : hauteur du terrain, ou du pont / de la passerelle pour certains sites. */
  y: number;
  /** Cap a l'arrivee (radians). */
  yaw: number;
  /** Discipline a utiliser en arrivant (ski par defaut). */
  discipline?: DisciplineId;
  /** Texte court affiche dans la liste et l'infobulle. */
  hint: string;
  /** Elan initial optionnel (m/s), compatible avec la discipline. */
  speed?: number;
}

/** Description minimale d'une remontee (compatible avec LiftDef de src/world/Lifts.ts). */
export interface LiftLike {
  id: string;
  name: string;
  kind: string;
  bottom: { x: number; y: number; z: number; yaw: number };
  top: { x: number; y: number; z: number; yaw: number };
}

const LIMIT = WORLD.half - 200;

const GROUP_ORDER = [
  'Départ',
  'Stations & villages',
  'Sommets',
  'Refuges',
  'Remontées',
  'Pistes',
  'Zones de vol',
  'Snowpark & freeride',
  'VTT, glace & montagne',
  'Départs d’activités',
];

const KIND_LABEL: Record<string, string> = {
  gondola: 'télécabine',
  cablecar: 'téléphérique',
  chairlift: 'télésiège',
  drag: 'téléski',
  carpet: 'tapis roulant',
  funicular: 'funiculaire',
};

function inBounds(x: number, z: number): boolean {
  return Math.abs(x) <= LIMIT && Math.abs(z) <= LIMIT;
}

function yawDownhill(hf: Heightfield, x: number, z: number, fallback: number): number {
  const d = downhillAt(hf, x, z);
  return d.slope >= 0.07 && Number.isFinite(d.yaw) ? d.yaw : fallback;
}

/** Point culminant d'un massif (balayage en spirale autour du centre). */
function findMassifPeak(hf: Heightfield, cx: number, cz: number, radius: number): { x: number; z: number; h: number } {
  let bx = cx;
  let bz = cz;
  let bh = hf.heightAt(cx, cz);
  const consider = (x: number, z: number): void => {
    if (!inBounds(x, z)) return;
    const h = hf.heightAt(x, z);
    if (h > bh) {
      bh = h;
      bx = x;
      bz = z;
    }
  };
  for (let r = 1; r <= 9; r++) {
    const rad = (radius * 0.36 * r) / 9;
    for (let a = 0; a < 24; a++) {
      const t = (a / 24) * Math.PI * 2;
      consider(cx + Math.cos(t) * rad, cz + Math.sin(t) * rad);
    }
  }
  // Affinage local.
  let step = 220;
  for (let pass = 0; pass < 3; pass++) {
    const ox = bx;
    const oz = bz;
    for (let a = 0; a < 8; a++) {
      const t = (a / 8) * Math.PI * 2;
      consider(ox + Math.cos(t) * step, oz + Math.sin(t) * step);
    }
    step *= 0.45;
  }
  return { x: bx, z: bz, h: bh };
}

function isAirDiscipline(d: DisciplineId | undefined): boolean {
  return d === 'wingsuit' || d === 'paraglider';
}

/**
 * Construit la liste deterministe des destinations teleportables :
 * depart, sommets des massifs, refuges, gares aval/amont de chaque remontee,
 * decollages et aires d'atterrissage aeriennes, snowparks / zones freeride,
 * departs des activites.
 */
export function buildDestinations(
  hf: Heightfield,
  features: WorldFeatures,
  lifts: { defs: LiftLike[] },
  spawn: SpawnPoint,
  activities: ActivityDef[],
): MapDest[] {
  const out: MapDest[] = [];
  const seen = new Set<string>();
  const push = (d: MapDest): void => {
    if (seen.has(d.id)) return;
    if (!inBounds(d.x, d.z) || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return;
    if (!Number.isFinite(d.yaw)) d.yaw = 0;
    seen.add(d.id);
    out.push(d);
  };

  // ---------------------------------------------------------------- depart
  push({
    id: 'depart-valmont',
    name: `Départ — ${spawn.massif}`,
    kind: 'depart',
    group: 'Départ',
    x: spawn.x,
    z: spawn.z,
    y: hf.heightAt(spawn.x, spawn.z),
    yaw: spawn.yaw,
    discipline: 'ski',
    hint: `Point de départ · ${Math.round(hf.heightAt(spawn.x, spawn.z))} m`,
  });

  // --------------------------------------------------------------- sommets
  for (const m of MASSIFS) {
    const p = findMassifPeak(hf, m.x, m.z, m.radius);
    push({
      id: `sommet-${m.id}`,
      name: m.name,
      kind: 'sommet',
      group: 'Sommets',
      x: p.x,
      z: p.z,
      y: p.h,
      yaw: yawDownhill(hf, p.x, p.z, 0),
      discipline: 'ski',
      hint: `Sommet · ${Math.round(p.h).toLocaleString('fr-FR')} m`,
    });
  }

  // --------------------------------------------------------------- refuges
  for (const s of hf.findBuildingSites(4)) {
    if (!inBounds(s.x, s.z)) continue;
    push({
      id: `refuge-${Math.round(s.x)}-${Math.round(s.z)}`,
      name: s.name,
      kind: 'refuge',
      group: 'Refuges',
      x: s.x,
      z: s.z,
      y: hf.heightAt(s.x, s.z),
      yaw: yawDownhill(hf, s.x, s.z, s.rot),
      discipline: 'ski',
      hint: `Refuge · ${Math.round(hf.heightAt(s.x, s.z))} m`,
    });
  }

  // -------------------------------------------------------------- remontees
  for (const l of lifts.defs) {
    const label = KIND_LABEL[l.kind] ?? 'remontée';
    const b = l.bottom;
    const t = l.top;
    if (inBounds(b.x, b.z)) {
      push({
        id: `gare-${l.id}-aval`,
        name: `${l.name} — aval`,
        kind: 'gare',
        group: 'Remontées',
        x: b.x,
        z: b.z,
        y: b.y,
        yaw: b.yaw,
        discipline: 'ski',
        hint: `Gare aval · ${label.charAt(0).toUpperCase() + label.slice(1)}`,
      });
    }
    if (inBounds(t.x, t.z)) {
      push({
        id: `gare-${l.id}-amont`,
        name: `${l.name} — amont`,
        kind: 'gare',
        group: 'Remontées',
        x: t.x,
        z: t.z,
        y: t.y,
        yaw: t.yaw,
        discipline: 'ski',
        hint: `Gare amont · ${label.charAt(0).toUpperCase() + label.slice(1)}`,
      });
    }
  }

  // ----------------------------------------------------------- zones de vol
  for (const s of features.launchSites) {
    push({
      id: `vol-${s.id}`,
      name: s.name,
      kind: 'vol',
      group: 'Zones de vol',
      x: s.x,
      z: s.z,
      y: s.y,
      yaw: s.yaw,
      discipline: s.discipline,
      hint: s.discipline === 'wingsuit' ? 'Décollage wingsuit · passerelle' : 'Décollage parapente',
    });
  }
  for (const l of features.landingZones) {
    push({
      id: `pose-${l.id}`,
      name: l.name,
      kind: 'vol',
      group: 'Zones de vol',
      x: l.x,
      z: l.z,
      y: l.y,
      yaw: yawDownhill(hf, l.x, l.z, 0),
      discipline: 'ski',
      hint: l.summit ? `Sommet · ${Math.round(l.y)} m · posé en vol uniquement` : `Aire d’atterrissage · ${Math.round(l.y)} m`,
    });
  }

  // --------------------------------------------------- snowpark et freeride
  for (const a of features.areas) {
    let discipline: DisciplineId = 'ski';
    let kind: DestKind = 'piste';
    let group = 'Snowpark & freeride';
    let label = 'Freeride';
    if (a.kind === 'snowpark' || a.kind === 'halfpipe' || a.kind === 'rails') {
      discipline = 'snowboard';
      kind = 'park';
      label = 'Snowpark';
    } else if (a.kind === 'sled-track') {
      discipline = 'sled';
      label = 'Piste de luge';
    } else if (a.kind === 'snowmobile-circuit') {
      discipline = 'snowmobile';
      label = 'Circuit';
    } else if (a.kind === 'vtt-piste' || a.kind === 'vtt-foret') {
      discipline = 'vtt';
      kind = 'vtt';
      group = 'VTT, glace & montagne';
      label = a.kind === 'vtt-foret' ? 'Sentier VTT' : 'Piste VTT';
    } else if (a.kind === 'speedriding') {
      discipline = 'speedriding';
      kind = 'speedriding';
      group = 'VTT, glace & montagne';
      label = 'Pente de speed riding';
    } else if (a.kind === 'skating') {
      discipline = 'skating';
      kind = 'skating';
      group = 'VTT, glace & montagne';
      label = 'Lac gelé';
    } else if (a.kind === 'climbing') {
      discipline = 'alpinism';
      kind = 'climbing';
      group = 'VTT, glace & montagne';
      label = 'Voie d’escalade';
    } else if (a.kind === 'alpinism') {
      discipline = 'alpinism';
      kind = 'alpinism';
      group = 'VTT, glace & montagne';
      label = 'Itinéraire d’alpinisme';
    }
    const x = clamp(a.x, -LIMIT, LIMIT);
    const z = clamp(a.z, -LIMIT, LIMIT);
    push({
      id: `zone-${a.id}`,
      name: a.name,
      kind,
      group,
      x,
      z,
      y: hf.heightAt(x, z),
      yaw: yawDownhill(hf, x, z, spawn.yaw),
      discipline,
      hint: `${label} · ${Math.round(hf.heightAt(x, z))} m`,
    });
  }

  // ------------------------------------------------- departs des activites
  for (const act of activities) {
    const x = clamp(act.site.x, -LIMIT, LIMIT);
    const z = clamp(act.site.z, -LIMIT, LIMIT);
    const y = hf.heightAt(x, z);
    push({
      id: `act-${act.id}`,
      name: act.name,
      kind: isAirDiscipline(act.discipline)
        ? 'vol'
        : act.discipline === 'vtt'
          ? 'vtt'
          : act.discipline === 'speedriding'
            ? 'speedriding'
            : act.discipline === 'skating'
              ? 'skating'
              : act.discipline === 'alpinism'
                ? 'alpinism'
                : 'piste',
      group: 'Départs d’activités',
      x,
      z,
      y,
      yaw: act.site.yaw,
      discipline: act.discipline,
      hint: `Activité · +${act.credits} crédits`,
    });
  }

  return sortDestinations(out);
}

/** Rang d'un groupe de destinations (les pistes sont regroupees par massif). */
function destRank(g: string): number {
  if (g.startsWith('Pistes')) return GROUP_ORDER.indexOf('Pistes') + 0.5;
  const i = GROUP_ORDER.indexOf(g);
  return i < 0 ? GROUP_ORDER.length : i;
}

/** Tri stable et deterministe des destinations (groupes, puis nom, puis id). */
export function sortDestinations(list: MapDest[]): MapDest[] {
  return list.sort((a, b) => destRank(a.group) - destRank(b.group) || a.group.localeCompare(b.group, 'fr') || a.name.localeCompare(b.name, 'fr') || a.id.localeCompare(b.id));
}

/** Libelle court d'une discipline (pour l'infobulle / la liste). */
export const DEST_DISCIPLINE_LABEL: Record<DisciplineId, string> = {
  ski: 'Ski',
  snowboard: 'Snowboard',
  wingsuit: 'Wingsuit',
  paraglider: 'Parapente',
  sled: 'Luge',
  snowmobile: 'Snowmobile',
  vtt: 'VTT',
  speedriding: 'Speed riding',
  skating: 'Patinage',
  alpinism: 'Alpinisme',
};
