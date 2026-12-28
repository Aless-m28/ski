/** Panneau de diagnostic performance (F3 ou ?perf=1). */
export interface PerfSnapshot {
  fps: number;
  ms: number;
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  width: number;
  height: number;
  tier: string;
  builtZones: number;
}

export class PerfPanel {
  private readonly el: HTMLElement | null;
  private visible = false;

  constructor(initialVisible: boolean) {
    this.el = document.getElementById('perf-panel');
    this.setVisible(initialVisible || new URLSearchParams(window.location.search).get('perf') === '1');
  }

  private setVisible(v: boolean): void {
    this.visible = v;
    if (this.el) this.el.hidden = !v;
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  update(s: PerfSnapshot): void {
    if (!this.visible || !this.el) return;
    const set = (id: string, value: string): void => {
      const node = document.getElementById(id);
      if (node) node.textContent = value;
    };
    set('perf-fps', `${s.fps.toFixed(1)} i/s`);
    set('perf-ms', `${s.ms.toFixed(1)} ms`);
    set('perf-calls', `${s.calls}`);
    set('perf-tris', `${Math.round(s.triangles / 1000)} k`);
    set('perf-geo', `${s.geometries}`);
    set('perf-tex', `${s.textures}`);
    set('perf-res', `${s.width}×${s.height} · ${s.tier} · ${s.builtZones} zone(s)`);
  }
}
