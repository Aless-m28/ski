/**
 * Mesure reelle de la cadence d'images et test de performance de 10 secondes.
 * Le HUD affichait ~63 i/s meme quand le rendu etait lent : l'ancien calcul
 * ignorait les images de plus de 0,5 s et ne se mettait donc jamais a jour.
 * Ici chaque image compte (bornee a 2 s pour un onglet en arriere-plan).
 */
export interface PerfTestResult {
  avg: number;
  min: number;
  seconds: number;
  frames: number;
  preset: string;
}

export class PerfMeter {
  /** Cadence lisse affichee (i/s). */
  fps = 60;
  /** Duree d'image lissee (ms). */
  frameMs = 16.7;
  test: PerfTestResult | null = null;

  private testActive = false;
  private testLeft = 0;
  private testTotal = 10;
  private testPreset = '';
  private tSumMs = 0;
  private tFrames = 0;
  private tSeconds = 0;
  private bucketT = 0;
  private bucketN = 0;
  private tMin = Infinity;

  /** Une image vient de s'ecouler : dtRaw en secondes (non borne). */
  sample(dtRaw: number): void {
    if (!(dtRaw > 0)) return;
    const ms = Math.min(2000, Math.max(1, dtRaw * 1000));
    // Reaction rapide quand la cadence s'effondre, lissage sinon.
    const a = ms > 250 ? 0.4 : 0.1;
    this.frameMs += (ms - this.frameMs) * a;
    this.fps = 1000 / Math.max(1, this.frameMs);

    if (this.testActive) {
      const sec = Math.min(dtRaw, 2);
      this.tSeconds += sec;
      this.tSumMs += ms;
      this.tFrames++;
      this.bucketT += sec;
      this.bucketN++;
      // Minimum = pire fenetre de 0,5 s (ignore les micro-a-coups isoles).
      if (this.bucketT >= 0.5) {
        const f = this.bucketN / this.bucketT;
        if (f < this.tMin) this.tMin = f;
        this.bucketT = 0;
        this.bucketN = 0;
      }
      this.testLeft = Math.max(0, this.testTotal - this.tSeconds);
      if (this.testLeft <= 0) this.finishTest();
    }
  }

  get testRunning(): boolean {
    return this.testActive;
  }

  get testRemaining(): number {
    return this.testActive ? this.testLeft : 0;
  }

  startTest(seconds: number, presetLabel: string): void {
    this.testActive = true;
    this.testTotal = seconds;
    this.testLeft = seconds;
    this.testPreset = presetLabel;
    this.tSumMs = 0;
    this.tFrames = 0;
    this.tSeconds = 0;
    this.bucketT = 0;
    this.bucketN = 0;
    this.tMin = Infinity;
    this.test = null;
  }

  private finishTest(): void {
    this.testActive = false;
    const avg = this.tSeconds > 0 ? this.tFrames / this.tSeconds : this.fps;
    const min = Number.isFinite(this.tMin) ? this.tMin : avg;
    this.test = {
      avg,
      min: Math.min(min, avg),
      seconds: this.tSeconds,
      frames: this.tFrames,
      preset: this.testPreset,
    };
  }
}
