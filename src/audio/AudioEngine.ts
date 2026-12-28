import type { DisciplineId } from '../disciplines/types';
import type { SnowType } from '../physics/Snow';

/**
 * Moteur audio procedural (WebAudio) : aucun fichier son, tout est synthetise.
 * - Ambiance par zone : vent d'altitude, silence des creux, oiseaux en foret,
 *   foule + musique discrete en station, ronronnement des remontees.
 * - Actions : skis sur poudreuse / compacte / glace (boucle liee a la vitesse),
 *   carres, saut, reception, chute, relevement, freinage, snowboard, wingsuit,
 *   parapente, luge, snowmobile (regime moteur), bips de gare.
 * - Interface : clic et confirmation discrets (anti-repetition).
 * - Mixage : 3 bus (ambiance, effets, interface) + coupure generale.
 * Le contexte n'est cree qu'au premier clic / touche du joueur (pas de lecture bloquee).
 */

export type AudioBus = 'ambience' | 'effects' | 'ui';
export type AudioZone = 'altitude' | 'forest' | 'station' | 'hollow' | 'slope';

export interface AudioMix {
  ambience: number;
  effects: number;
  ui: number;
  muted: boolean;
}

export interface AudioState {
  zone: AudioZone;
  wind: number;
  speed: number;
  mode: string;
  discipline: DisciplineId;
  snow: SnowType;
  edge: number;
  brake: boolean;
  grounded: boolean;
  lift: boolean;
  night: boolean;
  landings: number;
  crashes: number;
  jumps: number;
}

/** Boucle de bruit ou d'oscillateur : gain reglable et lissage. */
interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode | null;
  set(v: number, tc?: number): void;
  setFreq(f: number, tc?: number): void;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: Record<AudioBus, GainNode> | null = null;
  private mix: AudioMix = { ambience: 0.7, effects: 0.8, ui: 0.6, muted: false };
  private started = false;

  private windLow!: Loop;
  private windHigh!: Loop;
  private forestHiss!: Loop;
  private stationMurmur!: Loop;
  private stationMusic!: Loop;
  private liftHum!: Loop;
  private ski!: Loop;
  private carve!: Loop;
  private engine!: Loop;
  private air!: Loop;
  private sled!: Loop;
  private liftOsc: OscillatorNode | null = null;
  private engineOsc: OscillatorNode[] = [];

  private prev = { landings: 0, crashes: 0, jumps: 0, mode: 'ground', lift: false };
  private birdIn = 1.5;
  private lastUi = 0;
  private noiseBuf: AudioBuffer | null = null;
  private lastVol = { ambience: -1, effects: -1, ui: -1, muted: null as boolean | null };

  get running(): boolean {
    return this.started;
  }

  /** A appeler sur le premier geste du joueur (clic / touche). Idempotent. */
  start(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC: typeof AudioContext | undefined =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.started = true;
    } catch {
      return;
    }
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume();
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);
    this.bus = { ambience: ctx.createGain(), effects: ctx.createGain(), ui: ctx.createGain() };
    for (const k of ['ambience', 'effects', 'ui'] as AudioBus[]) this.bus[k].connect(this.master);

    // Bruit blanc recycle (source de quasi tous les souffles).
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    const mkLoop = (bus: AudioBus, type: BiquadFilterType, freq: number, q: number): Loop => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(this.bus![bus]);
      src.start(0, Math.random() * 1.5);
      return {
        gain: g,
        filter: f,
        set: (v: number, tc = 0.12) => g.gain.setTargetAtTime(Math.max(0.0001, v), ctx.currentTime, tc),
        setFreq: (v: number, tc = 0.1) => f.frequency.setTargetAtTime(Math.max(20, v), ctx.currentTime, tc),
      };
    };
    // Ambiance.
    this.windLow = mkLoop('ambience', 'bandpass', 380, 0.6);
    this.windHigh = mkLoop('ambience', 'bandpass', 1100, 0.8);
    this.forestHiss = mkLoop('ambience', 'bandpass', 5200, 0.7);
    this.stationMurmur = mkLoop('ambience', 'lowpass', 340, 0.5);
    this.liftHum = mkLoop('ambience', 'lowpass', 160, 0.7);
    this.liftOsc = ctx.createOscillator();
    this.liftOsc.type = 'sawtooth';
    this.liftOsc.frequency.value = 62;
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      this.liftOsc.connect(g);
      g.connect(this.bus.ambience);
      this.liftOsc.start();
      this.liftHum = {
        gain: g,
        filter: null,
        set: (v: number, tc = 0.2) => g.gain.setTargetAtTime(Math.max(0.0001, v), ctx.currentTime, tc),
        setFreq: (v: number, tc = 0.2) => this.liftOsc!.frequency.setTargetAtTime(Math.max(10, v), ctx.currentTime, tc),
      };
    }
    // Musique discrete de station : sinus doux (accord ouvert), tres bas.
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      for (const fr of [196, 293.66, 392]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = fr;
        const og = ctx.createGain();
        og.gain.value = 0.33;
        o.connect(og);
        og.connect(g);
        o.start();
      }
      g.connect(this.bus.ambience);
      this.stationMusic = {
        gain: g,
        filter: null,
        set: (v: number, tc = 0.5) => g.gain.setTargetAtTime(Math.max(0.0001, v), ctx.currentTime, tc),
        setFreq: () => undefined,
      };
    }

    // Effets continus.
    this.ski = mkLoop('effects', 'bandpass', 1950, 0.9);
    this.carve = mkLoop('effects', 'bandpass', 3400, 2.4);
    this.sled = mkLoop('effects', 'bandpass', 1300, 1.3);
    this.air = mkLoop('effects', 'bandpass', 700, 0.5);
    // Moteur snowmobile : dent de scie + carre, filtré.
    {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 420;
      const g = ctx.createGain();
      g.gain.value = 0;
      f.connect(g);
      g.connect(this.bus.effects);
      for (const t of ['sawtooth', 'square'] as OscillatorType[]) {
        const o = ctx.createOscillator();
        o.type = t;
        o.frequency.value = 52;
        const og = ctx.createGain();
        og.gain.value = t === 'sawtooth' ? 0.6 : 0.3;
        o.connect(og);
        og.connect(f);
        o.start();
        this.engineOsc.push(o);
      }
      this.engine = {
        gain: g,
        filter: f,
        set: (v: number, tc = 0.1) => g.gain.setTargetAtTime(Math.max(0.0001, v), ctx.currentTime, tc),
        setFreq: (v: number, tc = 0.08) => f.frequency.setTargetAtTime(Math.max(60, v), ctx.currentTime, tc),
      };
    }

    this.applyMix(this.mix, true);
    (window as unknown as { __alpineAudio?: AudioEngine }).__alpineAudio = this;
  }

  get debugInfo(): { started: boolean; state: string; mix: AudioMix } {
    return { started: this.started, state: this.ctx ? this.ctx.state : 'none', mix: { ...this.mix } };
  }

  applyMix(mix: AudioMix, force = false): void {
    this.mix = { ...mix };
    if (!this.ctx || !this.bus || !this.master) return;
    const t = this.ctx.currentTime;
    const curve = (v: number): number => Math.pow(Math.max(0, Math.min(1, v)), 1.5);
    for (const k of ['ambience', 'effects', 'ui'] as AudioBus[]) {
      const v = this.mix[k];
      if (force || this.lastVol[k] !== v) {
        this.bus[k].gain.setTargetAtTime(curve(v), t, 0.05);
        this.lastVol[k] = v;
      }
    }
    if (force || this.lastVol.muted !== this.mix.muted) {
      this.master.gain.setTargetAtTime(this.mix.muted ? 0 : 0.9, t, 0.04);
      this.lastVol.muted = this.mix.muted;
    }
  }

  private canPlay(): boolean {
    return this.started && !!this.ctx && this.ctx.state === 'running' && !this.mix.muted;
  }

  private tone(freq: number, dur: number, gain: number, bus: AudioBus, type: OscillatorType = 'sine', slideTo = 0, delay = 0): void {
    if (!this.ctx || !this.bus) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo > 0) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(this.bus[bus]);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  private burst(dur: number, gain: number, freq: number, type: BiquadFilterType, bus: AudioBus, delay = 0, slideTo = 0): void {
    if (!this.ctx || !this.noiseBuf || !this.bus) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (slideTo > 0) f.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.bus[bus]);
    src.start(t0, Math.random());
    src.stop(t0 + dur + 0.03);
  }

  /** Clic d'interface discret, anti-repetition (40 ms). */
  uiClick(): void {
    if (!this.canPlay()) return;
    const now = performance.now();
    if (now - this.lastUi < 40) return;
    this.lastUi = now;
    this.tone(720, 0.035, 0.05, 'ui', 'sine', 620);
  }

  uiConfirm(): void {
    if (!this.canPlay()) return;
    const now = performance.now();
    if (now - this.lastUi < 40) return;
    this.lastUi = now;
    this.tone(620, 0.06, 0.055, 'ui', 'sine', 700);
    this.tone(930, 0.09, 0.05, 'ui', 'sine', 0, 0.06);
  }

  uiError(): void {
    if (!this.canPlay()) return;
    this.tone(180, 0.12, 0.06, 'ui', 'triangle', 140);
  }

  update(dt: number, s: AudioState): void {
    if (!this.started || !this.ctx || !this.bus) return;
    const on = this.ctx.state === 'running';
    const now = this.ctx.currentTime;
    const w = s.wind;

    let windLow = 0.03 + w * 0.007;
    let windHigh = w * 0.002;
    let hiss = 0;
    let murmur = 0;
    let music = 0;
    let hum = 0;
    if (s.zone === 'altitude') {
      windLow = 0.08 + w * 0.016;
      windHigh = 0.02 + w * 0.008;
    } else if (s.zone === 'hollow') {
      windLow = 0.006 + w * 0.0015;
      windHigh = 0;
    } else if (s.zone === 'forest') {
      windLow = 0.012 + w * 0.003;
      windHigh = w * 0.0008;
      hiss = s.night ? 0.012 : 0.04;
    } else if (s.zone === 'station') {
      murmur = s.night ? 0.025 : 0.06;
      music = s.night ? 0.03 : 0.022;
      windLow = 0.01 + w * 0.002;
    }
    if (s.lift) hum = 0.085;
    this.windLow.set(on ? windLow : 0, 0.25);
    this.windHigh.set(on ? windHigh : 0, 0.25);
    this.forestHiss.set(on ? hiss : 0, 0.3);
    this.stationMurmur.set(on ? murmur : 0, 0.3);
    this.stationMusic.set(on ? music : 0, 0.5);
    this.liftHum.set(on ? hum : 0, 0.2);
    if (hum > 0) this.liftHum.setFreq(62 + hum * 120, 0.25);

    const twoPlanks = s.discipline === 'ski' || s.discipline === 'snowboard';
    const grounded = s.mode === 'ground' && s.grounded;
    const skiGain = on && grounded && twoPlanks && s.speed > 0.6 ? Math.min(0.24, 0.03 + (s.speed / 42) * 0.2) + (s.brake ? 0.06 : 0) : 0;
    this.ski.set(skiGain, 0.07);
    this.ski.setFreq(s.snow === 'powder' ? 760 : s.snow === 'ice' ? 4200 : 1950, 0.12);
    const carveGain = on && grounded && twoPlanks && s.speed > 7 && Math.abs(s.edge) > 0.3 ? Math.min(0.2, (Math.abs(s.edge) - 0.3) * (s.speed / 38) * 0.26) : 0;
    this.carve.set(carveGain, 0.06);
    this.carve.setFreq(2600 + Math.min(1, s.speed / 40) * 1800, 0.1);
    const sledGain = on && grounded && s.discipline === 'sled' && s.speed > 1.5 ? Math.min(0.2, 0.04 + s.speed / 60) : 0;
    this.sled.set(sledGain, 0.08);
    const flying = s.mode === 'flying' || s.mode === 'air';
    const airGain = on && flying && (s.discipline === 'wingsuit' || s.discipline === 'paraglider') ? Math.min(0.3, 0.05 + (s.speed / 50) * 0.24) : 0;
    this.air.set(airGain, 0.15);
    this.air.setFreq(620 + Math.min(1600, s.speed * 18), 0.15);
    const moto = on && grounded && s.discipline === 'snowmobile';
    this.engine.set(moto ? 0.055 + Math.min(0.11, s.speed / 260) : 0, 0.1);
    if (moto) {
      const f = 46 + Math.min(1.4, s.speed / 32) * 62;
      for (const o of this.engineOsc) o.frequency.setTargetAtTime(o.type === 'square' ? f * 1.5 : f, now, 0.08);
      this.engine.setFreq(360 + Math.min(1, s.speed / 35) * 520, 0.1);
    }

    if (on && s.zone === 'forest' && !s.night) {
      this.birdIn -= dt;
      if (this.birdIn <= 0) {
        this.birdIn = 1.4 + Math.random() * 3.2;
        const base = 2300 + Math.random() * 1800;
        const notes = 2 + Math.floor(Math.random() * 2);
        for (let i = 0; i < notes; i++) {
          this.tone(base * (0.9 + Math.random() * 0.25), 0.07, 0.022, 'ambience', 'sine', base * (1.15 + Math.random() * 0.25), i * 0.085);
        }
      }
    }

    if (on) {
      const p = this.prev;
      if (s.jumps > p.jumps) this.burst(0.22, 0.1, 900, 'bandpass', 'effects', 0, 2200);
      if (s.landings > p.landings) {
        this.tone(84, 0.18, 0.22, 'effects', 'sine', 46);
        this.burst(0.16, 0.13, 520, 'lowpass', 'effects');
      }
      if (s.crashes > p.crashes) {
        this.burst(0.34, 0.2, 760, 'lowpass', 'effects', 0, 160);
        this.tone(70, 0.24, 0.18, 'effects', 'sine', 40);
      }
      if (p.mode === 'crashed' && s.mode !== 'crashed') this.burst(0.2, 0.08, 1600, 'bandpass', 'effects', 0, 2600);
      if (s.lift && !p.lift) {
        this.tone(880, 0.09, 0.06, 'effects', 'square');
        this.tone(1320, 0.12, 0.055, 'effects', 'square', 0, 0.12);
      }
      if (!s.lift && p.lift) this.tone(660, 0.08, 0.05, 'effects', 'square');
    }
    const p = this.prev;
    p.jumps = s.jumps;
    p.landings = s.landings;
    p.crashes = s.crashes;
    p.mode = s.mode;
    p.lift = s.lift;
  }
}
