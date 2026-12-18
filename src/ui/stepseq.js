// ドラム用のステップシーケンサー（16分音符のマス目をクリックで打ち込む）
import { h, icon } from './dom.js';
import { newNote } from '../core/model.js';
import { DRUM_VOICES, DRUM_MAP } from '../audio/drums.js';
import { barLength } from '../core/util.js';

const STEP = 0.25;
const VELS = [0.8, 1, 0.5];

export class StepSeq {
  constructor(app) {
    this.app = app;
    this.el = h('div', { class: 'seq' });
    this.sig = null;
    this.cells = [];
    this.now = -1;
  }

  get ref() {
    return this.app.store.editing;
  }

  render() {
    const ref = this.ref;
    if (!ref) return;
    const { clip, track } = ref;
    const steps = Math.min(256, Math.max(1, Math.round(clip.length / STEP)));
    const ts = this.app.store.project.timeSig;
    const sig = `${clip.id}|${steps}|${track.color}|${ts.join('/')}`;
    if (sig !== this.sig) {
      this.sig = sig;
      this.build(steps, track.color);
    }
    this.update();
  }

  build(steps, color) {
    const { app } = this;
    this.el.textContent = '';
    this.el.style.setProperty('--c', color);
    this.cells = [];
    const ts = app.store.project.timeSig;
    const perGroup = Math.max(1, Math.round((4 / ts[1]) / STEP));
    const grid = h('div', { class: 'seq-grid' });
    // 拍番号
    const head = h('div', { class: 'seq-steps', 'aria-hidden': 'true' });
    const bar = barLength(ts);
    for (let g = 0; g < steps; g += perGroup) {
      const grp = h('div', { class: 'grp' });
      for (let i = g; i < Math.min(steps, g + perGroup); i++) {
        const b = i * STEP;
        const label = i % perGroup === 0 ? (Math.abs(b / bar - Math.round(b / bar)) < 1e-6 ? String(Math.round(b / bar) + 1) : '·') : '';
        grp.append(h('span', { text: label }));
      }
      head.append(grp);
    }
    grid.append(h('div'), head);
    DRUM_VOICES.forEach((v, vi) => {
      const play = h('button', { title: v.name + ' を試聴', 'aria-label': v.name + ' を試聴' }, icon('play'));
      play.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const ref = this.ref;
        if (ref) app.preview(ref.track.id, v.midi, 0.9);
      });
      const row = h('div', { class: 'seq-row', dataset: { v: vi }, role: 'group', 'aria-label': v.name });
      const rowCells = [];
      for (let g = 0; g < steps; g += perGroup) {
        const grp = h('div', { class: 'grp' });
        for (let i = g; i < Math.min(steps, g + perGroup); i++) {
          const c = h('button', { class: 'cell', tabindex: vi === 0 && i === 0 ? 0 : -1, dataset: { s: i, v: vi }, 'aria-label': `${v.name} ${i + 1}`, 'aria-pressed': 'false' });
          rowCells.push(c);
          grp.append(c);
        }
        row.append(grp);
      }
      this.cells.push(rowCells);
      grid.append(h('div', { class: 'seq-name' }, play, h('span', { text: v.name })), row);
    });
    this.el.append(grid, h('p', { class: 'seq-hint', text: 'クリックで打つ・消す（ドラッグでまとめて）。Shift+クリックか右クリックで強さを変更：ふつう → 強い → 弱い。' }));

    grid.addEventListener('pointerdown', (e) => this.onDown(e));
    grid.addEventListener('contextmenu', (e) => {
      const c = e.target.closest('.cell');
      if (!c) return;
      e.preventDefault();
      this.cycleVel(+c.dataset.v, +c.dataset.s);
    });
    grid.addEventListener('keydown', (e) => {
      const c = e.target.closest('.cell');
      if (!c) return;
      const s = +c.dataset.s, v = +c.dataset.v;
      let t = null;
      if (e.key === 'ArrowRight') t = this.cells[v][s + 1];
      else if (e.key === 'ArrowLeft') t = this.cells[v][s - 1];
      else if (e.key === 'ArrowDown') t = this.cells[v + 1]?.[s];
      else if (e.key === 'ArrowUp') t = this.cells[v - 1]?.[s];
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        this.app.store.change('ステップ', () => this.setStep(v, s, !this.noteAt(v, s)), 'notes');
        return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
      t?.focus();
    });
    this.now = -1;
  }

  /** そのマスにあるノート */
  noteAt(vi, step) {
    const ref = this.ref;
    if (!ref) return null;
    const { clip } = ref;
    const key = DRUM_VOICES[vi].key;
    const s0 = clip.offset + step * STEP;
    return clip.notes.find((n) => DRUM_MAP.get(n.pitch) === key && n.start >= s0 - 1e-6 && n.start < s0 + STEP - 1e-6) || null;
  }

  setStep(vi, step, on, vel = 0.8) {
    const ref = this.ref;
    if (!ref) return;
    const { clip } = ref;
    const key = DRUM_VOICES[vi].key;
    const s0 = clip.offset + step * STEP;
    const inCell = (n) => DRUM_MAP.get(n.pitch) === key && n.start >= s0 - 1e-6 && n.start < s0 + STEP - 1e-6;
    if (on) {
      if (!clip.notes.some(inCell)) clip.notes.push(newNote(DRUM_VOICES[vi].midi, s0, STEP, vel));
    } else clip.notes = clip.notes.filter((n) => !inCell(n));
  }

  cycleVel(vi, step) {
    const n = this.noteAt(vi, step);
    const ref = this.ref;
    if (!ref) return;
    this.app.store.change('ステップの強さ', () => {
      if (!n) {
        this.setStep(vi, step, true, 1);
        return;
      }
      const i = VELS.findIndex((v) => Math.abs(v - n.vel) < 0.05);
      n.vel = VELS[(i + 1) % VELS.length];
    }, 'notes');
    const m = this.noteAt(vi, step);
    if (m) this.app.preview(ref.track.id, m.pitch, m.vel);
  }

  onDown(e) {
    const c = e.target.closest('.cell');
    this.app.focus = 'editor';
    if (!c || e.button !== 0) return;
    e.preventDefault();
    const vi = +c.dataset.v, s = +c.dataset.s;
    if (e.shiftKey) {
      this.cycleVel(vi, s);
      return;
    }
    const store = this.app.store;
    const on = !this.noteAt(vi, s);
    const ref = this.ref;
    store.begin();
    this.setStep(vi, s, on);
    store.live('notes');
    if (on) this.app.preview(ref.track.id, DRUM_VOICES[vi].midi, 0.8);
    const grid = e.currentTarget;
    const done = new Set([vi + ':' + s]);
    grid.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.cell');
      if (!t || !grid.contains(t)) return;
      const k = t.dataset.v + ':' + t.dataset.s;
      if (done.has(k)) return;
      done.add(k);
      this.setStep(+t.dataset.v, +t.dataset.s, on);
      store.live('notes');
    };
    const up = () => {
      grid.removeEventListener('pointermove', mv);
      grid.removeEventListener('pointerup', up);
      grid.removeEventListener('pointercancel', up);
      store.commit(on ? 'ステップを打つ' : 'ステップを消す');
      c.focus({ preventScroll: true });
    };
    grid.addEventListener('pointermove', mv);
    grid.addEventListener('pointerup', up);
    grid.addEventListener('pointercancel', up);
  }

  update() {
    const ref = this.ref;
    if (!ref) return;
    const { clip } = ref;
    const steps = this.cells[0]?.length || 0;
    const map = new Map();
    for (const n of clip.notes) {
      const key = DRUM_MAP.get(n.pitch);
      if (!key) continue;
      const rel = n.start - clip.offset;
      if (rel < -1e-6) continue;
      const s = Math.floor(rel / STEP + 1e-6);
      if (s >= steps) continue;
      const k = key + ':' + s;
      map.set(k, Math.max(map.get(k) || 0, n.vel));
    }
    DRUM_VOICES.forEach((v, vi) => {
      const row = this.cells[vi];
      if (!row) return;
      for (let s = 0; s < row.length; s++) {
        const vel = map.get(v.key + ':' + s);
        const c = row[s];
        const on = vel !== undefined;
        if (c.classList.contains('on') !== on) {
          c.classList.toggle('on', on);
          c.setAttribute('aria-pressed', String(on));
        }
        if (on) c.style.setProperty('--o', (0.4 + 0.6 * vel).toFixed(2));
      }
    });
  }

  /** 再生中のステップを光らせる */
  updatePlayhead(beat, playing) {
    const ref = this.ref;
    if (!ref || !this.cells.length) return;
    const { clip } = ref;
    const rel = beat - clip.start;
    const s = playing && rel >= 0 && rel < clip.length ? Math.floor(rel / STEP) : -1;
    if (s === this.now) return;
    if (this.now >= 0) for (const row of this.cells) row[this.now]?.classList.remove('now');
    this.now = s;
    if (s >= 0) {
      for (const row of this.cells) row[s]?.classList.add('now');
      if (this.app.store.ui.follow) {
        const c = this.cells[0][s];
        if (c) {
          const r = c.getBoundingClientRect();
          const er = this.el.getBoundingClientRect();
          if (r.right > er.right - 20 || r.left < er.left + 110) this.el.scrollLeft += r.left - er.left - 130;
        }
      }
    }
  }
}
