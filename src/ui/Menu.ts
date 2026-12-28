import type { CameraMode, QualityLevel, Settings, SettingsData } from '../core/Settings';
import { DISCIPLINE_IDS, type DisciplineId } from '../disciplines/types';
import { ACTIVITIES, type ActivityDef } from '../activities/Activities';
import { DIFFICULTY_META, type TrailDef } from '../world/Trails';
import { ZONE_NAME, type Totals } from '../progression/Progression';
import { DISCIPLINE_META, LOOK_SETS, type Equipment, type LookId } from '../equipment/Equipment';
import { PAD_DEFAULTS, PAD_ACTIONS, padLabel, type PadBinding } from '../input/Gamepad';
import type { ProfileInfo } from '../progression/SaveStore';

const QUALITY_LABEL: Record<QualityLevel, string> = { low: 'Basse', medium: 'Moyenne', high: 'Haute', ultra: 'Ultra' };
const CAMERA_LABEL: Record<CameraMode, string> = { ground: 'Vue de dessus (classique)', shoulder: 'Par-dessus l’épaule' };

/** Actions remappables (ordre d'affichage) et libelle. */
export const KEY_ACTIONS: Array<{ id: string; label: string; group: string }> = [
  { id: 'forward', label: 'Avancer', group: 'Déplacement' },
  { id: 'left', label: 'Tourner à gauche', group: 'Déplacement' },
  { id: 'back', label: 'Reculer / freiner', group: 'Déplacement' },
  { id: 'right', label: 'Tourner à droite', group: 'Déplacement' },
  { id: 'brake', label: 'Frein', group: 'Déplacement' },
  { id: 'jump', label: 'Sauter', group: 'Déplacement' },
  { id: 'aero', label: 'Aéroporté / figure', group: 'Déplacement' },
  { id: 'lean', label: 'Relevé après chute', group: 'Déplacement' },
  { id: 'interact', label: 'Embarquer / descendre (gare, refuge)', group: 'Interaction' },
  { id: 'camera', label: 'Changer de caméra', group: 'Caméra' },
  { id: 'cameraReset', label: 'Recentrer la caméra', group: 'Caméra' },
  { id: 'map', label: 'Ouvrir la carte', group: 'Interface' },
  { id: 'menu', label: 'Menu (réglages, sauvegarde)', group: 'Interface' },
  { id: 'minimap', label: 'Mini-carte en jeu', group: 'Interface' },
  { id: 'disc:ski', label: 'Discipline : Ski', group: 'Disciplines' },
  { id: 'disc:snowboard', label: 'Discipline : Snowboard', group: 'Disciplines' },
  { id: 'disc:luge', label: 'Discipline : Luge', group: 'Disciplines' },
  { id: 'disc:snowmobile', label: 'Discipline : Motoneige', group: 'Disciplines' },
  { id: 'disc:wingsuit', label: 'Discipline : Wingsuit', group: 'Disciplines' },
  { id: 'disc:paraglider', label: 'Discipline : Parapente', group: 'Disciplines' },
];

interface ActivityUI {
  def: ActivityDef;
  status: 'done' | 'available' | 'locked' | 'todo';
  lockedText: string;
  best: string;
  credits: number;
}

/**
 * Menu d'accueil et de pause : demarrage, reprise, qualite, camera, activites
 * (lancement), pistes, suivi de progression, sauvegarde/profils, et reglages
 * avances (remappage clavier complet, manette, sensibilite, inversion Y).
 */
export class Menu {
  private readonly root = document.getElementById('menu');
  private readonly playBtn = document.getElementById('btn-play') as HTMLButtonElement | null;
  private readonly activitiesEl = document.getElementById('menu-activities');
  private readonly trailsEl = document.getElementById('menu-trails');
  private readonly cameraEl = document.getElementById('menu-camera');
  private readonly qualityEl = document.getElementById('menu-quality');
  private readonly sensEl = document.getElementById('menu-sensitivity') as HTMLInputElement | null;
  private readonly guideEl = document.getElementById('menu-guide');
  private readonly equipEl = document.getElementById('menu-equip');
  private readonly progressEl = document.getElementById('menu-progress');
  private readonly summaryEl = document.getElementById('menu-summary');
  private readonly actionsEl = document.getElementById('menu-actions');
  private readonly profilesEl = document.getElementById('menu-profiles');
  private readonly saveFileEl = document.getElementById('menu-save-file');
  private readonly exportBtn = document.getElementById('btn-save-export') as HTMLButtonElement | null;
  private readonly importBtn = document.getElementById('btn-save-import') as HTMLButtonElement | null;
  private readonly importInput = document.getElementById('save-import-input') as HTMLInputElement | null;
  private readonly padToggle = document.getElementById('menu-pad-toggle') as HTMLInputElement | null;
  private readonly padDeadEl = document.getElementById('menu-pad-deadzone') as HTMLInputElement | null;
  private readonly padDeadVal = document.getElementById('menu-pad-deadzone-val');
  private readonly padInvert = document.getElementById('menu-invert-y') as HTMLInputElement | null;
  private readonly padStatus = document.getElementById('menu-pad-status');
  private readonly padActionsEl = document.getElementById('menu-pad-actions');
  private readonly mouseInvert = document.getElementById('menu-mouse-invert') as HTMLInputElement | null;
  private readonly mouseSensEl = document.getElementById('menu-mouse-sens') as HTMLInputElement | null;
  private readonly mouseSensVal = document.getElementById('menu-mouse-sens-val');
  private readonly layoutEl = document.getElementById('menu-layout');
  private readonly tabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tab]'));
  private readonly tabPanes = Array.from(document.querySelectorAll<HTMLElement>('[data-pane]'));

  private settings: Settings | null = null;
  private camera: CameraMode = 'ground';
  private quality: QualityLevel = 'high';
  private sensitivity = 1;
  private checkpoint: string | null = null;
  private activities: ActivityUI[] = [];
  private trails: TrailDef[] = [];
  private guideId: string | null = null;
  private equipment: Equipment | null = null;

  // Capture de touche / bouton manette en cours.
  private capture: { kind: 'key'; action: string; slot: number } | { kind: 'pad'; action: string } | null = null;
  private padPressed: string[] = [];
  private padConnected = false;
  private padName = '';
  private padPoll = 0;

  constructor(
    private readonly onPlay: () => void,
    private readonly onCamera: (m: CameraMode) => void,
    private readonly onQuality: (q: QualityLevel) => void,
    private readonly onSensitivity: (v: number) => void,
    private readonly onActivity: (id: string) => void,
    private readonly onTeleport: (destId: string) => void,
    private readonly onGuide: (destId: string) => void,
    private readonly onStopGuide: () => void,
    private readonly onKeyAction: (action: string, code: string | null, slot: number) => void,
    private readonly onKeysReset: () => void,
    private readonly onLayout: (layout: 'azerty' | 'qwerty') => void,
    private readonly onPadKey: (action: string, button: number | null) => void,
    private readonly onPadReset: () => void,
    private readonly onPadSettings: () => void,
    private readonly onProfileCreate: (name: string) => void,
    private readonly onProfileSwitch: (id: string) => void,
    private readonly onProfileDelete: (id: string) => void,
    private readonly onExport: () => void,
    private readonly onImportFile: (file: File) => void,
    private readonly onLook: (id: LookId) => void,
  ) {
    this.playBtn?.addEventListener('click', () => this.onPlay());
    this.bindTabs();
    this.bindSettings();
    this.bindActions();
    this.bindProfiles();
    this.bindPadCapture();
  }

  /** Pour les tests : expose la capture courante. */
  get capturing(): string | null {
    if (!this.capture) return null;
    return this.capture.kind === 'key' ? `${this.capture.action}:${this.capture.slot}` : `pad:${this.capture.action}`;
  }

  private bindTabs(): void {
    for (const b of this.tabBtns) {
      b.addEventListener('click', () => this.showTab(b.dataset.tab || 'jeu'));
    }
  }

  showTab(tab: string): void {
    for (const b of this.tabBtns) b.classList.toggle('active', b.dataset.tab === tab);
    for (const p of this.tabPanes) p.classList.toggle('hidden', p.dataset.pane !== tab);
  }

  private bindSettings(): void {
    if (this.qualityEl) {
      this.qualityEl.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest('button[data-q]') as HTMLButtonElement | null;
        if (b) this.onQuality(b.dataset.q as QualityLevel);
      });
    }
    if (this.cameraEl) {
      this.cameraEl.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest('button[data-cam]') as HTMLButtonElement | null;
        if (b) this.onCamera(b.dataset.cam as CameraMode);
      });
    }
    if (this.sensEl) {
      this.sensEl.addEventListener('input', () => {
        this.syncSliderLabel(this.sensEl, this.mouseSensVal);
      });
      this.sensEl.addEventListener('change', () => this.onSensitivity(Number(this.sensEl!.value)));
    }
    if (this.mouseSensEl) {
      this.mouseSensEl.addEventListener('input', () => this.syncSliderLabel(this.mouseSensEl, this.mouseSensVal));
      this.mouseSensEl.addEventListener('change', () => this.onSensitivity(Number(this.mouseSensEl!.value)));
    }
    if (this.mouseInvert) {
      this.mouseInvert.addEventListener('change', () => this.onPadSettings());
    }
    if (this.padToggle || this.padDeadEl || this.padInvert) {
      for (const el of [this.padToggle, this.padDeadEl, this.padInvert]) {
        if (!el) continue;
        el.addEventListener('change', () => {
          if (this.padDeadEl && this.padDeadVal) this.padDeadVal.textContent = Number(this.padDeadEl.value).toFixed(2);
          this.onPadSettings();
        });
        el.addEventListener('input', () => {
          if (this.padDeadEl && this.padDeadVal) this.padDeadVal.textContent = Number(this.padDeadEl.value).toFixed(2);
        });
      }
    }
    if (this.layoutEl) {
      this.layoutEl.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest('button[data-layout]') as HTMLButtonElement | null;
        if (b) {
          this.onLayout(b.dataset.layout as 'azerty' | 'qwerty');
          this.renderKeys();
        }
      });
    }
  }

  private syncSliderLabel(input: HTMLInputElement, label: HTMLElement | null): void {
    if (label) label.textContent = `${Number(input.value).toFixed(1)}×`;
  }

  private bindActions(): void {
    if (this.actionsEl) {
      this.actionsEl.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const reset = t.closest('button[data-act-reset]') as HTMLButtonElement | null;
        if (reset) {
          this.stopCapture();
          this.onKeysReset();
          this.renderKeys();
          return;
        }
        const clear = t.closest('button[data-act-clear]') as HTMLButtonElement | null;
        if (clear) {
          this.stopCapture();
          const parts = (clear.dataset.actClear || '').split(':');
          const slot = Number(parts.pop());
          this.onKeyAction(parts.join(':'), null, slot);
          this.renderKeys();
          return;
        }
        const key = t.closest('button[data-key]') as HTMLButtonElement | null;
        if (key) {
          const parts = (key.dataset.key || '').split(':');
          const slot = Number(parts.pop());
          const action = parts.join(':');
          const c = this.capture;
          if (c && c.kind === 'key' && c.action === action && c.slot === slot) {
            this.stopCapture();
          } else {
            this.startKeyCapture(action, slot);
          }
        }
      });
      // Capture clavier en phase de capture (avant le jeu et les raccourcis).
      window.addEventListener('keydown', (e) => {
        if (!this.capture || this.capture.kind !== 'key') return;
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') {
          this.stopCapture();
          return;
        }
        const c = this.capture;
        this.capture = null;
        this.actionsEl?.classList.remove('capturing');
        this.onKeyAction(c.action, e.code, c.slot);
        this.renderKeys();
      }, true);
      window.addEventListener('keyup', (e) => {
        if (this.capture && this.capture.kind === 'key') {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
    }
    if (this.padActionsEl) {
      this.padActionsEl.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const reset = t.closest('button[data-pad-reset]') as HTMLButtonElement | null;
        if (reset) {
          this.capture = null;
          this.onPadReset();
          this.renderPadActions();
          return;
        }
        const clear = t.closest('button[data-pad-clear]') as HTMLButtonElement | null;
        if (clear) {
          this.capture = null;
          this.onPadKey(clear.dataset.padClear || '', null);
          this.renderPadActions();
          return;
        }
        const btn = t.closest('button[data-pad]') as HTMLButtonElement | null;
        if (btn) {
          const action = btn.dataset.pad || '';
          if (this.capture && this.capture.kind === 'pad' && this.capture.action === action) this.stopCapture();
          else this.startPadCapture(action);
        }
      });
    }
  }

  private startKeyCapture(action: string, slot: number): void {
    this.capture = { kind: 'key', action, slot };
    this.actionsEl?.classList.add('capturing');
    this.renderKeys();
  }

  private startPadCapture(action: string): void {
    this.capture = { kind: 'pad', action };
    this.padPressed = [];
    this.padActionsEl?.classList.add('capturing');
    this.renderPadActions();
  }

  private stopCapture(): void {
    this.capture = null;
    this.padPressed = [];
    this.actionsEl?.classList.remove('capturing');
    this.padActionsEl?.classList.remove('capturing');
  }

  /** Polling manette pendant une capture de bouton (30 ms) : premier bouton presse. */
  private bindPadCapture(): void {
    window.setInterval(() => {
      if (!this.capture || this.capture.kind !== 'pad') return;
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const p of pads) {
        if (!p || !p.connected) continue;
        for (let i = 0; i < p.buttons.length; i++) {
          const b = p.buttons[i];
          const down = b.pressed || b.value > 0.5;
          if (down && !this.padPressed.includes(`b${i}`)) {
            const c = this.capture;
            this.stopCapture();
            if (c && c.kind === 'pad') this.onPadKey(c.action, i);
            this.renderPadActions();
            return;
          }
          if (!down) this.padPressed = this.padPressed.filter((x) => x !== `b${i}`);
        }
        // Croix directionnelle : boutons 12-15 traites comme des boutons standards.
        for (let i = 0; i < p.axes.length && i < 2; i++) {
          const v = p.axes[i];
          const key = `a${i}${v > 0.7 ? '+' : v < -0.7 ? '-' : '0'}`;
          if (v > 0.7 || v < -0.7) {
            if (!this.padPressed.includes(key)) {
              // Les sticks ne sont pas remappables ici : seule la croix (boutons) l'est.
              this.padPressed = [];
            }
          }
        }
      }
    }, 30);
  }

  private bindProfiles(): void {
    if (this.profilesEl) {
      this.profilesEl.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const load = t.closest('button[data-prof-load]') as HTMLButtonElement | null;
        if (load) {
          this.stopCapture();
          this.onProfileSwitch(load.dataset.profLoad || '');
          return;
        }
        const del = t.closest('button[data-prof-del]') as HTMLButtonElement | null;
        if (del) {
          this.stopCapture();
          this.onProfileDelete(del.dataset.profDel || '');
        }
      });
    }
    if (this.exportBtn) this.exportBtn.addEventListener('click', () => this.onExport());
    if (this.importBtn && this.importInput) {
      this.importBtn.addEventListener('click', () => {
        this.importInput.value = '';
        this.importInput.click();
      });
      this.importInput.addEventListener('change', () => {
        const f = this.importInput.files && this.importInput.files[0];
        if (f) this.onImportFile(f);
      });
    }
  }

  // ------------------------------------------------------------ etat du menu

  /** Fige la liste des activites (statuts, records, credits). */
  setActivities(activities: Array<{ def: ActivityDef; status: ActivityUI['status']; lockedText: string; best: string; credits: number }>, _progress: unknown, currentId: string | null, runStatus: string | null): void {
    this.activities = activities.map((a) => ({ ...a }));
    this.renderActivities(currentId, runStatus);
  }

  setState(camera: CameraMode, quality: QualityLevel, sensitivity: number, checkpoint: string | null): void {
    this.camera = camera;
    this.quality = quality;
    this.sensitivity = sensitivity;
    this.checkpoint = checkpoint;
    if (this.cameraEl) {
      for (const b of Array.from(this.cameraEl.querySelectorAll<HTMLButtonElement>('button[data-cam]'))) {
        b.classList.toggle('active', b.dataset.cam === camera);
      }
    }
    if (this.qualityEl) {
      for (const b of Array.from(this.qualityEl.querySelectorAll<HTMLButtonElement>('button[data-q]'))) {
        b.classList.toggle('active', b.dataset.q === quality);
      }
    }
    if (this.sensEl) {
      this.sensEl.value = String(sensitivity);
      this.syncSliderLabel(this.sensEl, this.mouseSensVal);
    }
    if (this.mouseSensEl) {
      this.mouseSensEl.value = String(sensitivity);
      this.syncSliderLabel(this.mouseSensEl, this.mouseSensVal);
    }
    if (this.playBtn) {
      this.playBtn.textContent = checkpoint ? `Reprendre — ${checkpoint}` : 'Commencer à skier';
    }
    const cp = document.getElementById('menu-checkpoint');
    if (cp) {
      cp.textContent = checkpoint ? 'Reprendre place au dernier point de contrôle.' : '';
    }
  }

  /** Reglages avances (touches, manette, sensibles, inversion Y). */
  setSettings(s: Settings): void {
    this.settings = s;
    if (this.padToggle) this.padToggle.checked = s.data.pad.enabled;
    if (this.padDeadEl) {
      this.padDeadEl.value = String(s.data.pad.deadzone);
      if (this.padDeadVal) this.padDeadVal.textContent = s.data.pad.deadzone.toFixed(2);
    }
    if (this.padInvert) this.padInvert.checked = s.data.invertY;
    if (this.mouseInvert) this.mouseInvert.checked = s.data.invertY;
    this.renderKeys();
    this.renderPadActions();
    this.renderLayout();
  }

  setGuide(id: string | null): void {
    this.guideId = id;
    if (this.guideEl) {
      if (id) {
        const name = this.destName(id);
        this.guideEl.innerHTML = '';
        const span = document.createElement('span');
        span.textContent = `Guidage actif vers : ${name || id}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini';
        btn.id = 'btn-stop-guide';
        btn.textContent = 'Arrêter';
        btn.addEventListener('click', () => this.onStopGuide());
        this.guideEl.appendChild(span);
        this.guideEl.appendChild(btn);
        this.guideEl.classList.remove('hidden');
      } else {
        this.guideEl.classList.add('hidden');
      }
    }
  }

  private destName(id: string): string {
    for (const group of [this.activities.map((a) => ({ id: `act-${a.def.id}`, name: a.def.name })), this.trails.map((t) => ({ id: `piste-${t.id}`, name: t.name }))]) {
      const hit = group.find((x) => x.id === id);
      if (hit) return hit.name;
    }
    return '';
  }

  setPadStatus(text: string): void {
    this.padConnected = text.startsWith('Manette');
    this.padName = text;
    if (this.padStatus) {
      this.padStatus.textContent = text;
      this.padStatus.classList.toggle('on', this.padConnected);
    }
  }

  setSave(profiles: ProfileInfo[], activeId: string): void {
    if (!this.profilesEl) return;
    this.profilesEl.innerHTML = '';
    for (const p of profiles) {
      const row = document.createElement('div');
      row.className = 'prof-row' + (p.id === activeId ? ' active' : '');
      row.dataset.prof = p.id;
      const info = document.createElement('div');
      info.className = 'prof-info';
      const name = document.createElement('b');
      name.textContent = p.name + (p.id === activeId ? ' (actif)' : '');
      const sub = document.createElement('span');
      sub.textContent = p.id === activeId ? this.profSub(p) : p.updated ? `${p.id === 'p1' ? 'Principal' : p.name} · ${new Date(p.updated).toLocaleDateString('fr-FR')}` : 'Vide';
      info.appendChild(name);
      info.appendChild(sub);
      row.appendChild(info);
      if (p.id !== activeId) {
        const load = document.createElement('button');
        load.type = 'button';
        load.className = 'mini';
        load.dataset.profLoad = p.id;
        load.textContent = 'Charger';
        if (!p.exists) load.title = 'Aucune sauvegarde dans ce profil : charger créera un profil vierge.';
        row.appendChild(load);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'mini danger';
        del.dataset.profDel = p.id;
        del.textContent = 'Supprimer';
        if (p.id === 'p1') del.title = 'Le profil Principal revient à son état d’origine (vide) après suppression.';
        row.appendChild(del);
      }
      this.profilesEl.appendChild(row);
    }
    // Creation d'un nouveau profil.
    const createRow = document.createElement('div');
    createRow.className = 'prof-create';
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'profile-new-name';
    input.maxLength = 24;
    input.placeholder = 'Nom du nouveau profil';
    input.autocomplete = 'off';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini';
    btn.id = 'btn-profile-create';
    btn.textContent = 'Créer';
    const create = (): void => {
      const n = input.value.trim();
      if (!n) return;
      this.onProfileCreate(n);
    };
    btn.addEventListener('click', create);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') create();
    });
    createRow.appendChild(input);
    createRow.appendChild(btn);
    this.profilesEl.appendChild(createRow);
    const hint = document.createElement('div');
    hint.className = 'prof-hint';
    hint.textContent = 'Le chargement d’un profil recharge la page. Les profils « p2 » à « p4 » sont les emplacements libres ; « p1 » est le profil Principal (sauvegarde historique).';
    this.profilesEl.appendChild(hint);
  }

  private profSub(p: ProfileInfo): string {
    const parts: string[] = [];
    if (p.level > 0) parts.push(`Niveau ${p.level}`);
    if (p.credits > 0) parts.push(`${p.credits} crédits`);
    if (p.records > 0) parts.push(`${p.records} record${p.records > 1 ? 's' : ''}`);
    return parts.length ? parts.join(' · ') : 'C'est parti !';
  }

  setEquipment(equip: Equipment): void {
    this.equipment = equip;
    this.renderEquipment();
  }

  setTrails(trails: TrailDef[]): void {
    this.trails = trails;
    this.renderTrails();
  }

  setLooks(progress: { unlockedLookIds?: () => LookId[] }): void {
    void progress;
    this.renderEquipment();
  }

  // ----------------------------------------------------------------- rerender

  private renderActivities(currentId: string | null, runStatus: string | null): void {
    if (!this.activitiesEl) return;
    this.activitiesEl.innerHTML = '';
    this.activitiesEl.appendChild(this.sectionTitle('Activités'));
    for (const a of this.activities) {
      const card = document.createElement('div');
      card.className = 'act' + (a.def.id === currentId && runStatus === 'running' ? ' running' : '');
      const top = document.createElement('div');
      top.className = 'act-top';
      const name = document.createElement('b');
      name.textContent = a.def.name;
      const badge = document.createElement('span');
      badge.className = 'act-badge ' + a.status;
      badge.textContent = a.status === 'done' ? 'Réussi' : a.status === 'available' ? 'Disponible' : a.status === 'locked' ? 'Verrouillé' : 'À faire';
      top.appendChild(name);
      top.appendChild(badge);
      card.appendChild(top);
      const desc = document.createElement('div');
      desc.className = 'act-desc';
      desc.textContent = `${a.def.desc} · ${a.def.time !== null ? `chrono ${a.def.time} s` : 'libre'} · +${a.credits} crédits · ${a.best}`;
      card.appendChild(desc);
      const row = document.createElement('div');
      row.className = 'act-row';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'mini primary';
      go.dataset.activity = a.def.id;
      go.textContent = a.def.id === currentId && runStatus === 'running' ? 'Relancer' : a.status === 'done' ? 'Refaire' : 'Lancer';
      if (a.status === 'locked') {
        go.disabled = true;
        go.textContent = 'Verrouillé';
        const lock = document.createElement('span');
        lock.className = 'act-lock';
        lock.textContent = a.lockedText;
        row.appendChild(lock);
      } else {
        go.addEventListener('click', () => this.onActivity(a.def.id));
      }
      row.appendChild(go);
      const guide = document.createElement('button');
      guide.type = 'button';
      guide.className = 'mini';
      guide.dataset.actGuide = a.def.id;
      guide.textContent = 'Guider';
      guide.title = `Activer le GPS vers ${a.def.name}`;
      guide.addEventListener('click', () => this.onGuide(`act-${a.def.id}`));
      row.appendChild(guide);
      card.appendChild(row);
      this.activitiesEl.appendChild(card);
    }
  }

  private renderTrails(): void {
    if (!this.trailsEl) return;
    this.trailsEl.innerHTML = '';
    this.trailsEl.appendChild(this.sectionTitle('Pistes'));
    let lastMassif = '';
    for (const t of this.trails) {
      if (t.massif !== lastMassif) {
        lastMassif = t.massif;
        const h = document.createElement('div');
        h.className = 'trail-massif';
        h.textContent = lastMassif;
        this.trailsEl.appendChild(h);
      }
      const d = document.createElement('div');
      d.className = 'trail';
      const dot = document.createElement('i');
      dot.style.background = DIFFICULTY_META[t.difficulty].color;
      const num = document.createElement('span');
      num.className = 't-num';
      num.textContent = `${t.number}`;
      const name = document.createElement('b');
      name.textContent = t.name;
      const meta = document.createElement('span');
      meta.className = 't-meta';
      meta.textContent = `${Math.round(t.drop)} m`;
      d.appendChild(dot);
      d.appendChild(num);
      d.appendChild(name);
      d.appendChild(meta);
      const tp = document.createElement('button');
      tp.type = 'button';
      tp.className = 'mini';
      tp.dataset.trailTp = t.id;
      tp.textContent = 'Se téléporter';
      tp.addEventListener('click', () => {
        const p0 = t.points[0];
        const p1 = t.points[Math.min(1, t.points.length - 1)];
        void p0;
        void p1;
        this.onTeleport(`trail-${t.id}`);
      });
      d.appendChild(tp);
      const gd = document.createElement('button');
      gd.type = 'button';
      gd.className = 'mini';
      gd.dataset.trailGuide = t.id;
      gd.textContent = 'Guider';
      gd.addEventListener('click', () => this.onGuide(`piste-${t.id}`));
      d.appendChild(gd);
      this.trailsEl.appendChild(d);
    }
  }

  private renderEquipment(): void {
    if (!this.equipEl || !this.equipment) return;
    void this.equipment;
    this.equipEl.innerHTML = '';
    this.equipEl.appendChild(this.sectionTitle('Tenues'));
    const cur = this.equipment.currentLook();
    for (const look of LOOK_SETS) {
      const unlocked = this.equipment.isLookUnlocked(look.id);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'look' + (cur === look.id ? ' active' : '') + (unlocked ? '' : ' locked');
      row.dataset.look = look.id;
      row.disabled = !unlocked;
      row.title = unlocked ? look.name : `${look.name} — débloqué au niveau ${look.level}`;
      const sw = document.createElement('span');
      sw.className = 'look-swatch';
      sw.style.background = look.jacket;
      const nm = document.createElement('b');
      nm.textContent = look.name;
      const lv = document.createElement('em');
      lv.textContent = unlocked ? (cur === look.id ? 'Portée' : 'Débloquée') : `Niveau ${look.level}`;
      row.appendChild(sw);
      row.appendChild(nm);
      row.appendChild(lv);
      row.addEventListener('click', () => {
        this.onLook(look.id);
      });
      this.equipEl.appendChild(row);
    }
  }

  private renderKeys(): void {
    if (!this.actionsEl || !this.settings) return;
    const d = this.settings.data;
    this.actionsEl.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'keys-head';
    const title = document.createElement('b');
    title.textContent = 'Commandes clavier';
    const rst = document.createElement('button');
    rst.type = 'button';
    rst.className = 'mini';
    rst.dataset.actReset = '1';
    rst.textContent = 'Tout réinitialiser';
    head.appendChild(title);
    head.appendChild(rst);
    this.actionsEl.appendChild(head);
    const hint = document.createElement('div');
    hint.className = 'keys-hint';
    hint.textContent = 'Cliquez sur une touche puis pressez la nouvelle touche (Échap annule). Deux touches par action au maximum ; les conflits sont signalés en rouge.';
    this.actionsEl.appendChild(hint);
    let lastGroup = '';
    for (const a of KEY_ACTIONS) {
      if (a.group !== lastGroup) {
        lastGroup = a.group;
        const g = document.createElement('div');
        g.className = 'keys-group';
        g.textContent = a.group;
        this.actionsEl.appendChild(g);
      }
      const row = document.createElement('div');
      row.className = 'key-row';
      const label = document.createElement('span');
      label.className = 'key-label';
      label.textContent = a.label;
      row.appendChild(label);
      const codes = d.keys[a.id] ?? [];
      for (let slot = 0; slot < 2; slot++) {
        const code = codes[slot] ?? null;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'keybtn';
        b.dataset.key = `${a.id}:${slot}`;
        const isCap = this.capture && this.capture.kind === 'key' && this.capture.action === a.id && this.capture.slot === slot;
        if (isCap) {
          b.classList.add('capturing');
          b.textContent = 'Appuyez…';
        } else if (code) {
          b.textContent = this.settings.keyLabel(code);
          if (this.settings.hasKeyConflict(a.id, code)) b.classList.add('conflict');
        } else {
          b.classList.add('empty');
          b.textContent = '—';
        }
        row.appendChild(b);
        if (code) {
          const clr = document.createElement('button');
          clr.type = 'button';
          clr.className = 'keyx';
          clr.dataset.actClear = `${a.id}:${slot}`;
          clr.title = 'Retirer cette touche';
          clr.textContent = '×';
          row.appendChild(clr);
        } else {
          const sp = document.createElement('span');
          sp.className = 'keyx-sp';
          row.appendChild(sp);
        }
      }
      this.actionsEl.appendChild(row);
    }
    // Conflits eventuels, listes en clair.
    const conflicts = this.settings.conflicts();
    if (conflicts.length > 0) {
      const box = document.createElement('div');
      box.className = 'keys-conflicts';
      box.textContent = 'Conflits : ' + conflicts.map((c) => `${this.settings!.keyLabel(c.code)} (${c.actions.map((x) => this.actionLabel(x)).join(', ')})`).join(' · ');
      this.actionsEl.appendChild(box);
    }
  }

  private actionLabel(id: string): string {
    return KEY_ACTIONS.find((a) => a.id === id)?.label ?? id;
  }

  private renderLayout(): void {
    if (!this.layoutEl || !this.settings) return;
    for (const b of Array.from(this.layoutEl.querySelectorAll<HTMLButtonElement>('button[data-layout]'))) {
      b.classList.toggle('active', b.dataset.layout === this.settings.data.layout);
    }
  }

  private renderPadActions(): void {
    if (!this.padActionsEl || !this.settings) return;
    const pad = this.settings.data.pad;
    this.padActionsEl.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'keys-head';
    const title = document.createElement('b');
    title.textContent = 'Boutons de la manette';
    const rst = document.createElement('button');
    rst.type = 'button';
    rst.className = 'mini';
    rst.dataset.padReset = '1';
    rst.textContent = 'Réinitialiser';
    head.appendChild(title);
    head.appendChild(rst);
    this.padActionsEl.appendChild(head);
    const hint = document.createElement('div');
    hint.className = 'keys-hint';
    hint.textContent = 'Cliquez un bouton puis pressez le bouton de la manette à lui associer. Sticks (déplacement et caméra) et gâchettes analogiques (avancer / freiner) sont fixes ; les boutons, la croix et les gâchettes LT/RT sont remappables.';
    this.padActionsEl.appendChild(hint);
    for (const a of PAD_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'key-row';
      const label = document.createElement('span');
      label.className = 'key-label';
      label.textContent = a;
      row.appendChild(label);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'keybtn';
      b.dataset.pad = a;
      if (this.capture && this.capture.kind === 'pad' && this.capture.action === a) {
        b.classList.add('capturing');
        b.textContent = 'Appuyez…';
      } else {
        b.textContent = padLabel(pad.buttons[a] ?? PAD_DEFAULTS[a] ?? null);
        if (pad.buttons[a] === undefined) b.classList.add('empty');
      }
      row.appendChild(b);
      if (pad.buttons[a] !== undefined) {
        const clr = document.createElement('button');
        clr.type = 'button';
        clr.className = 'keyx';
        clr.dataset.padClear = a;
        clr.title = 'Revenir au bouton par défaut';
        clr.textContent = '×';
        row.appendChild(clr);
      } else {
        const sp = document.createElement('span');
        sp.className = 'keyx-sp';
        row.appendChild(sp);
      }
      this.padActionsEl.appendChild(row);
    }
  }

  private sectionTitle(text: string): HTMLElement {
    const h = document.createElement('div');
    h.className = 'menu-section';
    h.textContent = text;
    return h;
  }

  /** Synthese de progression (onglet Progression). */
  setProgress(
    progress: {
      level(): number;
      totalXp(): number;
      xpInLevel(): number;
      xpForNext(): number;
      credits(): number;
      stats(): Record<string, number>;
      areas(): Record<string, number>;
      recordsMap(): Array<{ activityId: string; bestTime: number; bestScore: number; done: boolean }>;
      unlockedZoneIds(): string[];
    },
    totals: Totals,
    activities: Array<{ def: ActivityDef }>,
    _trails: TrailDef[],
  ): void {
    if (!this.summaryEl || !this.progressEl) return;
    const lv = progress.level();
    const xpIn = progress.xpInLevel();
    const xpNext = progress.xpForNext();
    this.summaryEl.innerHTML = '';
    const line1 = document.createElement('div');
    line1.className = 'sum-line';
    line1.innerHTML = `<b>Niveau ${lv}</b> · ${progress.totalXp()} XP · ${progress.credits()} crédits`;
    const bar = document.createElement('div');
    bar.className = 'sum-bar';
    const fill = document.createElement('div');
    fill.style.width = `${xpNext > 0 ? Math.min(100, Math.round((xpIn / xpNext) * 100)) : 100}%`;
    bar.appendChild(fill);
    const line2 = document.createElement('div');
    line2.className = 'sum-sub';
    line2.textContent = xpNext > 0 ? `${xpIn} / ${xpNext} XP vers le niveau ${lv + 1}` : 'Niveau maximum atteint';
    this.summaryEl.appendChild(line1);
    this.summaryEl.appendChild(bar);
    this.summaryEl.appendChild(line2);

    this.progressEl.innerHTML = '';
    // Objectifs / zones.
    const areas = progress.areas();
    const zones = Object.keys(areas);
    if (zones.length > 0) {
      this.progressEl.appendChild(this.sectionTitle('Zones débloquées'));
      const zrow = document.createElement('div');
      zrow.className = 'prog-zones';
      for (const z of zones) {
        if (!progress.unlockedZoneIds().includes(z)) continue;
        const chip = document.createElement('span');
        chip.className = 'zone-chip';
        chip.textContent = `${ZONE_NAME[z as keyof typeof ZONE_NAME] ?? z}`;
        zrow.appendChild(chip);
      }
      this.progressEl.appendChild(zrow);
    }
    // Statistiques.
    const st = progress.stats();
    const statDefs: Array<[string, string, string?]> = [
      ['runs', 'Descentes'],
      ['trails', 'Pistes différentes', 'trails'],
      ['records', 'Records'],
      ['creditsEarned', 'Crédits gagnés'],
      ['liftRides', 'Remontées'],
      ['falls', 'Chutes'],
      ['longestRun', 'Plus longue descente (m)'],
      ['topSpeed', 'Vitesse max (km/h)'],
      ['distance', 'Distance totale (km)', 'km'],
    ];
    this.progressEl.appendChild(this.sectionTitle('Statistiques'));
    const grid = document.createElement('div');
    grid.className = 'prog-grid';
    for (const [k, label, mod] of statDefs) {
      const v = st[k];
      if (v === undefined) continue;
      const cell = document.createElement('div');
      cell.className = 'prog-cell';
      const b = document.createElement('b');
      b.textContent = mod === 'km' ? `${(v / 1000).toFixed(1)} km` : mod === 'trails' ? `${v} / ${totals.trails}` : String(v);
      const s = document.createElement('span');
      s.textContent = label;
      cell.appendChild(b);
      cell.appendChild(s);
      grid.appendChild(cell);
    }
    this.progressEl.appendChild(grid);
    // Records par activite.
    const recs = progress.recordsMap();
    this.progressEl.appendChild(this.sectionTitle('Records des activités'));
    const list = document.createElement('div');
    list.className = 'prog-records';
    for (const r of recs) {
      const def = activities.find((a) => a.def.id === r.activityId)?.def;
      const row = document.createElement('div');
      row.className = 'prog-record';
      const n = document.createElement('b');
      n.textContent = def?.name ?? r.activityId;
      const s = document.createElement('span');
      s.textContent = r.done ? `réussi${r.bestTime > 0 ? ` · ${r.bestTime.toFixed(1)} s` : ''}${r.bestScore > 0 ? ` · ${r.bestScore} pts` : ''}` : 'pas encore réussi';
      row.appendChild(n);
      row.appendChild(s);
      list.appendChild(row);
    }
    this.progressEl.appendChild(list);
  }
}
