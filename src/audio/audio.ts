/**
 * Moteur audio procédural (WebAudio, aucun fichier externe) :
 * musiques et ambiances par zone (station, piste, hors-piste, sommet),
 * sons de glisse par surface (neige, glace, sentier, roche, air),
 * bruitages et mixage à quatre bus (master, musique, ambiance, effets).
 */
import type { DisciplineId } from '../game/disciplines';

export type MusicZone = 'station' | 'piste' | 'horspiste' | 'sommet';
export type GlideSurface = 'snow' | 'ice' | 'rock' | 'trail' | 'air';

export interface AudioMixer {
  master: number;
  music: number;
  ambience: number;
  sfx: number;
}

export interface AudioScene {
  zone: MusicZone;
  discipline: DisciplineId;
  surface: GlideSurface;
}

interface ZoneMusic {
  /** Accord du pad (3 fréquences en Hz). */
  chord: [number, number, number];
  padCutoff: number;
  padLevel: number;
  shimmerFreq: number;
  shimmerLevel: number;
  /** Notes très douces jouées en boucle (cloches, pulse, arpège cristallin). */
  notes: number[];
  noteInterval: number;
  noteGain: number;
  noteType: OscillatorType;
  noteDur: number;
  /** Vent de fond et nappe d'air de la zone (0..1). */
  wind: number;
  windCutoff: number;
  air: number;
}

const ZONE_MUSIC: Record<MusicZone, ZoneMusic> = {
  // Station : pad chaleureux, cloches lointaines.
  station: {
    chord: [146.83, 220.0, 369.99],
    padCutoff: 880,
    padLevel: 0.04,
    shimmerFreq: 587.33,
    shimmerLevel: 0.007,
    notes: [587.33, 739.99, 880.0, 739.99, 659.25, 587.33],
    noteInterval: 2.6,
    noteGain: 0.022,
    noteType: 'sine',
    noteDur: 1.8,
    wind: 0.018,
    windCutoff: 300,
    air: 0.012,
  },
  // Piste : pulse rythmique légère et lumineuse.
  piste: {
    chord: [110.0, 164.81, 277.18],
    padCutoff: 1050,
    padLevel: 0.036,
    shimmerFreq: 1318.51,
    shimmerLevel: 0.006,
    notes: [440.0, 554.37, 659.25, 554.37, 493.88, 659.25],
    noteInterval: 0.62,
    noteGain: 0.011,
    noteType: 'triangle',
    noteDur: 0.42,
    wind: 0.028,
    windCutoff: 420,
    air: 0.008,
  },
  // Hors-piste : nappe ouverte, vent large.
  horspiste: {
    chord: [98.0, 146.83, 261.63],
    padCutoff: 720,
    padLevel: 0.045,
    shimmerFreq: 880.0,
    shimmerLevel: 0.009,
    notes: [392.0, 523.25, 659.25, 523.25, 440.0],
    noteInterval: 2.2,
    noteGain: 0.018,
    noteType: 'sine',
    noteDur: 2.0,
    wind: 0.06,
    windCutoff: 520,
    air: 0.03,
  },
  // Sommet : pad cristallin aigu, grand vent.
  sommet: {
    chord: [329.63, 493.88, 659.25],
    padCutoff: 2400,
    padLevel: 0.032,
    shimmerFreq: 1567.98,
    shimmerLevel: 0.014,
    notes: [1318.51, 987.77, 1174.66, 1567.98, 1318.51, 880.0],
    noteInterval: 1.15,
    noteGain: 0.018,
    noteType: 'sine',
    noteDur: 1.1,
    wind: 0.095,
    windCutoff: 700,
    air: 0.05,
  },
};

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private mixer: AudioMixer = { master: 0.8, music: 0.55, ambience: 0.65, sfx: 0.85 };
  private scene: AudioScene = { zone: 'station', discipline: 'alpine', surface: 'snow' };

  // Bus de mixage.
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;

  // Musique : pad 3 voix + scintillement.
  private padOscs: OscillatorNode[] = [];
  private padMix: GainNode | null = null;
  private padFilter: BiquadFilterNode | null = null;
  private shimmerOsc: OscillatorNode | null = null;
  private shimmerGain: GainNode | null = null;
  private nextNoteAt = 0;
  private noteStep = 0;

  // Ambiance et glisse.
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private airFilter: BiquadFilterNode | null = null;
  private airGain: GainNode | null = null;
  private carveSrc: AudioBufferSourceNode | null = null;
  private carveFilter: BiquadFilterNode | null = null;
  private carveGain: GainNode | null = null;
  private brakeSrc: AudioBufferSourceNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;
  private brakeGain: GainNode | null = null;
  private rumbleSrc: AudioBufferSourceNode | null = null;
  private rumbleFilter: BiquadFilterNode | null = null;
  private rumbleGain: GainNode | null = null;

  async start(): Promise<void> {
    // Son coupé : inutile d'ouvrir un contexte audio (économie de batterie).
    if (!this.enabled) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.resume();
      return;
    }
    try {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;

      // Buffer de bruit partagé (2 s, mono).
      const len = Math.floor(ctx.sampleRate * 2);
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.06 * white) / 1.06;
        data[i] = white * 0.65 + last * 2.4;
      }
      this.noiseBuffer = buffer;

      // ── Bus ──
      const master = ctx.createGain();
      master.connect(ctx.destination);
      this.master = master;
      const musicBus = ctx.createGain();
      musicBus.connect(master);
      this.musicBus = musicBus;
      const ambienceBus = ctx.createGain();
      ambienceBus.connect(master);
      this.ambienceBus = ambienceBus;
      const sfxBus = ctx.createGain();
      sfxBus.connect(master);
      this.sfxBus = sfxBus;

      // ── Musique : pad (3 oscillos → filtre → bus musique) + shimmer ──
      const padMix = ctx.createGain();
      padMix.gain.value = 0.04;
      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.value = 880;
      padFilter.Q.value = 0.5;
      padMix.connect(padFilter).connect(musicBus);
      this.padMix = padMix;
      this.padFilter = padFilter;
      const types: OscillatorType[] = ['triangle', 'triangle', 'sine'];
      const [f0, f1, f2] = ZONE_MUSIC[this.scene.zone].chord;
      for (const [i, freq] of [f0, f1, f2].entries()) {
        const osc = ctx.createOscillator();
        osc.type = types[i];
        osc.frequency.value = freq;
        osc.connect(padMix);
        osc.start();
        this.padOscs.push(osc);
      }
      const shimmer = ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.value = ZONE_MUSIC[this.scene.zone].shimmerFreq;
      const shimmerGain = ctx.createGain();
      shimmerGain.gain.value = 0;
      shimmer.connect(shimmerGain).connect(musicBus);
      shimmer.start();
      this.shimmerOsc = shimmer;
      this.shimmerGain = shimmerGain;

      // ── Nappes continues (toutes en boucle sur le buffer de bruit) ──
      const loop = (rate: number): AudioBufferSourceNode => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.playbackRate.value = rate;
        src.start();
        return src;
      };

      // Vent.
      const windSrc = loop(1);
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter).connect(windGain).connect(ambienceBus);
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Nappe d'air (souffle plus clair, altitude / vol).
      const airSrc = loop(1.18);
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 950;
      airFilter.Q.value = 0.55;
      const airGain = ctx.createGain();
      airGain.gain.value = 0;
      airSrc.connect(airFilter).connect(airGain).connect(ambienceBus);
      this.airFilter = airFilter;
      this.airGain = airGain;

      // Carres / glisse (bande passante, timbre selon la surface).
      const carveSrc = loop(1.11);
      const carveFilter = ctx.createBiquadFilter();
      carveFilter.type = 'bandpass';
      carveFilter.frequency.value = 1850;
      carveFilter.Q.value = 0.9;
      const carveGain = ctx.createGain();
      carveGain.gain.value = 0;
      carveSrc.connect(carveFilter).connect(carveGain).connect(ambienceBus);
      this.carveSrc = carveSrc;
      this.carveFilter = carveFilter;
      this.carveGain = carveGain;

      // Freinage / raclement.
      const brakeSrc = loop(0.86);
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass';
      brakeFilter.frequency.value = 760;
      brakeFilter.Q.value = 0.7;
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brakeSrc.connect(brakeFilter).connect(brakeGain).connect(ambienceBus);
      this.brakeSrc = brakeSrc;
      this.brakeFilter = brakeFilter;
      this.brakeGain = brakeGain;

      // Poudreuse / graviers (grondement sourd).
      const rumbleSrc = loop(0.52);
      const rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 170;
      rumbleFilter.Q.value = 0.5;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0;
      rumbleSrc.connect(rumbleFilter).connect(rumbleGain).connect(ambienceBus);
      this.rumbleSrc = rumbleSrc;
      this.rumbleFilter = rumbleFilter;
      this.rumbleGain = rumbleGain;

      this.nextNoteAt = ctx.currentTime + 0.6;
      this.applyMixer(0.05);
      this.applyMusic(0.25);
      this.applySurface();
      this.applyZoneLevels();
      if (ctx.state === 'suspended') await this.resume();
    } catch {
      // Audio indisponible : le jeu reste pleinement jouable en silence.
      this.ctx = null;
      this.master = null;
      this.musicBus = null;
      this.ambienceBus = null;
      this.sfxBus = null;
    }
  }

  private async resume(): Promise<void> {
    try {
      if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
    } catch {
      /* ignore */
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(on ? 0.8 * clamp01(this.mixer.master) : 0, t, 0.06);
    }
    if (on && this.ctx) void this.resume();
  }

  /** Mixage utilisateur : chaque valeur entre 0 et 1. */
  setMixer(mix: Partial<AudioMixer>): void {
    this.mixer = {
      master: mix.master !== undefined ? clamp01(mix.master) : this.mixer.master,
      music: mix.music !== undefined ? clamp01(mix.music) : this.mixer.music,
      ambience: mix.ambience !== undefined ? clamp01(mix.ambience) : this.mixer.ambience,
      sfx: mix.sfx !== undefined ? clamp01(mix.sfx) : this.mixer.sfx,
    };
    this.applyMixer(0.06);
  }

  private applyMixer(tc: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.musicBus || !this.ambienceBus || !this.sfxBus) return;
    const t = ctx.currentTime;
    this.master.gain.setTargetAtTime(this.enabled ? 0.8 * clamp01(this.mixer.master) : 0, t, tc);
    this.musicBus.gain.setTargetAtTime(clamp01(this.mixer.music), t, tc);
    this.ambienceBus.gain.setTargetAtTime(clamp01(this.mixer.ambience), t, tc);
    this.sfxBus.gain.setTargetAtTime(clamp01(this.mixer.sfx), t, tc);
  }

  /** Change la zone (musique + ambiance), la discipline et la surface de glisse. */
  setScene(scene: AudioScene): void {
    const prevZone = this.scene.zone;
    this.scene = { ...scene };
    if (prevZone !== scene.zone) {
      this.nextNoteAt = this.ctx ? this.ctx.currentTime + 0.35 : 0;
      this.noteStep = 0;
    }
    this.applySurface();
    this.applyMusic(prevZone === scene.zone ? 0.2 : 0.9);
    this.applyZoneLevels();
  }

  private applyMusic(tc: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const m = ZONE_MUSIC[this.scene.zone];
    for (let i = 0; i < this.padOscs.length && i < 3; i++) {
      this.padOscs[i].frequency.setTargetAtTime(m.chord[i], t, Math.max(0.08, tc * 0.45));
    }
    this.padMix?.gain.setTargetAtTime(m.padLevel, t, tc);
    this.padFilter?.frequency.setTargetAtTime(m.padCutoff, t, tc);
    if (this.shimmerOsc && this.shimmerGain) {
      this.shimmerOsc.frequency.setTargetAtTime(m.shimmerFreq, t, tc);
      this.shimmerGain.gain.setTargetAtTime(m.shimmerLevel, t, tc);
    }
  }

  /** Timbre de glisse propre à chaque surface (réglé une seule fois par changement). */
  private applySurface(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = this.scene.surface;
    if (this.carveFilter && this.carveSrc && this.brakeFilter && this.brakeSrc && this.rumbleFilter && this.rumbleSrc) {
      let carveFreq = 1850;
      let carveQ = 0.9;
      let carveRate = 1.11;
      let brakeFreq = 760;
      let brakeQ = 0.7;
      let brakeRate = 0.86;
      let rumbleFreq = 170;
      let rumbleRate = 0.52;
      if (s === 'ice') {
        // Glace : raclette métallique fine et résonante.
        carveFreq = 3350;
        carveQ = 5.5;
        carveRate = 1.55;
        brakeFreq = 1550;
        brakeQ = 2.4;
        brakeRate = 1.2;
        rumbleFreq = 240;
        rumbleRate = 0.9;
      } else if (s === 'trail') {
        // Sentier VTT : graviers et terre, crunch médium.
        carveFreq = 780;
        carveQ = 0.6;
        carveRate = 0.82;
        brakeFreq = 460;
        brakeQ = 0.8;
        brakeRate = 0.7;
        rumbleFreq = 210;
        rumbleRate = 0.62;
      } else if (s === 'rock') {
        carveFreq = 1150;
        carveQ = 1.2;
        carveRate = 0.95;
        brakeFreq = 620;
        brakeQ = 0.9;
        brakeRate = 0.8;
      }
      const t = ctx.currentTime;
      this.carveFilter.frequency.setTargetAtTime(carveFreq, t, 0.08);
      this.carveFilter.Q.setTargetAtTime(carveQ, t, 0.08);
      this.carveSrc.playbackRate.setTargetAtTime(carveRate, t, 0.08);
      this.brakeFilter.frequency.setTargetAtTime(brakeFreq, t, 0.08);
      this.brakeFilter.Q.setTargetAtTime(brakeQ, t, 0.08);
      this.brakeSrc.playbackRate.setTargetAtTime(brakeRate, t, 0.08);
      this.rumbleFilter.frequency.setTargetAtTime(rumbleFreq, t, 0.08);
      this.rumbleSrc.playbackRate.setTargetAtTime(rumbleRate, t, 0.08);
    }
  }

  /** Niveaux de vent et de nappe d'air de la zone (hors vitesse). */
  private applyZoneLevels(): void {
    const ctx = this.ctx;
    if (!ctx || !this.windGain || !this.windFilter || !this.airGain) return;
    const t = ctx.currentTime;
    const m = ZONE_MUSIC[this.scene.zone];
    const airMult = this.scene.surface === 'air' ? 1.5 : this.scene.surface === 'rock' ? 0.8 : 1;
    this.windGain.gain.setTargetAtTime(this.enabled ? m.wind * airMult : 0, t, 0.35);
    this.windFilter.frequency.setTargetAtTime(m.windCutoff, t, 0.35);
    this.airGain.gain.setTargetAtTime(this.enabled ? m.air * airMult : 0, t, 0.35);
  }

  /** Met à jour les nappes continues selon la glisse et la surface. */
  update(speedKmh: number, edge: number, brake: number, offTrail: boolean, airborne: boolean, active: boolean): void {
    const ctx = this.ctx;
    if (
      !ctx ||
      !this.windGain ||
      !this.windFilter ||
      !this.airGain ||
      !this.airFilter ||
      !this.carveGain ||
      !this.brakeGain ||
      !this.rumbleGain
    ) {
      return;
    }
    const t = ctx.currentTime;
    if (!this.enabled) {
      for (const g of [this.windGain, this.airGain, this.carveGain, this.brakeGain, this.rumbleGain]) {
        g.gain.setTargetAtTime(0, t, 0.05);
      }
      return;
    }

    const surface = this.scene.surface;
    const zone = ZONE_MUSIC[this.scene.zone];
    const sn = clamp01(speedKmh / 110);
    const onGround = active && !airborne && surface !== 'rock' && surface !== 'air';

    // Vent : souffle de fond + vitesse, renforcé en vol, à découvert ou au sommet.
    const exposed = this.scene.zone === 'sommet' ? 1.3 : this.scene.zone === 'horspiste' ? 1.18 : 1;
    let windLevel = zone.wind * exposed;
    if (surface === 'air') windLevel += 0.04 + (active ? 0.015 + sn * 0.085 : 0);
    else if (surface === 'rock') windLevel *= 0.8;
    else if (active) windLevel += sn * sn * (offTrail ? 0.22 : 0.16);
    if (active && airborne) windLevel += 0.045;
    const windFreq = zone.windCutoff + sn * (surface === 'air' ? 1050 : 680) + (surface === 'air' ? 300 : 0) + (airborne ? 180 : 0);
    this.windGain.gain.setTargetAtTime(windLevel, t, 0.14);
    this.windFilter.frequency.setTargetAtTime(windFreq, t, 0.18);

    // Nappe d'air : altitude, vol, hors-piste.
    const airLevel = zone.air + (active && (surface === 'air' || airborne) ? 0.035 + sn * 0.03 : 0) + (active && offTrail && surface === 'snow' ? sn * 0.015 : 0);
    this.airGain.gain.setTargetAtTime(airLevel, t, 0.16);
    this.airFilter.frequency.setTargetAtTime(800 + sn * 1300 + (surface === 'air' ? 400 : 0), t, 0.18);

    let carve = 0;
    let brk = 0;
    let rumble = 0;
    if (surface === 'snow') {
      carve = onGround ? edge * sn * 0.11 : 0;
      brk = onGround ? brake * (0.05 + sn * 0.22) : 0;
      rumble = onGround && offTrail ? sn * 0.13 : this.scene.zone === 'horspiste' ? 0.014 : 0;
    } else if (surface === 'ice') {
      // Glace : filet continu de lame + sifflement des carres.
      carve = onGround ? sn * (0.028 + edge * 0.11 + brake * 0.04) : 0;
      brk = onGround ? brake * (0.04 + sn * 0.11) : 0;
      rumble = onGround && offTrail ? sn * 0.02 : 0;
    } else if (surface === 'trail') {
      // Sentier : crunch des pneus et graviers.
      carve = onGround ? sn * (0.05 + edge * 0.11) : 0;
      brk = onGround ? brake * (0.06 + sn * 0.2) : 0;
      rumble = onGround ? sn * 0.075 : 0;
    }
    // 'rock' et 'air' : pas de glisse au sol (vent géré plus haut).

    this.carveGain.gain.setTargetAtTime(carve, t, 0.07);
    this.brakeGain.gain.setTargetAtTime(brk, t, 0.07);
    this.rumbleGain.gain.setTargetAtTime(rumble, t, 0.1);

    // Notes de la zone : planifiées à la seconde, jamais par frame.
    if (t >= this.nextNoteAt) {
      const m = ZONE_MUSIC[this.scene.zone];
      if (m.notes.length > 0) {
        const f = m.notes[this.noteStep % m.notes.length];
        this.scheduleNote(f, m.noteGain, m.noteType, m.noteDur);
        this.noteStep++;
      }
      this.nextNoteAt = t + m.noteInterval;
    }
  }

  /** Note douce éphémère routée vers le bus musique. */
  private scheduleNote(freq: number, gain: number, type: OscillatorType, dur: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    try {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g).connect(this.musicBus);
      osc.start(t);
      osc.stop(t + dur + 0.04);
    } catch {
      /* ignore */
    }
  }

  private tone(f0: number, f1: number, duration: number, gain: number, type: OscillatorType = 'sine', delay = 0): void {
    if (!this.ctx || !this.sfxBus || !this.enabled) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(g).connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + duration + 0.03);
    } catch {
      /* ignore */
    }
  }

  private noiseBurst(
    duration: number,
    gain: number,
    freq: number,
    type: BiquadFilterType = 'lowpass',
    rate = 1,
    delay = 0,
  ): void {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer || !this.enabled) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      src.playbackRate.value = rate;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.setValueAtTime(freq, t);
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.35), t + duration);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      src.connect(filter).connect(g).connect(this.sfxBus);
      src.start(t);
      src.stop(t + duration + 0.04);
    } catch {
      /* ignore */
    }
  }

  onJump(): void {
    this.noiseBurst(0.26, 0.16, 1500, 'bandpass', 1.15);
    this.tone(190, 95, 0.22, 0.04, 'sine');
  }

  onLand(impact: number): void {
    const k = Math.min(1, Math.max(0.2, impact / 10));
    this.noiseBurst(0.3, 0.1 + k * 0.18, 620, 'lowpass');
    this.tone(105, 46, 0.24, 0.06 + k * 0.1, 'sine');
  }

  onCrash(): void {
    this.noiseBurst(0.55, 0.32, 820, 'lowpass', 0.82);
    this.tone(92, 38, 0.5, 0.18, 'triangle');
  }

  onRecover(): void {
    this.noiseBurst(0.22, 0.09, 1700, 'bandpass', 1.1);
  }

  onTrick(): void {
    this.tone(660, 990, 0.14, 0.045, 'triangle');
    this.noiseBurst(0.25, 0.08, 2400, 'bandpass', 1.2);
  }

  /** Anneau traversé : carillon cristallin. */
  onRing(): void {
    this.tone(1174.66, 1174.66, 0.22, 0.045, 'sine');
    this.tone(1567.98, 1567.98, 0.3, 0.035, 'sine', 0.06);
    this.tone(2093.0, 2093.0, 0.36, 0.022, 'sine', 0.12);
  }

  /** Porte franchie : bip court et net. */
  onGate(): void {
    this.tone(880, 1320, 0.09, 0.035, 'triangle');
    this.noiseBurst(0.06, 0.03, 1800, 'bandpass', 1.2);
  }

  /** Prise d'escalade : petit frottement rocheux + impact sourd. */
  onHold(): void {
    this.noiseBurst(0.09, 0.07, 950, 'bandpass', 0.95);
    this.tone(150, 110, 0.07, 0.025, 'sine');
  }

  /** Fin de défi : accord montant si réussite, descendant doux sinon. */
  onFinish(success: boolean): void {
    if (success) {
      const chord = [523.25, 659.25, 783.99, 1046.5];
      chord.forEach((f, i) => {
        this.tone(f, f, 0.5 - i * 0.04, 0.055 - i * 0.006, i < 2 ? 'triangle' : 'sine', i * 0.085);
      });
      this.noiseBurst(0.5, 0.03, 3200, 'bandpass', 1.3, 0.22);
    } else {
      this.tone(440, 440, 0.32, 0.038, 'triangle');
      this.tone(349.23, 349.23, 0.34, 0.032, 'triangle', 0.12);
      this.tone(261.63, 261.63, 0.46, 0.028, 'sine', 0.24);
    }
  }

  /** Raccourci de compatibilité : la zone reste lisible pour les tests ou le débogage. */
  getScene(): AudioScene {
    return { ...this.scene };
  }
}
