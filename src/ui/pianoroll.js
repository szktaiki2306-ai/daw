// ピアノロール：ノートの入力・移動・長さ変更・ベロシティ
import { h, fitCanvas, roundRect, rgba, shade, drag, longPress, tapCounter, modKey, MOD } from './dom.js';
import { menu } from './dialogs.js';
import { fitText, barStepFor } from './arrange.js';
import { newNote, clipLen } from '../core/model.js';
import { barLength, beatUnit, clamp, isBlackKey, noteName } from '../core/util.js';
import { DRUM_VOICES, DRUM_MAP } from '../audio/drums.js';

const NUM_FONT = '"JetBrains Mono", ui-monospace, Menlo, monospace';
const UI_FONT = '"Zen Kaku Gothic New", "Hiragino Sans", "Noto Sans JP", sans-serif';
const DRUM_NAME = new Map();
for (const v of DRUM_VOICES) {
  DRUM_NAME.set(v.midi, v.name);
}

export class PianoRoll {
  constructor(app) {
    this.app = app;
    this.clipId = null;
    this.ppb = 48;
    this.rh = matchMedia('(pointer: coarse)').matches ? 18 : 14;
    this.drawMode = true;
    this.lastDur = null;
    this.lastVel = 0.8;
    this.marquee = null;
    this.tap = tapCounter();
    this.pressed = null;

    this.rcv = h('canvas');
    this.kcv = h('canvas');
    this.gcv = h('canvas');
    this.vcv = h('canvas');
    this.spacer = h('div', { style: { width: '1px', height: '1px' } });
    this.scroll = h('div', { class: 'scroll' }, this.spacer);
    this.ph = h('div', { class: 'playhead' });
    this.ruler = h('div', { class: 'pr-ruler' }, this.rcv);
    this.keys = h('div', { class: 'pr-keys' }, this.kcv);
    this.grid = h('div', { class: 'pr-grid' }, this.gcv, this.scroll, this.ph);
    this.vel = h('div', { class: 'pr-vel', title: 'ノートの強さ（ドラッグで変更）' }, this.vcv);
    this.el = h('div', { class: 'pr' },
      h('div', { class: 'pr-corner' }),
      this.ruler, this.keys, this.grid,
      h('div', { class: 'pr-vlabel', text: '強さ' }),
      this.vel);

    new ResizeObserver(() => this.render()).observe(this.grid);
    this.scroll.addEventListener('scroll', () => {
      if (this.scroll.clientHeight) this.saved = { l: this.scroll.scrollLeft, t: this.scroll.scrollTop };
      this.draw();
    });
    this.scroll.addEventListener('pointerdown', (e) => this.onDown(e));
    this.scroll.addEventListener('pointermove', (e) => this.onHover(e));
    this.scroll.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const hit = this.hitNote(this.pt(e));
      this.contextMenu({ x: e.clientX, y: e.clientY }, hit);
    });
    this.scroll.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = this.scroll.getBoundingClientRect();
        this.zoom(this.ppb * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left);
      }
    }, { passive: false });
    this.keys.addEventListener('pointerdown', (e) => this.keysDown(e));
    this.keys.addEventListener('wheel', (e) => {
      this.scroll.scrollTop += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    this.ruler.addEventListener('pointerdown', (e) => this.rulerDown(e));
    this.vel.addEventListener('pointerdown', (e) => this.velDown(e));
  }

  get ref() {
    if (!this.clipId) return null;
    const p = this.app.store.project;
    for (const t of p.tracks) {
      const c = t.clips.find((x) => x.id === this.clipId);
      if (c) return { track: t, clip: c };
    }
    return null;
  }

  setClip(id) {
    if (id !== this.clipId) {
      this.clipId = id;
      this.lastDur = null;
      this.needFit = true;
    }
    this.render();
  }

  get isDrum() {
    return this.ref?.track.type === 'drum';
  }

  /** 表示範囲をクリップに合わせる */
  fit() {
    const ref = this.ref;
    const W = this.scroll.clientWidth;
    if (!ref || !W) return false;
    const { clip } = ref;
    this.ppb = clamp((W - 16) / Math.max(clip.length, 1), 14, 160);
    this.layout();
    let lo = 127, hi = 0;
    for (const n of clip.notes) {
      lo = Math.min(lo, n.pitch);
      hi = Math.max(hi, n.pitch);
    }
    if (lo > hi) {
      lo = this.isDrum ? 36 : 60;
      hi = this.isDrum ? 51 : 72;
    }
    const mid = (lo + hi) / 2;
    this.scroll.scrollLeft = 0;
    this.scroll.scrollTop = Math.max(0, (127 - mid) * this.rh - this.scroll.clientHeight / 2);
    return true;
  }

  zoom(ppb, anchor) {
    ppb = clamp(ppb, 8, 320);
    const b = (this.scroll.scrollLeft + anchor) / this.ppb;
    this.ppb = ppb;
    this.layout();
    this.scroll.scrollLeft = Math.max(0, b * ppb - anchor);
    this.draw();
  }

  contentBeats() {
    const ref = this.ref;
    if (!ref) return 16;
    const bar = barLength(this.app.store.project.timeSig);
    return ref.clip.length + Math.max(bar, ref.clip.length * 0.5);
  }

  layout() {
    const W = this.scroll.clientWidth;
    this.spacer.style.width = Math.max(W, Math.ceil(this.contentBeats() * this.ppb)) + 'px';
    this.spacer.style.height = 128 * this.rh + 'px';
  }

  render() {
    if (!this.el.isConnected || !this.scroll.clientWidth) return;
    this.el.style.gridTemplateColumns = (this.isDrum ? 92 : 58) + 'px minmax(0,1fr)';
    if (this.needFit && this.fit()) {
      this.needFit = false;
      this.restoreScroll = false;
    }
    this.layout();
    if (this.restoreScroll) {
      this.restoreScroll = false;
      if (this.saved) {
        this.scroll.scrollLeft = this.saved.l;
        this.scroll.scrollTop = this.saved.t;
      }
    }
    this.draw();
  }

  // ------------------------------------------------------------ 座標
  pt(e) {
    const r = this.scroll.getBoundingClientRect();
    const vx = e.clientX - r.left, vy = e.clientY - r.top;
    return { x: vx + this.scroll.scrollLeft, y: vy + this.scroll.scrollTop, vx, vy };
  }
  beatAt(x) {
    return x / this.ppb + (this.ref?.clip.offset || 0);
  }
  pitchAt(y) {
    return 127 - Math.floor(y / this.rh);
  }
  noteRect(n, clip) {
    return { x: (n.start - clip.offset) * this.ppb, y: (127 - n.pitch) * this.rh, w: Math.max(3, n.dur * this.ppb), h: this.rh };
  }
  hitNote(pt) {
    const ref = this.ref;
    if (!ref) return null;
    const { clip } = ref;
    const pitch = this.pitchAt(pt.y);
    for (let i = clip.notes.length - 1; i >= 0; i--) {
      const n = clip.notes[i];
      if (n.pitch !== pitch) continue;
      const r = this.noteRect(n, clip);
      if (pt.x >= r.x && pt.x <= r.x + r.w) {
        const edge = Math.min(8, r.w * 0.3);
        return { note: n, zone: r.x + r.w - pt.x < edge ? 'r' : 'body' };
      }
    }
    return null;
  }
  unit() {
    return this.app.snapUnit('editor');
  }

  // ------------------------------------------------------------ 描画
  draw() {
    this.drawGrid();
    this.drawKeys();
    this.drawRuler();
    this.drawVel();
    this.app.updatePlayheads();
  }

  drawGrid() {
    const W = this.grid.clientWidth, H = this.grid.clientHeight;
    if (!W || !H) return;
    const g = fitCanvas(this.gcv, W, H);
    const ref = this.ref;
    const sl = this.scroll.scrollLeft, st = this.scroll.scrollTop;
    const rh = this.rh, ppb = this.ppb;
    const drumRows = this.isDrum;
    const top = Math.min(127, this.pitchAt(st));
    const bot = Math.max(0, this.pitchAt(st + H));
    for (let p = top; p >= bot; p--) {
      const y = (127 - p) * rh - st;
      if (drumRows) g.fillStyle = DRUM_MAP.has(p) ? (DRUM_NAME.has(p) ? '#222127' : '#1c1b20') : '#151418';
      else g.fillStyle = isBlackKey(p) ? '#18171b' : '#1f1e23';
      g.fillRect(0, y, W, rh);
      g.fillStyle = p % 12 === 0 ? '#34323b' : '#1a191d';
      g.fillRect(0, y + rh - 1, W, 1);
    }
    if (!ref) return;
    const { clip, track } = ref;
    const p = this.app.store.project;
    const ts = p.timeSig;
    const bar = barLength(ts);
    const unit = beatUnit(ts);
    const off = clip.offset;
    const b0 = sl / ppb + off, b1 = (sl + W) / ppb + off;
    const xOf = (b) => Math.round((b - off) * ppb - sl);
    const snap = this.unit();
    if (snap && snap * ppb >= 7 && snap < unit) {
      g.fillStyle = 'rgba(255,255,255,0.025)';
      for (let b = Math.ceil(b0 / snap) * snap; b <= b1; b += snap) g.fillRect(xOf(b), 0, 1, H);
    }
    if (unit * ppb >= 8) {
      g.fillStyle = '#2a2930';
      for (let b = Math.ceil(b0 / unit) * unit; b <= b1; b += unit) g.fillRect(xOf(b), 0, 1, H);
    }
    // 小節線はクリップ先頭の位置（全体の小節）に合わせる
    const gStart = clip.start - off;
    g.fillStyle = '#3b3842';
    for (let gb = Math.ceil((gStart + b0) / bar) * bar; gb <= gStart + b1; gb += bar) g.fillRect(xOf(gb - gStart), 0, 1, H);

    // クリップの外側を暗く
    const xEnd = (clip.length) * ppb - sl;
    if (xEnd < W) {
      g.fillStyle = 'rgba(8,7,10,0.5)';
      g.fillRect(Math.max(0, xEnd), 0, W - Math.max(0, xEnd), H);
      g.fillStyle = track.color;
      g.fillRect(Math.round(xEnd) - 1, 0, 2, H);
    }
    if (-sl > 0) {
      g.fillStyle = 'rgba(8,7,10,0.5)';
      g.fillRect(0, 0, -sl, H);
    }

    // ノート
    const sel = this.app.store.ui.selNotes;
    const col = track.color;
    g.font = `12.5px ${UI_FONT}`;
    g.textBaseline = 'middle';
    for (const n of clip.notes) {
      const r = this.noteRect(n, clip);
      const x = r.x - sl, y = r.y - st;
      if (x > W || x + r.w < 0 || y > H || y + rh < 0) continue;
      const inside = n.start - off >= 0 && n.start - off < clip.length;
      const s = sel.has(n.id);
      roundRect(g, x + 0.5, y + 1.5, Math.max(2, r.w - 1), rh - 3, 3);
      g.fillStyle = s ? '#f4efe6' : rgba(shade(col, 0.15 - 0.35 * (1 - n.vel)), inside ? 0.95 : 0.35);
      g.fill();
      g.strokeStyle = s ? '#ffffff' : rgba(shade(col, -0.45), 0.9);
      g.lineWidth = 1;
      g.stroke();
      if (r.w > 34 && rh >= 14 && !drumRows) {
        g.fillStyle = s ? '#141317' : 'rgba(20,19,23,0.85)';
        const label = fitText(g, noteName(n.pitch), r.w - 8);
        g.fillText(label, x + 4, y + rh / 2 + 0.5);
      }
    }
    if (this.marquee) {
      const m = this.marquee;
      g.fillStyle = 'rgba(244,239,230,0.08)';
      g.strokeStyle = 'rgba(244,239,230,0.6)';
      g.fillRect(m.x0 - sl, m.y0 - st, m.x1 - m.x0, m.y1 - m.y0);
      g.strokeRect(m.x0 - sl + 0.5, m.y0 - st + 0.5, m.x1 - m.x0, m.y1 - m.y0);
    }
  }

  drawKeys() {
    const W = this.keys.clientWidth, H = this.keys.clientHeight;
    if (!W || !H) return;
    const g = fitCanvas(this.kcv, W, H);
    const st = this.scroll.scrollTop;
    const rh = this.rh;
    const top = Math.min(127, this.pitchAt(st));
    const bot = Math.max(0, this.pitchAt(st + H));
    g.fillStyle = '#1b1a1f';
    g.fillRect(0, 0, W, H);
    g.textBaseline = 'middle';
    if (this.isDrum) {
      g.font = `13px ${UI_FONT}`;
      for (let p = top; p >= bot; p--) {
        const y = (127 - p) * rh - st;
        const name = DRUM_NAME.get(p);
        g.fillStyle = this.pressed === p ? '#e8452c' : name ? '#2c2b32' : DRUM_MAP.has(p) ? '#232228' : '#18171b';
        g.fillRect(0, y, W, rh - 1);
        if (name && rh >= 13) {
          g.fillStyle = '#ece6da';
          g.fillText(fitText(g, name, W - 10), 6, y + rh / 2);
        }
      }
      return;
    }
    g.font = `12.5px ${NUM_FONT}`;
    for (let p = top; p >= bot; p--) {
      const y = (127 - p) * rh - st;
      const black = isBlackKey(p);
      g.fillStyle = this.pressed === p ? '#e8452c' : '#e4ded2';
      g.fillRect(0, y, W, rh);
      if (black) {
        g.fillStyle = this.pressed === p ? '#e8452c' : '#26252b';
        g.fillRect(0, y, W * 0.6, rh);
      }
      const n = ((p % 12) + 12) % 12;
      if (n === 0 || n === 5) {
        g.fillStyle = '#a8a196';
        g.fillRect(0, y + rh - 1, W, 1);
      }
      if (n === 0 && rh >= 12) {
        g.fillStyle = '#3a3640';
        g.fillText(noteName(p), W - 30, y + rh / 2 + 0.5);
      }
    }
  }

  drawRuler() {
    const W = this.ruler.clientWidth, H = this.ruler.clientHeight;
    if (!W || !H) return;
    const g = fitCanvas(this.rcv, W, H);
    g.fillStyle = '#1b1a1f';
    g.fillRect(0, 0, W, H);
    const ref = this.ref;
    if (!ref) return;
    const { clip } = ref;
    const p = this.app.store.project;
    const bar = barLength(p.timeSig);
    const sl = this.scroll.scrollLeft;
    const ppb = this.ppb;
    const gStart = clip.start - clip.offset;
    const b0 = sl / ppb + clip.offset, b1 = (sl + W) / ppb + clip.offset;
    const step = barStepFor(bar * ppb, 34);
    g.font = `500 12.5px ${NUM_FONT}`;
    g.textBaseline = 'middle';
    const first = Math.ceil((gStart + b0) / bar / step) * step;
    for (let k = first; k * bar <= gStart + b1; k += step) {
      const x = Math.round((k * bar - gStart - clip.offset) * ppb - sl);
      g.fillStyle = '#4a4752';
      g.fillRect(x, 6, 1, H - 6);
      g.fillStyle = '#bdb5a8';
      g.fillText(String(k + 1), x + 4, H / 2 + 1);
    }
    const xe = clip.length * ppb - sl;
    g.fillStyle = ref.track.color;
    g.beginPath();
    g.moveTo(xe, 2);
    g.lineTo(xe, H - 2);
    g.lineTo(xe - 7, 2);
    g.closePath();
    g.fill();
  }

  drawVel() {
    const W = this.vel.clientWidth, H = this.vel.clientHeight;
    if (!W || !H) return;
    const g = fitCanvas(this.vcv, W, H);
    g.fillStyle = '#18171c';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#25242a';
    g.fillRect(0, Math.round(H / 2), W, 1);
    const ref = this.ref;
    if (!ref) return;
    const { clip, track } = ref;
    const sl = this.scroll.scrollLeft;
    const sel = this.app.store.ui.selNotes;
    for (const n of clip.notes) {
      const x = (n.start - clip.offset) * this.ppb - sl;
      if (x < -6 || x > W + 6) continue;
      const hh = Math.max(2, n.vel * (H - 8));
      const s = sel.has(n.id);
      g.fillStyle = s ? '#f4efe6' : track.color;
      g.fillRect(Math.round(x), H - hh, 3, hh);
      g.fillRect(Math.round(x) - 2, H - hh, 7, 2);
    }
  }

  /** 再生位置（毎フレーム） */
  updatePlayhead(beat, playing) {
    const ref = this.ref;
    if (!ref || !this.el.isConnected) return;
    const { clip } = ref;
    const len = clipLen(clip, this.app.store.project.bpm);
    const rel = beat - clip.start;
    const x = rel * this.ppb - this.scroll.scrollLeft;
    const vis = rel >= 0 && rel <= len && x >= 0 && x <= this.scroll.clientWidth;
    this.ph.style.display = vis ? '' : 'none';
    if (vis) this.ph.style.transform = `translateX(${x}px)`;
    if (playing && vis === false && rel >= 0 && rel <= len && this.app.store.ui.follow && !this.dragging) {
      this.scroll.scrollLeft = Math.max(0, rel * this.ppb - this.scroll.clientWidth * 0.1);
    }
  }

  // ------------------------------------------------------------ 操作
  preview(pitch, vel = 0.8) {
    const ref = this.ref;
    if (!ref) return;
    this.app.preview(ref.track.id, pitch, vel);
  }

  onHover(e) {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const hit = this.hitNote(this.pt(e));
    const cur = hit ? (hit.zone === 'r' ? 'ew-resize' : 'grab') : this.drawMode ? 'crosshair' : 'default';
    if (this.scroll.style.cursor !== cur) this.scroll.style.cursor = cur;
  }

  onDown(e) {
    const { app } = this;
    app.focus = 'editor';
    if (e.button !== 0) return;
    const ref = this.ref;
    if (!ref) return;
    const pt = this.pt(e);
    if (pt.vx > this.scroll.clientWidth || pt.vy > this.scroll.clientHeight) return;
    const hit = this.hitNote(pt);
    const taps = this.tap(e);
    const ui = app.store.ui;
    this.aborted = false;
    let cancelLP = null;
    if (e.pointerType === 'touch') {
      cancelLP = longPress(e, () => {
        this.aborted = true;
        if (hit && !ui.selNotes.has(hit.note.id)) {
          ui.selNotes = new Set([hit.note.id]);
          app.select('notes');
        }
        this.contextMenu({ x: e.clientX, y: e.clientY }, hit);
      });
    }
    if (hit) {
      const id = hit.note.id;
      if (taps >= 2 && this.drawMode) {
        cancelLP?.();
        this.deleteNotes([id]);
        return;
      }
      if (e.shiftKey) {
        if (ui.selNotes.has(id)) ui.selNotes.delete(id);
        else ui.selNotes.add(id);
      } else if (!ui.selNotes.has(id)) ui.selNotes = new Set([id]);
      app.select('notes');
      this.preview(hit.note.pitch, hit.note.vel);
      if (hit.zone === 'r') this.resizeOp(e, hit);
      else this.moveOp(e, hit);
      return;
    }
    if (e.pointerType === 'touch') {
      this.touchEmpty(e, pt);
      return;
    }
    if (this.drawMode && !e.shiftKey) this.createOp(e, pt);
    else this.marqueeOp(e, pt);
  }

  addNoteAt(pt) {
    const { app } = this;
    const ref = this.ref;
    const pitch = this.pitchAt(pt.y);
    if (pitch < 0 || pitch > 127) return null;
    const unit = this.unit() || 0.25;
    const b = Math.floor(this.beatAt(pt.x) / unit + 1e-6) * unit;
    const dur = this.isDrum ? 0.25 : this.lastDur || unit;
    const n = newNote(pitch, b, dur, this.lastVel);
    ref.clip.notes.push(n);
    app.store.ui.selNotes = new Set([n.id]);
    this.preview(pitch, n.vel);
    return n;
  }

  createOp(e, pt) {
    const { app } = this;
    const store = app.store;
    store.begin();
    const n = this.addNoteAt(pt);
    if (!n) {
      store.commit();
      return;
    }
    store.live('notes');
    const unit = this.unit() || 0.25;
    const start = n.start;
    this.dragging = true;
    drag(e, {
      threshold: 2,
      move: (ev) => {
        const p2 = this.pt(ev);
        const b = this.beatAt(p2.x);
        const end = ev.shiftKey ? b : Math.round(b / unit) * unit;
        n.dur = Math.max(ev.shiftKey ? 0.03 : unit, end - start);
        store.live('notes');
      },
      up: (ev, moved) => {
        this.dragging = false;
        if (moved) this.lastDur = n.dur;
        store.commit('ノートを追加');
      },
    });
  }

  touchEmpty(e, pt) {
    const sl0 = this.scroll.scrollLeft, st0 = this.scroll.scrollTop;
    drag(e, {
      threshold: 8,
      move: (ev, dx, dy) => {
        if (this.aborted) return;
        this.scroll.scrollLeft = sl0 - dx;
        this.scroll.scrollTop = st0 - dy;
      },
      up: (ev, moved) => {
        if (moved || this.aborted) return;
        if (this.drawMode) {
          this.app.store.change('ノートを追加', () => this.addNoteAt(pt), 'notes');
        } else {
          this.app.store.ui.selNotes.clear();
          this.app.select('notes');
        }
      },
    });
  }

  marqueeOp(e, pt) {
    const { app } = this;
    const ui = app.store.ui;
    const base = e.shiftKey ? new Set(ui.selNotes) : new Set();
    drag(e, {
      move: (ev) => {
        const p2 = this.pt(ev);
        const m = { x0: Math.min(pt.x, p2.x), x1: Math.max(pt.x, p2.x), y0: Math.min(pt.y, p2.y), y1: Math.max(pt.y, p2.y) };
        this.marquee = m;
        const clip = this.ref.clip;
        const sel = new Set(base);
        for (const n of clip.notes) {
          const r = this.noteRect(n, clip);
          if (r.x + r.w >= m.x0 && r.x <= m.x1 && r.y + r.h >= m.y0 && r.y <= m.y1) sel.add(n.id);
        }
        ui.selNotes = sel;
        app.select('notes');
      },
      up: (ev, moved) => {
        this.marquee = null;
        if (!moved) {
          ui.selNotes = base;
          app.select('notes');
        }
        this.draw();
      },
    });
  }

  moveOp(e, hit) {
    const { app } = this;
    const store = app.store;
    const clip = this.ref.clip;
    const copy = e.altKey || modKey(e);
    let items = null;
    let anchor = null;
    let began = false;
    let lastDp = 0;
    const x0 = e.clientX, y0 = e.clientY;
    const sl0 = this.scroll.scrollLeft, st0 = this.scroll.scrollTop;
    drag(e, {
      threshold: 3,
      move: (ev) => {
        if (this.aborted) return;
        if (!began) {
          began = true;
          this.dragging = true;
          store.begin();
          let ns = clip.notes.filter((n) => store.ui.selNotes.has(n.id));
          if (copy) {
            const clones = ns.map((n) => newNote(n.pitch, n.start, n.dur, n.vel));
            const idx = ns.indexOf(hit.note);
            clip.notes.push(...clones);
            ns = clones;
            hit = { ...hit, note: clones[idx] };
            store.ui.selNotes = new Set(clones.map((n) => n.id));
          }
          items = ns.map((n) => ({ n, start: n.start, pitch: n.pitch }));
          anchor = items.find((o) => o.n === hit.note) || items[0];
          this.scroll.style.cursor = 'grabbing';
        }
        const dx = ev.clientX - x0 + (this.scroll.scrollLeft - sl0);
        const dy = ev.clientY - y0 + (this.scroll.scrollTop - st0);
        const raw = anchor.start + dx / this.ppb;
        const unit = this.unit();
        const ns = ev.shiftKey || !unit ? raw : Math.round(raw / unit) * unit;
        const d = ns - anchor.start;
        let dp = -Math.round(dy / this.rh);
        const lo = Math.min(...items.map((o) => o.pitch)), hi = Math.max(...items.map((o) => o.pitch));
        dp = clamp(dp, -lo, 127 - hi);
        for (const o of items) {
          o.n.start = o.start + d;
          o.n.pitch = o.pitch + dp;
        }
        if (dp !== lastDp) {
          lastDp = dp;
          this.preview(anchor.n.pitch, anchor.n.vel);
        }
        store.live('notes');
      },
      up: () => {
        this.dragging = false;
        this.scroll.style.cursor = '';
        if (began) store.commit(copy ? 'ノートを複製' : 'ノートを移動');
      },
    });
  }

  resizeOp(e, hit) {
    const { app } = this;
    const store = app.store;
    const clip = this.ref.clip;
    const items = clip.notes.filter((n) => store.ui.selNotes.has(n.id)).map((n) => ({ n, dur: n.dur }));
    const anchor = items.find((o) => o.n === hit.note);
    if (!anchor) return;
    let began = false;
    drag(e, {
      threshold: 2,
      move: (ev, dx) => {
        if (this.aborted) return;
        if (!began) {
          began = true;
          store.begin();
        }
        const unit = this.unit();
        const endRaw = anchor.n.start + anchor.dur + dx / this.ppb;
        const end = ev.shiftKey || !unit ? endRaw : Math.round(endRaw / unit) * unit;
        const dd = end - (anchor.n.start + anchor.dur);
        const min = ev.shiftKey || !unit ? 0.03 : unit;
        for (const o of items) o.n.dur = Math.max(min, o.dur + dd);
        store.live('notes');
      },
      up: () => {
        if (began) {
          this.lastDur = anchor.n.dur;
          store.commit('ノートの長さを変更');
        }
      },
    });
  }

  keysDown(e) {
    if (e.button !== 0) return;
    const ref = this.ref;
    if (!ref) return;
    const { app } = this;
    const r = this.keys.getBoundingClientRect();
    const pitchOf = (ev) => this.pitchAt(ev.clientY - r.top + this.scroll.scrollTop);
    let cur = pitchOf(e);
    const tid = ref.track.id;
    app.noteOn(tid, cur, 0.8);
    this.pressed = cur;
    this.drawKeys();
    drag(e, {
      threshold: 0,
      move: (ev) => {
        const p = pitchOf(ev);
        if (p !== cur) {
          app.noteOff(tid, cur);
          cur = p;
          app.noteOn(tid, cur, 0.8);
          this.pressed = cur;
          this.drawKeys();
        }
      },
      up: () => {
        app.noteOff(tid, cur);
        this.pressed = null;
        this.drawKeys();
      },
    });
  }

  rulerDown(e) {
    const ref = this.ref;
    if (!ref || e.button !== 0) return;
    const { app } = this;
    const r = this.ruler.getBoundingClientRect();
    const at = (ev) => Math.max(0, ref.clip.start + (ev.clientX - r.left + this.scroll.scrollLeft) / this.ppb);
    const seek = (ev) => app.seek(ev.shiftKey ? at(ev) : app.snapBeat(at(ev), 'round', 'editor'));
    seek(e);
    drag(e, { threshold: 0, move: (ev) => !app.engine.playing && seek(ev), up: (ev) => app.engine.playing && seek(ev) });
  }

  velDown(e) {
    const ref = this.ref;
    if (!ref || e.button !== 0) return;
    const { app } = this;
    const store = app.store;
    const clip = ref.clip;
    app.focus = 'editor';
    const r = this.vel.getBoundingClientRect();
    const sel = store.ui.selNotes;
    const pool = sel.size ? clip.notes.filter((n) => sel.has(n.id)) : clip.notes;
    store.begin();
    const apply = (ev) => {
      const x = ev.clientX - r.left + this.scroll.scrollLeft;
      const v = clamp(1 - (ev.clientY - r.top - 4) / (r.height - 8), 0.05, 1);
      let best = null, bd = 8;
      for (const n of pool) {
        const nx = (n.start - clip.offset) * this.ppb;
        const d = Math.abs(nx - x);
        if (d <= bd) {
          bd = d;
          best = n;
        }
      }
      if (!best) return;
      for (const n of pool) {
        if (Math.abs((n.start - clip.offset) * this.ppb - (best.start - clip.offset) * this.ppb) < 1) n.vel = Math.round(v * 100) / 100;
      }
      this.lastVel = best.vel;
      store.live('notes');
    };
    apply(e);
    drag(e, { threshold: 0, move: apply, up: () => store.commit('ベロシティ') });
  }

  // ------------------------------------------------------------ 編集コマンド
  selectedNotes() {
    const ref = this.ref;
    if (!ref) return [];
    const sel = this.app.store.ui.selNotes;
    return ref.clip.notes.filter((n) => sel.has(n.id));
  }

  deleteNotes(ids) {
    const ref = this.ref;
    if (!ref) return;
    const set = new Set(ids || this.app.store.ui.selNotes);
    if (!set.size) return;
    this.app.store.change('ノートを削除', () => {
      ref.clip.notes = ref.clip.notes.filter((n) => !set.has(n.id));
      for (const id of set) this.app.store.ui.selNotes.delete(id);
    }, 'notes');
  }

  transpose(semi) {
    const ns = this.selectedNotes();
    const ref = this.ref;
    const list = ns.length ? ns : ref ? ref.clip.notes : [];
    if (!list.length) return;
    const lo = Math.min(...list.map((n) => n.pitch)), hi = Math.max(...list.map((n) => n.pitch));
    const d = clamp(semi, -lo, 127 - hi);
    if (!d) return;
    this.app.store.change('移調', () => list.forEach((n) => (n.pitch += d)), 'notes');
    if (ns.length === 1) this.preview(ns[0].pitch, ns[0].vel);
  }

  nudge(dir) {
    const ns = this.selectedNotes();
    if (!ns.length) return;
    const unit = this.unit() || 0.25;
    this.app.store.change('ノートを移動', () => ns.forEach((n) => (n.start += dir * unit)), 'notes');
  }

  quantize() {
    const ref = this.ref;
    if (!ref) return;
    const unit = this.unit() || 0.25;
    const ns = this.selectedNotes();
    const list = ns.length ? ns : ref.clip.notes;
    this.app.store.change('クオンタイズ', () => {
      for (const n of list) {
        const s = Math.round(n.start / unit) * unit;
        const e = Math.max(s + unit, Math.round((n.start + n.dur) / unit) * unit);
        n.start = s;
        n.dur = e - s;
      }
    }, 'notes');
    this.app.toast(`${list.length} 個のノートをクオンタイズしました`);
  }

  setVelocity(v) {
    const ns = this.selectedNotes();
    if (!ns.length) return;
    this.app.store.change('ベロシティ', () => ns.forEach((n) => (n.vel = v)), 'notes');
  }

  selectAll() {
    const ref = this.ref;
    if (!ref) return;
    this.app.store.ui.selNotes = new Set(ref.clip.notes.map((n) => n.id));
    this.app.select('notes');
  }

  copy() {
    const ns = this.selectedNotes();
    if (!ns.length) return false;
    const s0 = Math.min(...ns.map((n) => n.start));
    const e0 = Math.max(...ns.map((n) => n.start + n.dur));
    this.app.store.ui.clipboard = { kind: 'notes', notes: ns.map((n) => ({ pitch: n.pitch, start: n.start - s0, dur: n.dur, vel: n.vel })), span: e0 - s0 };
    return true;
  }

  paste() {
    const ref = this.ref;
    const cb = this.app.store.ui.clipboard;
    if (!ref || cb?.kind !== 'notes') return false;
    const { clip } = ref;
    const beat = this.app.engine.currentBeat();
    const unit = this.unit() || 0.25;
    let at = beat - clip.start + clip.offset;
    if (at < clip.offset || at >= clip.offset + clip.length) {
      const ns = this.selectedNotes();
      at = ns.length ? Math.max(...ns.map((n) => n.start + n.dur)) : clip.offset;
    }
    at = Math.round(at / unit) * unit;
    this.app.store.change('貼り付け', () => {
      const made = cb.notes.map((n) => newNote(n.pitch, at + n.start, n.dur, n.vel));
      clip.notes.push(...made);
      this.app.store.ui.selNotes = new Set(made.map((n) => n.id));
    }, 'notes');
    return true;
  }

  duplicate() {
    const ns = this.selectedNotes();
    const ref = this.ref;
    if (!ns.length || !ref) return false;
    const unit = this.unit() || 0.25;
    const s0 = Math.min(...ns.map((n) => n.start));
    const e0 = Math.max(...ns.map((n) => n.start + n.dur));
    const span = Math.max(unit, Math.ceil((e0 - s0) / unit - 1e-6) * unit);
    this.app.store.change('ノートを複製', () => {
      const made = ns.map((n) => newNote(n.pitch, n.start + span, n.dur, n.vel));
      ref.clip.notes.push(...made);
      this.app.store.ui.selNotes = new Set(made.map((n) => n.id));
    }, 'notes');
    return true;
  }

  contextMenu(at, hit) {
    const n = this.app.store.ui.selNotes.size;
    const has = !!hit || n > 0;
    menu(at, [
      { label: n > 1 ? `${n} 個のノートを削除` : 'ノートを削除', icon: 'trash', key: 'Delete', disabled: !has, onClick: () => (hit && !this.app.store.ui.selNotes.has(hit.note.id) ? this.deleteNotes([hit.note.id]) : this.deleteNotes()) },
      { label: '複製', icon: 'dup', key: MOD + 'D', disabled: !n, onClick: () => this.duplicate() },
      { label: 'コピー', icon: 'copy', key: MOD + 'C', disabled: !n, onClick: () => this.copy() },
      { label: '貼り付け', icon: 'paste', key: MOD + 'V', disabled: this.app.store.ui.clipboard?.kind !== 'notes', onClick: () => this.paste() },
      { sep: true },
      { header: '強さ（ベロシティ）' },
      { label: '強い', icon: 'vel', disabled: !n, onClick: () => this.setVelocity(1) },
      { label: 'ふつう', icon: 'vel', disabled: !n, onClick: () => this.setVelocity(0.8) },
      { label: '弱い', icon: 'vel', disabled: !n, onClick: () => this.setVelocity(0.5) },
      { sep: true },
      { label: 'クオンタイズ', icon: 'quant', key: 'Q', onClick: () => this.quantize() },
      { label: 'すべて選択', key: MOD + 'A', onClick: () => this.selectAll() },
    ]);
  }

  handleKey(e) {
    const mod = modKey(e);
    const k = e.key;
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      if (!this.app.store.ui.selNotes.size) return false;
      this.transpose((k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1));
      return true;
    }
    if ((k === 'ArrowLeft' || k === 'ArrowRight') && !mod) {
      if (!this.app.store.ui.selNotes.size) return false;
      this.nudge(k === 'ArrowLeft' ? -1 : 1);
      return true;
    }
    if (k === 'q' || k === 'Q') {
      if (mod) return false;
      this.quantize();
      return true;
    }
    return false;
  }
}
