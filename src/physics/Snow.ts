/** Types de neige et proprietes physiques associees. */

export type SnowType = 'powder' | 'packed' | 'ice';

export interface SnowProps {
  /** Coefficient de frottement de glissement (skis a plat). */
  friction: number;
  /** Accroche laterale des carres (multiplicateur). */
  edgeGrip: number;
  /** Efficacite du derapage (scrub) a faire perdre de la vitesse. */
  skidBrake: number;
  /** Efficacite du chasse-neige. */
  brakeEfficiency: number;
  /** Nom affiche. */
  label: string;
  /** Couleur d'affichage. */
  color: string;
}

export const SNOW: Record<SnowType, SnowProps> = {
  powder: {
    friction: 0.072,
    edgeGrip: 0.74,
    skidBrake: 0.85,
    brakeEfficiency: 0.8,
    label: 'Poudreuse',
    color: '#eef5ff',
  },
  packed: {
    friction: 0.04,
    edgeGrip: 1.22,
    skidBrake: 1.0,
    brakeEfficiency: 1.0,
    label: 'Compacte',
    color: '#cfe2f5',
  },
  ice: {
    friction: 0.014,
    edgeGrip: 0.3,
    skidBrake: 0.35,
    brakeEfficiency: 0.3,
    label: 'Glacée',
    color: '#8fd0f0',
  },
};

export const SNOW_TYPES: readonly SnowType[] = ['powder', 'packed', 'ice'];
