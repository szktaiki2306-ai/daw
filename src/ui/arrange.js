// アレンジ画面：小節のものさし、トラックごとのレーン、クリップの移動・長さ変更・選択
import { h, fitCanvas, roundRect, rgba, shade, drag, longPress, tapCounter, modKey, MOD } from './dom.js';
import { menu } from './dialogs.js';
import { clipLen, isAudioClip, findClip, cloneClip } from '../core/model.js';
import { barLength, beatUnit, clamp, dbToGain } from '../core/util.js';
import { DRUM_VOICES, DRUM_MAP } from '../audio/drums.js';

export const RULER_H = 30;
const LOOP_H = 11;
const UI_FONT = '"Zen Kaku Gothic New", "Hiragino Sans", "Noto Sans JP", sans-serif';
const NUM_FONT = '"JetBrains Mono", ui-monospace, Menlo, monospace';
const DRUM_ROW = new Map(DRUM_VOICES.map((v, i) => [v.key, i]));

/** キャンバスに収まるよう末尾を「…」で切る（結果はキャッシュ） */
const fitCache = new Map();
export function fitText(g, s, maxW) {
  if (maxW <= 8) return '';
  const key = g.font + '|' + s + '|' + Math.round(maxW);
  let r = fitCache.get(key);
  if (r !== undefined) return r;
  if (g.measureText(s).width <= maxW) r = s;
  else {
    let lo = 0, hi = s.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (g.measureText(s.slice(0, mid) + '…').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    r = lo ? s.slice(0, lo) + '…' : '';
  }
  if (fitCache.size > 600) fitCache.clear();
  fitCache.set(key, r);
  return r;
}

/** 小節線の間引き：ラベルが重ならない間隔（小節数） */
export function barStepFor(barPx, minPx) {
  let s = 1;
  while (barPx * s < minPx) s *= 2;
  return s;
}

export class Arrange {
  constructor(app) {
    this.app = app;
    this.wrap = document.getElementById('arr-wrap');
    this.cv = document.getElementById('arr-canvas');
    this.scroller = document.getElementById('arr-scroll');
    this.spacer = document.getElementById('arr-spacer');
    this.rulerWrap = document.getElementById('ruler-wrap');
    this.rcv = document.getElementById('ruler');
    this.playhead = h('div', { class: 'playhead' });
    this.wrap.append(this.playhead);
    this.rhead = h('div', { class: 'ph-ruler' });
    this.rulerWrap.append(this.rhead);
    this.marquee = null;
    this.tap = tapCounter();
    this.touches = new Map();
    this.pinch = null;
    this.hover = null;

    new ResizeObserver(() => this.app.invalidate('arrange', 'ruler')).observe(this.wrap);
    this.scroller.addEventListener('scroll', () => {
      this.app.headers.setScroll(this.scroller.scrollTop);
      this.draw();
      this.drawRuler();
      this.app.updatePlayheads();
    });
    this.scroller.addEventListener('pointerdown', (e) => this.onDown(e));
    this.scroller.addEventListener('pointermove', (e) => this.onHover(e));
    this.scroller.addEventListener('pointerup', (e) => this.touches.delete(e.pointerId));
    this.scroller.addEventListener('pointercancel', (e) => this.touches.delete(e.pointerId));
    this.scroller.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const pt = this.pt(e);
      const hit = this.hit(pt.x, pt.y);
      if (hit.clip && !app.store.ui.selClips.has(hit.clip.id)) {
        app.store.ui.selClips = new Set([hit.clip.id]);
        app.store.ui.selTrack = hit.track.id;
        app.select();
      }
      this.contextMenu({ x: e.clientX, y: e.clientY }, hit, pt);
    });
    this.scroller.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = this.scroller.getBoundingClientRect();
        app.setZoom(app.ppb * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left);
      }
    }, { passive: false });
    this.rulerWrap.addEventListener('pointerdown', (e) => this.rulerDown(e));
    this.rulerWrap.addEventListener('pointermove', (e) => {
      const y = e.clientY - this.rulerWrap.getBoundingClientRect().top;
      this.rulerWrap.style.cursor = y < LOOP_H + 3 ? 'ew-resize' : 'text';
      this.rulerWrap.title = y < LOOP_H + 3 ? 'ドラッグでループ範囲を設定' : 'クリックで再生位置を移動';
    });
    this.rulerWrap.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = this.rulerWrap.getBoundingClientRect();
        app.setZoom(app.ppb * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left);
        return;
      }
      this.scroller.scrollLeft += e.deltaX || e.deltaY;
      e.preventDefault();
    }, { passive: false });

    // ファイルのドロップで読み込み
    this.wrap.addEventListener('dragover', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      this.wrap.classList.add('drop');
    });
    this.wrap.addEventListener('dragleave', (e) => {
      if (!this.wrap.contains(e.relatedTarget)) this.wrap.classList.remove('drop');
    });
    this.wrap.addEventListener('drop', (e) => {
      e.preventDefault();
      this.wrap.classList.remove('drop');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      const pt = this.pt(e);
      app.importFiles(files, { beat: Math.max(0, app.snapBeat(pt.x / app.ppb, 'floor')), trackIndex: Math.floor(pt.y / app.trackH) });
    });
  }

  // ------------------------------------------------------------ 座標
  get viewW() {
    return this.scroller.clientWidth;
  }
  get viewH() {
    return this.scroller.clientHeight;
  }
  /** イベント → 内容座標（スクロール込み） */
  pt(e) {
    const r = this.scroller.getBoundingClientRect();
    const vx = e.clientX - r.left, vy = e.clientY - r.top;
    return { x: vx + this.scroller.scrollLeft, y: vy + this.scroller.scrollTop, vx, vy };
  }

  hit(x, y) {
    const { app } = this;
    const p = app.store.project;
    const TH = app.trackH;
    const i = Math.floor(y / TH);
    const track = p.tracks[i] || null;
    if (!track) return { i, track: null };
    const ly = y - i * TH;
    if (ly < 3 || ly > TH - 3) return { i, track };
    for (let k = track.clips.length - 1; k >= 0; k--) {
      const c = track.clips[k];
      const x0 = c.start * app.ppb;
      const x1 = (c.start + clipLen(c, p.bpm)) * app.ppb;
      if (x >= x0 - 1 && x <= x1 + 1) {
        const edge = Math.min(8, (x1 - x0) / 4);
        const zone = x - x0 < edge ? 'l' : x1 - x < edge ? 'r' : 'body';
        return { i, track, clip: c, zone };
      }
    }
    return { i, track };
  }

  contentBeats() {
    const { app } = this;
    const p = app.store.project;
    const bar = barLength(p.timeSig);
    let end = Math.max(p.loop.end, app.engine.currentBeat(), 16 * bar);
    for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + clipLen(c, p.bpm));
    return end + 4 * bar + this.viewW / app.ppb;
  }

  // ------------------------------------------------------------ 描画
  render() {
    const { app } = this;
    const p = app.store.project;
    const w = Math.ceil(this.contentBeats() * app.ppb);
    const hgt = Math.max(this.viewH, (p.tracks.length + 1.5) * app.trackH);
    this.spacer.style.width = w + 'px';
    this.spacer.style.height = hgt + 'px';
    this.draw();
  }

  draw() {
    const { app } = this;
    const store = app.store;
    const p = store.project;
    const W = this.wrap.clientWidth, H = this.wrap.clientHeight;
    if (!W || !H) return;
    const g = fitCanvas(this.cv, W, H);
    const ppb = app.ppb;
    const TH = app.trackH;
    const sl = this.scroller.scrollLeft, st = this.scroller.scrollTop;
    g.fillStyle = '#121115';
    g.fillRect(0, 0, W, H);

    p.tracks.forEach((t, i) => {
      const y = i * TH - st;
      if (y > H || y + TH < 0) return;
      g.fillStyle = t.id === store.ui.selTrack ? '#1e1d23' : i % 2 ? '#161519' : '#18171c';
      g.fillRect(0, y, W, TH);
      g.fillStyle = '#25242a';
      g.fillRect(0, y + TH - 1, W, 1);
    });

    // グリッド
    const ts = p.timeSig;
    const bar = barLength(ts);
    const unit = beatUnit(ts);
    const b0 = sl / ppb, b1 = (sl + W) / ppb;
    const laneBottom = Math.min(H, p.tracks.length * TH - st);
    if (unit * ppb >= 11) {
      g.fillStyle = '#1f1e24';
      for (let b = Math.floor(b0 / unit) * unit; b <= b1; b += unit) g.fillRect(Math.round(b * ppb - sl), 0, 1, H);
    }
    const step = barStepFor(bar * ppb, 26);
    g.fillStyle = '#2c2a32';
    for (let k = Math.floor(b0 / bar / step) * step; k * bar <= b1; k += step) g.fillRect(Math.round(k * bar * ppb - sl), 0, 1, H);

    // ループ範囲
    if (p.loop.enabled) {
      const x0 = p.loop.start * ppb - sl, x1 = p.loop.end * ppb - sl;
      g.fillStyle = 'rgba(232,69,44,0.045)';
      g.fillRect(x0, 0, x1 - x0, H);
      g.fillStyle = 'rgba(232,69,44,0.38)';
      g.fillRect(Math.round(x0), 0, 1, H);
      g.fillRect(Math.round(x1) - 1, 0, 1, H);
    }

    // クリップ
    const sel = store.ui.selClips;
    p.tracks.forEach((t, i) => {
      const y = i * TH - st;
      if (y > H || y + TH < 0) return;
      for (const c of t.clips) {
        const len = clipLen(c, p.bpm);
        const x = c.start * ppb - sl;
        const w = len * ppb;
        if (x > W || x + w < 0) continue;
        this.drawClip(g, t, c, x, y + 3, w, TH - 6, sel.has(c.id), len, W);
      }
    });

    if (!p.tracks.length) {
      g.fillStyle = '#8c867c';
      g.font = `14px ${UI_FONT}`;
      g.textBaseline = 'middle';
      g.fillText('トラックを追加するか、音声・MIDIファイルをここにドロップしてください', 16, 40);
    } else if (laneBottom < H - 30) {
      g.fillStyle = '#5d5850';
      g.font = `13px ${UI_FONT}`;
      g.textBaseline = 'middle';
      g.fillText('空いた場所をダブルクリック：クリップを作成 ／ ファイルをドロップ：読み込み', 12, laneBottom + 22);
    }

    if (this.marquee) {
      const m = this.marquee;
      g.fillStyle = 'rgba(244,239,230,0.08)';
      g.strokeStyle = 'rgba(244,239,230,0.6)';
      g.lineWidth = 1;
      g.fillRect(m.x0 - sl, m.y0 - st, m.x1 - m.x0, m.y1 - m.y0);
      g.strokeRect(m.x0 - sl + 0.5, m.y0 - st + 0.5, m.x1 - m.x0, m.y1 - m.y0);
    }
  }

  drawClip(g, t, c, x, y, w, hh, selected, len, W) {
    const col = t.color;
    const HB = Math.min(18, Math.round(hh * 0.3));
    g.save();
    roundRect(g, x + 0.5, y + 0.5, Math.max(3, w - 1), hh - 1, 5);
    g.fillStyle = rgba(col, selected ? 0.32 : 0.2);
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = rgba(col, selected ? 0.98 : 0.8);
    g.fillRect(x, y, w, HB);
    const vx0 = Math.max(x, 0), vx1 = Math.min(x + w, W);
    if (w > 22) {
      g.fillStyle = '#141317';
      g.font = `500 13px ${UI_FONT}`;
      g.textBaseline = 'middle';
      const tx = Math.max(x + 6, 6);
      const s = fitText(g, c.name, x + w - tx - 5);
      if (s) g.fillText(s, tx, y + HB / 2 + 1);
    }
    const cy0 = y + HB + 3, cy1 = y + hh - 4;
    const ch = cy1 - cy0;
    const ppb = this.app.ppb;
    if (ch > 4) {
      if (isAudioClip(c)) this.drawWave(g, c, x, w, cy0, ch, vx0, vx1, col);
      else if (c.notes.length) {
        g.fillStyle = shade(col, 0.45);
        if (t.type === 'drum') {
          const rows = DRUM_VOICES.length;
          const rh = ch / rows;
          const nw = Math.max(2, Math.min(0.2 * ppb, 6));
          for (const n of c.notes) {
            const rel = n.start - c.offset;
            if (rel < 0 || rel >= len) continue;
            const nx = x + rel * ppb;
            if (nx > vx1 || nx + nw < vx0) continue;
            const r = DRUM_ROW.get(DRUM_MAP.get(n.pitch));
            if (r === undefined) continue;
            g.globalAlpha = 0.5 + 0.5 * n.vel;
            g.fillRect(nx, cy0 + r * rh + rh * 0.15, nw, Math.max(1.5, rh * 0.7));
          }
          g.globalAlpha = 1;
        } else {
          let lo = 127, hi = 0;
          for (const n of c.notes) {
            if (n.pitch < lo) lo = n.pitch;
            if (n.pitch > hi) hi = n.pitch;
          }
          const span = Math.max(hi - lo + 1, 12);
          const mid = (lo + hi) / 2;
          const top = mid + span / 2;
          const nh = Math.max(2, Math.min(5, ch / span));
          for (const n of c.notes) {
            const rel = n.start - c.offset;
            if (rel < 0 || rel >= len) continue;
            const nx = x + rel * ppb;
            const nw = Math.max(2, Math.min(n.dur, len - rel) * ppb - 1);
            if (nx > vx1 || nx + nw < vx0) continue;
            const ny = cy0 + ((top - n.pitch - 0.5) / span) * ch - nh / 2;
            g.fillRect(nx, ny, nw, nh);
          }
        }
      }
    }
    g.restore();
    if (selected) {
      g.strokeStyle = '#f4efe6';
      g.lineWidth = 1.5;
      roundRect(g, x + 0.75, y + 0.75, Math.max(3, w - 1.5), hh - 1.5, 5);
      g.stroke();
    } else {
      g.strokeStyle = rgba(col, 0.85);
      g.lineWidth = 1;
      roundRect(g, x + 0.5, y + 0.5, Math.max(3, w - 1), hh - 1, 5);
      g.stroke();
    }
    g.restore();
  }

  drawWave(g, c, x, w, y0, ch, vx0, vx1, col) {
    const a = this.app.store.assets.get(c.assetId);
    if (!a) {
      g.fillStyle = '#c9b9a8';
      g.font = `13px ${UI_FONT}`;
      g.textBaseline = 'middle';
      g.fillText('音声データがありません', Math.max(x, 0) + 6, y0 + ch / 2);
      return;
    }
    const { data, block, sampleRate } = a.peaks;
    const nBlocks = data.length / 2;
    const mid = y0 + ch / 2;
    const amp = (ch / 2) * Math.min(2.5, dbToGain(c.gain || 0));
    g.fillStyle = shade(col, 0.4);
    const spp = c.durSec / w; // 1px あたりの秒
    const from = Math.max(0, Math.floor(vx0 - x));
    const to = Math.min(Math.ceil(w), Math.ceil(vx1 - x));
    for (let px = from; px < to; px++) {
      const t0 = c.offsetSec + px * spp;
      const i0 = Math.floor((t0 * sampleRate) / block);
      const i1 = Math.max(i0 + 1, Math.floor(((t0 + spp) * sampleRate) / block));
      if (i0 >= nBlocks) break;
      let mn = 0, mx = 0;
      for (let i = i0; i < Math.min(i1, nBlocks); i++) {
        if (data[i * 2] < mn) mn = data[i * 2];
        if (data[i * 2 + 1] > mx) mx = data[i * 2 + 1];
      }
      const top = mid - Math.min(1, mx) * amp;
      const bot = mid - Math.max(-1, mn) * amp;
      g.fillRect(x + px, top, 1, Math.max(1, bot - top));
    }
  }

  drawRuler() {
    const { app } = this;
    const p = app.store.project;
    const W = this.rulerWrap.clientWidth;
    if (!W) return;
    const H = RULER_H;
    const g = fitCanvas(this.rcv, W, H);
    const ppb = app.ppb;
    const sl = this.scroller.scrollLeft;
    g.fillStyle = '#1b1a1f';
    g.fillRect(0, 0, W, H);
    // ループの帯
    const L = p.loop;
    const x0 = L.start * ppb - sl, x1 = L.end * ppb - sl;
    if (x1 > 0 && x0 < W) {
      g.fillStyle = L.enabled ? 'rgba(232,69,44,0.88)' : '#4a4148';
      roundRect(g, x0, 2, Math.max(4, x1 - x0), LOOP_H - 1, 3);
      g.fill();
      g.fillStyle = L.enabled ? '#ffd2c6' : '#8c867c';
      g.fillRect(Math.round(x0) + 1, 3, 2, LOOP_H - 3);
      g.fillRect(Math.round(x1) - 3, 3, 2, LOOP_H - 3);
    }
    const ts = p.timeSig;
    const bar = barLength(ts);
    const unit = beatUnit(ts);
    const b0 = sl / ppb, b1 = (sl + W) / ppb;
    if (unit * ppb >= 14) {
      g.fillStyle = '#3b3941';
      for (let b = Math.floor(b0 / unit) * unit; b <= b1; b += unit) g.fillRect(Math.round(b * ppb - sl), H - 6, 1, 6);
    }
    const step = barStepFor(bar * ppb, 34);
    g.font = `500 12.5px ${NUM_FONT}`;
    g.textBaseline = 'alphabetic';
    for (let k = Math.floor(b0 / bar / step) * step; k * bar <= b1; k += step) {
      const x = Math.round(k * bar * ppb - sl);
      g.fillStyle = '#4a4752';
      g.fillRect(x, LOOP_H + 3, 1, H - LOOP_H - 3);
      g.fillStyle = '#bdb5a8';
      g.fillText(String(k + 1), x + 4, H - 6);
    }
    g.fillStyle = '#322f38';
    g.fillRect(0, H - 1, W, 1);
  }

  /** 再生位置の線（毎フレーム） */
  updatePlayhead(beat) {
    const x = beat * this.app.ppb - this.scroller.scrollLeft;
    const vis = x >= -2 && x <= this.viewW + 2;
    this.playhead.style.display = vis ? '' : 'none';
    this.rhead.style.display = vis ? '' : 'none';
    if (vis) {
      this.playhead.style.transform = `translateX(${x}px)`;
      this.rhead.style.transform = `translateX(${x}px)`;
    }
  }

  /** 再生中、表示範囲の外へ出たらページ送り */
  follow(beat) {
    const x = beat * this.app.ppb - this.scroller.scrollLeft;
    const W = this.viewW;
    if (x > W * 0.9 || x < 0) this.scroller.scrollLeft = Math.max(0, beat * this.app.ppb - W * 0.1);
  }

  // ------------------------------------------------------------ 操作
  onHover(e) {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const pt = this.pt(e);
    const hit = this.hit(pt.x, pt.y);
    const cur = hit.clip ? (hit.zone === 'body' ? 'grab' : 'ew-resize') : 'default';
    if (this.scroller.style.cursor !== cur) this.scroller.style.cursor = cur;
  }

  onDown(e) {
    const { app } = this;
    app.focus = 'arrange';
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size === 2) {
        this.startPinch();
        return;
      }
    }
    if (e.button !== 0) return;
    const pt = this.pt(e);
    // スクロールバーの上なら何もしない
    if (pt.vx > this.viewW || pt.vy > this.viewH) return;
    const hit = this.hit(pt.x, pt.y);
    const taps = this.tap(e);
    const ui = app.store.ui;
    let cancelLP = null;
    if (e.pointerType === 'touch') {
      cancelLP = longPress(e, () => {
        this.aborted = true;
        if (hit.clip && !ui.selClips.has(hit.clip.id)) {
          ui.selClips = new Set([hit.clip.id]);
          app.select();
        }
        this.contextMenu({ x: e.clientX, y: e.clientY }, hit, pt);
      });
    }
    this.aborted = false;

    if (hit.clip) {
      const id = hit.clip.id;
      if (e.shiftKey) {
        if (ui.selClips.has(id)) ui.selClips.delete(id);
        else ui.selClips.add(id);
      } else if (!ui.selClips.has(id)) ui.selClips = new Set([id]);
      ui.selTrack = hit.track.id;
      app.select();
      if (taps >= 2) {
        cancelLP?.();
        app.openClip(id, true);
        return;
      }
      if (hit.zone === 'body') this.moveOp(e, hit);
      else this.resizeOp(e, hit, hit.zone);
      return;
    }

    if (taps >= 2 && hit.track && hit.track.type !== 'audio') {
      cancelLP?.();
      const bar = barLength(app.store.project.timeSig);
      app.createClip(hit.track.id, Math.floor(pt.x / app.ppb / bar) * bar);
      return;
    }
    if (e.pointerType === 'touch') this.panOp(e, hit, pt);
    else this.marqueeOp(e, hit, pt);
  }

  clickEmpty(e, hit, pt) {
    const { app } = this;
    const ui = app.store.ui;
    if (!e.shiftKey) ui.selClips.clear();
    if (hit.track) ui.selTrack = hit.track.id;
    app.select();
    if (!app.engine.playing) app.seek(Math.max(0, app.snapBeat(pt.x / app.ppb)));
  }

  panOp(e, hit, pt) {
    const sl0 = this.scroller.scrollLeft, st0 = this.scroller.scrollTop;
    drag(e, {
      threshold: 6,
      move: (ev, dx, dy) => {
        if (this.pinch || this.aborted) return;
        this.scroller.scrollLeft = sl0 - dx;
        this.scroller.scrollTop = st0 - dy;
      },
      up: (ev, moved) => {
        if (!moved && !this.aborted && !this.pinch) this.clickEmpty(e, hit, pt);
      },
    });
  }

  marqueeOp(e, hit, pt) {
    const { app } = this;
    const ui = app.store.ui;
    const base = e.shiftKey ? new Set(ui.selClips) : new Set();
    drag(e, {
      move: (ev) => {
        const p2 = this.pt(ev);
        const m = { x0: Math.min(pt.x, p2.x), x1: Math.max(pt.x, p2.x), y0: Math.min(pt.y, p2.y), y1: Math.max(pt.y, p2.y) };
        this.marquee = m;
        const p = app.store.project;
        const TH = app.trackH;
        const sel = new Set(base);
        p.tracks.forEach((t, i) => {
          if ((i + 1) * TH < m.y0 || i * TH > m.y1) return;
          for (const c of t.clips) {
            const x0 = c.start * app.ppb, x1 = (c.start + clipLen(c, p.bpm)) * app.ppb;
            if (x1 >= m.x0 && x0 <= m.x1) sel.add(c.id);
          }
        });
        ui.selClips = sel;
        this.autoScroll(ev);
        app.select();
      },
      up: (ev, moved) => {
        this.marquee = null;
        if (!moved) this.clickEmpty(e, hit, pt);
        else this.draw();
      },
    });
  }

  autoScroll(ev) {
    const r = this.scroller.getBoundingClientRect();
    const edge = 24;
    if (ev.clientX > r.right - edge) this.scroller.scrollLeft += 12;
    else if (ev.clientX < r.left + edge) this.scroller.scrollLeft -= 12;
  }

  moveOp(e, hit) {
    const { app } = this;
    const store = app.store;
    const p = store.project;
    const copy = e.altKey || modKey(e);
    let items = null;
    let prim = null;
    let began = false;
    const x0 = e.clientX;
    const sl0 = this.scroller.scrollLeft;
    drag(e, {
      threshold: 4,
      move: (ev, dx, dy) => {
        if (this.aborted || this.pinch) return;
        if (!began) {
          began = true;
          store.begin();
          let ids = [...store.ui.selClips];
          if (copy) {
            const clones = [];
            for (const id of ids) {
              const f = findClip(p, id);
              if (!f) continue;
              const cc = cloneClip(f.clip);
              f.track.clips.push(cc);
              clones.push(cc.id);
            }
            ids = clones;
            const primIdx = [...store.ui.selClips].indexOf(hit.clip.id);
            store.ui.selClips = new Set(ids);
            hit = { ...hit, clip: findClip(p, ids[primIdx]).clip };
          }
          items = ids.map((id) => {
            const f = findClip(p, id);
            return { id, ti: p.tracks.indexOf(f.track), start: f.clip.start, audio: isAudioClip(f.clip) };
          });
          prim = items.find((o) => o.id === hit.clip.id) || items[0];
          this.scroller.style.cursor = 'grabbing';
        }
        this.autoScroll(ev);
        const ddx = ev.clientX - x0 + (this.scroller.scrollLeft - sl0);
        const raw = prim.start + ddx / app.ppb;
        let d = (ev.shiftKey ? raw : app.snapBeat(raw)) - prim.start;
        const minStart = Math.min(...items.map((o) => o.start));
        if (minStart + d < 0) d = -minStart;
        let dt = Math.round(dy / app.trackH);
        if (dt) {
          for (const o of items) {
            const nt = p.tracks[o.ti + dt];
            if (!nt || o.audio !== (nt.type === 'audio')) {
              dt = 0;
              break;
            }
          }
        }
        for (const o of items) {
          const f = findClip(p, o.id);
          if (!f) continue;
          f.clip.start = Math.max(0, o.start + d);
          const target = p.tracks[o.ti + dt];
          if (target && target !== f.track) {
            f.track.clips.splice(f.track.clips.indexOf(f.clip), 1);
            target.clips.push(f.clip);
          }
        }
        store.ui.selTrack = p.tracks[prim.ti + dt]?.id || store.ui.selTrack;
        store.live('clips');
      },
      up: () => {
        this.scroller.style.cursor = '';
        if (began) store.commit(copy ? 'クリップを複製' : 'クリップを移動');
      },
    });
  }

  resizeOp(e, hit, side) {
    const { app } = this;
    const store = app.store;
    const p = store.project;
    const c = hit.clip;
    const spb = 60 / p.bpm;
    const audio = isAudioClip(c);
    const o = { start: c.start, len: clipLen(c, p.bpm), offset: c.offset, offsetSec: c.offsetSec, durSec: c.durSec, length: c.length };
    const unit = app.snapUnit();
    const minLen = Math.max(0.0625, Math.min(unit || 0.25, o.len));
    const asset = audio ? store.assets.get(c.assetId) : null;
    let began = false;
    drag(e, {
      threshold: 2,
      move: (ev, dx) => {
        if (this.aborted || this.pinch) return;
        if (!began) {
          began = true;
          store.begin();
        }
        const db = dx / app.ppb;
        const snap = (b) => (ev.shiftKey ? b : app.snapBeat(b));
        if (side === 'r') {
          const end = snap(o.start + o.len + db);
          const len = Math.max(minLen, end - o.start);
          if (audio) {
            const max = asset ? asset.duration - c.offsetSec : o.durSec;
            c.durSec = clamp(len * spb, 0.02, Math.max(0.02, max));
          } else c.length = len;
        } else {
          let ns = Math.max(0, Math.min(snap(o.start + db), o.start + o.len - minLen));
          if (audio) {
            let off = o.offsetSec + (ns - o.start) * spb;
            if (off < 0) {
              off = 0;
              ns = o.start - o.offsetSec / spb;
            }
            c.start = ns;
            c.offsetSec = off;
            c.durSec = o.durSec - (off - o.offsetSec);
          } else {
            const d = ns - o.start;
            c.start = ns;
            c.offset = o.offset + d;
            c.length = o.length - d;
          }
        }
        store.live('clips');
      },
      up: () => {
        if (began) store.commit('クリップの長さを変更');
      },
    });
  }

  startPinch() {
    const pts = [...this.touches.values()];
    const d0 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const r = this.scroller.getBoundingClientRect();
    const mid = (pts[0].x + pts[1].x) / 2 - r.left;
    const ppb0 = this.app.ppb;
    this.pinch = true;
    this.aborted = true;
    const mv = (ev) => {
      if (!this.touches.has(ev.pointerId)) return;
      this.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const q = [...this.touches.values()];
      if (q.length < 2) return;
      const d = Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y);
      this.app.setZoom(ppb0 * (d / Math.max(20, d0)), mid);
    };
    const end = (ev) => {
      this.touches.delete(ev.pointerId);
      if (this.touches.size < 2) {
        this.scroller.removeEventListener('pointermove', mv);
        this.scroller.removeEventListener('pointerup', end);
        this.scroller.removeEventListener('pointercancel', end);
        setTimeout(() => (this.pinch = null), 50);
      }
    };
    this.scroller.addEventListener('pointermove', mv);
    this.scroller.addEventListener('pointerup', end);
    this.scroller.addEventListener('pointercancel', end);
  }

  rulerDown(e) {
    if (e.button !== 0) return;
    const { app } = this;
    const store = app.store;
    const r = this.rulerWrap.getBoundingClientRect();
    const sl = this.scroller.scrollLeft;
    const beatAt = (ev) => (ev.clientX - r.left + this.scroller.scrollLeft) / app.ppb;
    const y = e.clientY - r.top;
    const p = store.project;
    if (y < LOOP_H + 3) {
      const L = p.loop;
      const x = e.clientX - r.left;
      const xs = L.start * app.ppb - sl, xe = L.end * app.ppb - sl;
      const unit = app.snapUnit() || 0.25;
      let mode = Math.abs(x - xs) < 7 ? 'start' : Math.abs(x - xe) < 7 ? 'end' : x > xs && x < xe ? 'move' : 'new';
      const o = { start: L.start, end: L.end, b: beatAt(e) };
      store.begin();
      if (mode === 'new') {
        const b = app.snapBeat(o.b, 'floor');
        L.start = b;
        L.end = b + Math.max(unit, barLength(p.timeSig));
        o.start = L.start;
        o.end = L.end;
        L.enabled = true;
        mode = 'end';
        store.live('transport');
      }
      drag(e, {
        threshold: 0,
        move: (ev) => {
          const b = beatAt(ev);
          if (mode === 'move') {
            const d = app.snapBeat(o.start + (b - o.b)) - o.start;
            const len = o.end - o.start;
            L.start = Math.max(0, o.start + d);
            L.end = L.start + len;
          } else if (mode === 'start') {
            L.start = clamp(app.snapBeat(b), 0, L.end - unit);
          } else {
            L.end = Math.max(L.start + unit, app.snapBeat(b));
          }
          L.enabled = true;
          store.live('transport');
        },
        up: () => store.commit('ループ範囲'),
      });
      return;
    }
    // 再生位置
    const seekTo = (ev) => Math.max(0, ev.shiftKey ? beatAt(ev) : app.snapBeat(beatAt(ev)));
    if (!app.engine.playing) app.seek(seekTo(e));
    drag(e, {
      threshold: 0,
      move: (ev) => {
        if (!app.engine.playing) app.seek(seekTo(ev));
      },
      up: (ev) => {
        if (app.engine.playing) app.seek(seekTo(ev));
      },
    });
  }

  contextMenu(at, hit, pt) {
    const { app } = this;
    const store = app.store;
    const n = store.ui.selClips.size;
    if (hit.clip) {
      menu(at, [
        { label: 'エディタで開く', icon: 'pencil', onClick: () => app.openClip(hit.clip.id, true) },
        { label: '名前を変更', icon: 'edit', onClick: () => app.renameClip(hit.clip.id) },
        { sep: true },
        { label: '複製', icon: 'dup', key: MOD + 'D', onClick: () => app.duplicateClips() },
        { label: 'コピー', icon: 'copy', key: MOD + 'C', onClick: () => app.copy() },
        { label: '再生位置で分割', icon: 'split', key: MOD + 'E', onClick: () => app.splitClips() },
        { sep: true },
        { label: n > 1 ? `${n} 個のクリップを削除` : '削除', icon: 'trash', key: 'Delete', onClick: () => app.deleteClips() },
      ]);
      return;
    }
    const bar = barLength(store.project.timeSig);
    const beat = Math.floor(pt.x / app.ppb / bar) * bar;
    const items = [];
    if (hit.track && hit.track.type !== 'audio') items.push({ label: 'ここにクリップを作成', icon: 'plus', onClick: () => app.createClip(hit.track.id, beat) });
    if (hit.track?.type === 'audio') items.push({ label: '音声ファイルを読み込む', icon: 'folder', onClick: () => app.pickFiles('audio', { beat, trackIndex: hit.i }) });
    items.push({ label: '貼り付け', icon: 'paste', key: MOD + 'V', disabled: store.ui.clipboard?.kind !== 'clips', onClick: () => app.paste(beat) });
    items.push({ label: 'すべて選択', key: MOD + 'A', onClick: () => app.selectAll('arrange') });
    menu(at, items);
  }
}
