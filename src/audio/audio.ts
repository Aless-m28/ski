/** Ambiance sonore procédurale : vent, carres, poudreuse, saut, atterrissage, chute. */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private carveGain: GainNode | null = null;
  private brakeGain: GainNode | null = null;
  private rumbleGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;

  async start(): Promise<void> {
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

      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.72 : 0;
      master.connect(ctx.destination);
      this.master = master;

      // Bruit blanc réutilisable.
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

      // Vent : passe-bas modulé par la vitesse.
      const wind = ctx.createBufferSource();
      wind.buffer = buffer;
      wind.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.05;
      wind.connect(windFilter).connect(windGain).connect(master);
      wind.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Carres : sifflement médium-aigu.
      const carve = ctx.createBufferSource();
      carve.buffer = buffer;
      carve.loop = true;
      carve.playbackRate.value = 1.11;
      const carveFilter = ctx.createBiquadFilter();
      carveFilter.type = 'bandpass';
      carveFilter.frequency.value = 1850;
      carveFilter.Q.value = 0.9;
      const carveGain = ctx.createGain();
      carveGain.gain.value = 0;
      carve.connect(carveFilter).connect(carveGain).connect(master);
      carve.start();
      this.carveGain = carveGain;

      // Freinage : raclement appuyé.
      const brake = ctx.createBufferSource();
      brake.buffer = buffer;
      brake.loop = true;
      brake.playbackRate.value = 0.86;
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass';
      brakeFilter.frequency.value = 760;
      brakeFilter.Q.value = 0.7;
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brake.connect(brakeFilter).connect(brakeGain).connect(master);
      brake.start();
      this.brakeGain = brakeGain;

      // Poudreuse : grondement sourd.
      const rumble = ctx.createBufferSource();
      rumble.buffer = buffer;
      rumble.loop = true;
      rumble.playbackRate.value = 0.52;
      const rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 170;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0;
      rumble.connect(rumbleFilter).connect(rumbleGain).connect(master);
      rumble.start();
      this.rumbleGain = rumbleGain;

      if (ctx.state === 'suspended') await this.resume();
    } catch {
      // Audio indisponible : le jeu reste pleinement jouable en silence.
      this.ctx = null;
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
      this.master.gain.setTargetAtTime(on ? 0.72 : 0, t, 0.06);
    }
    if (on && this.ctx) void this.resume();
  }

  /** Met à jour les nappes continues selon la glisse. */
  update(speedKmh: number, edge: number, brake: number, offTrail: boolean, airborne: boolean, active: boolean): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.carveGain || !this.brakeGain || !this.rumbleGain) return;
    const t = this.ctx.currentTime;
    const sn = Math.min(1, Math.max(0, speedKmh / 110));
    const windLevel = active ? 0.035 + sn * sn * 0.2 + (airborne ? 0.06 : 0) : 0.025;
    this.windGain.gain.setTargetAtTime(this.enabled ? windLevel : 0, t, 0.12);
    this.windFilter.frequency.setTargetAtTime(320 + sn * 880 + (airborne ? 260 : 0), t, 0.15);
    const carve = active && !airborne ? edge * sn * 0.11 : 0;
    this.carveGain.gain.setTargetAtTime(this.enabled ? carve : 0, t, 0.06);
    const brk = active && !airborne ? brake * (0.05 + sn * 0.22) : 0;
    this.brakeGain.gain.setTargetAtTime(this.enabled ? brk : 0, t, 0.06);
    const rumble = active && !airborne && offTrail ? sn * 0.13 : 0;
    this.rumbleGain.gain.setTargetAtTime(this.enabled ? rumble : 0, t, 0.09);
  }

  private tone(f0: number, f1: number, duration: number, gain: number, type: OscillatorType = 'sine'): void {
    if (!this.ctx || !this.master || !this.enabled) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + duration + 0.03);
    } catch {
      /* ignore */
    }
  }

  private noiseBurst(duration: number, gain: number, freq: number, type: BiquadFilterType = 'lowpass', rate = 1): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || !this.enabled) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime;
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
      src.connect(filter).connect(g).connect(this.master);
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
}
