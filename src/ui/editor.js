// 下のパネル「エディタ」：選んだクリップをピアノロール・ステップ・波形で編集する
import { h, icon, fitCanvas, rgba, shade } from './dom.js';
import { knob } from './controls.js';
import { PianoRoll } from './pianoroll.js';
import { StepSeq } from './stepseq.js';
import { isAudioClip, clipLen } from '../core/model.js';
import { barLength, fmtPos, fmtTime, dbToGain } from '../core/util.js';

const LENGTHS = [1, 2, 4, 8, 16];

export class Editor {
  constructor(app) {
    this.app = app;
    this.host = document.getElementById('p-editor');
    this.pr = new PianoRoll(app);
    this.seq = new StepSeq(app);
    this.audio = new AudioView(app);
    this.bar = h('div', { class: 'ed-bar' });
    this.body = h('div', { class: 'ed-body' });
    this.host.append(h('div', { class: 'editor' }, this.bar, this.body));
    this.key = null;
  }

  get mode() {
    const ref = this.app.store.editing;
    if (!ref) return 'empty';
    if (isAudioClip(ref.clip)) return 'audio';
    if (ref.track.type === 'drum' && this.app.store.ui.stepView) return 'seq';
    return 'pr';
  }

  render() {
    const { app } = this;
    const ref = app.store.editing;
    const mode = this.mode;
    const key = [mode, ref?.clip.id, ref?.clip.name, ref?.track.color, ref?.track.name, ref?.track.id, this.pr.drawMode, app.store.ui.selTrack, app.store.project.tracks.length, ref && !isAudioClip(ref.clip) ? ref.clip.length : 0].join('|');
    if (key !== this.key) {
      this.key = key;
      this.buildBar(mode, ref);
      const view = mode === 'pr' ? this.pr.el : mode === 'seq' ? this.seq.el : mode === 'audio' ? this.audio.el : this.emptyView();
      if (this.body.firstChild !== view) {
        this.body.textContent = '';
        this.body.append(view);
        // DOM から外すとスクロール位置が失われるので、付け直したら元の位置に戻す
        if (view === this.pr.el) this.pr.restoreScroll = true;
      }
    }
    if (mode === 'pr') this.pr.setClip(ref.clip.id);
    else if (mode === 'seq') this.seq.render();
    else if (mode === 'audio') this.audio.render();
    if (app.store.ui.tab === 'editor') this.info();
  }

  info() {
    const ref = this.app.store.editing;
    const el = document.getElementById('dock-info');
    if (!ref) {
      el.textContent = '';
      return;
    }
    const p = this.app.store.project;
    const end = ref.clip.start + clipLen(ref.clip, p.bpm);
    el.textContent = `${ref.track.name} ・ ${fmtPos(ref.clip.start, p.timeSig)} 〜 ${fmtPos(end, p.timeSig)}`;
  }

  emptyView() {
    const { app } = this;
    const t = app.store.selectedTrack;
    const acts = h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap', marginTop: '12px' } });
    let msg = 'アレンジ画面でクリップを選ぶと、ここで編集できます。';
    if (!app.store.project.tracks.length) {
      msg = 'まずはトラックを追加しましょう。';
      acts.append(
        h('button', { class: 'btn', onclick: () => app.addTrack('synth') }, icon('piano'), 'シンセを追加'),
        h('button', { class: 'btn', onclick: () => app.addTrack('drum') }, icon('drum'), 'ドラムを追加'));
    } else if (t && t.type !== 'audio') {
      acts.append(h('button', { class: 'btn primary', onclick: () => app.createClipAtPlayhead() }, icon('plus'), `「${t.name}」に新しいクリップを作る`));
    } else if (t) {
      acts.append(h('button', { class: 'btn', onclick: () => app.pickFiles('audio') }, icon('folder'), '音声ファイルを読み込む'));
    }
    return h('div', { class: 'empty' }, h('div', null, h('b', { text: '編集するクリップがありません' }), h('span', { text: msg }), acts));
  }

  buildBar(mode, ref) {
    const { app } = this;
    const bar = this.bar;
    bar.textContent = '';
    if (!ref) {
      bar.append(h('span', { class: 'ed-title', text: 'エディタ' }));
      return;
    }
    const { clip, track } = ref;
    bar.append(h('button', {
      class: 'btn ghost ed-title',
      style: { '--c': track.color },
      title: 'クリップ名を変更',
      onclick: () => app.renameClip(clip.id),
    }, h('i'), h('span', { text: clip.name })));

    if (track.type === 'drum') {
      const sv = app.store.ui.stepView;
      bar.append(h('div', { class: 'seg', role: 'group', 'aria-label': '表示' },
        h('button', { class: 'btn' + (sv ? ' on' : ''), 'aria-pressed': String(sv), onclick: () => this.setStepView(true) }, icon('grid'), 'ステップ'),
        h('button', { class: 'btn' + (!sv ? ' on' : ''), 'aria-pressed': String(!sv), onclick: () => this.setStepView(false) }, icon('piano'), 'ピアノロール')));
    }
    if (mode === 'pr') {
      const dm = this.pr.drawMode;
      bar.append(h('div', { class: 'seg', role: 'group', 'aria-label': 'ツール' },
        h('button', { class: 'btn' + (dm ? ' on' : ''), 'aria-pressed': String(dm), title: 'クリックでノートを置く（Shift+ドラッグで範囲選択）', onclick: () => this.setDraw(true) }, icon('pencil'), '描く'),
        h('button', { class: 'btn' + (!dm ? ' on' : ''), 'aria-pressed': String(!dm), title: 'ドラッグで範囲選択', onclick: () => this.setDraw(false) }, icon('cursor'), '選ぶ')));
      bar.append(h('button', { class: 'btn', title: '選んだノート（なければ全部）をグリッドに揃える（Q）', onclick: () => this.pr.quantize() }, icon('quant'), 'クオンタイズ'));
      if (track.type !== 'drum') {
        bar.append(h('div', { class: 'seg', role: 'group', 'aria-label': '移調' },
          h('button', { class: 'btn', title: '半音下げる（↓）・Shift で 1 オクターブ', onclick: (e) => this.pr.transpose(e.shiftKey ? -12 : -1) }, icon('down'), '移調'),
          h('button', { class: 'btn', title: '半音上げる（↑）・Shift で 1 オクターブ', 'aria-label': '半音上げる', onclick: (e) => this.pr.transpose(e.shiftKey ? 12 : 1) }, icon('up'))));
      }
    }
    if (mode !== 'audio') {
      const bl = barLength(app.store.project.timeSig);
      const bars = clip.length / bl;
      const sel = h('select', { 'aria-label': 'クリップの長さ', title: 'クリップの長さ' },
        LENGTHS.map((n) => h('option', { value: n, selected: Math.abs(n - bars) < 1e-6, text: `${n} 小節` })));
      if (!LENGTHS.some((n) => Math.abs(n - bars) < 1e-6)) sel.prepend(h('option', { value: bars, selected: true, text: `${Math.round(bars * 100) / 100} 小節` }));
      sel.addEventListener('change', () => app.setClipLength(clip.id, parseFloat(sel.value) * bl));
      bar.append(h('label', { class: 'field' }, h('span', { text: '長さ' }), sel));
    }
    if (mode === 'pr') {
      bar.append(h('div', { class: 'seg', role: 'group', 'aria-label': 'ズーム', style: { marginLeft: 'auto' } },
        h('button', { class: 'ib sm', title: '縮小', 'aria-label': '縮小', onclick: () => this.pr.zoom(this.pr.ppb / 1.4, this.pr.scroll.clientWidth / 2) }, icon('minus')),
        h('button', { class: 'ib sm', title: '全体を表示', 'aria-label': '全体を表示', onclick: () => { this.pr.fit(); this.pr.draw(); } }, icon('zoomfit')),
        h('button', { class: 'ib sm', title: '拡大', 'aria-label': '拡大', onclick: () => this.pr.zoom(this.pr.ppb * 1.4, this.pr.scroll.clientWidth / 2) }, icon('plus'))));
    }
  }

  setDraw(on) {
    this.pr.drawMode = on;
    this.render();
  }
  setStepView(on) {
    this.app.store.ui.stepView = on;
    this.render();
  }

  updatePlayhead(beat, playing) {
    const mode = this.mode;
    if (mode === 'pr') this.pr.updatePlayhead(beat, playing);
    else if (mode === 'seq') this.seq.updatePlayhead(beat, playing);
    else if (mode === 'audio') this.audio.updatePlayhead(beat);
  }

  handleKey(e) {
    if (this.mode === 'pr') return this.pr.handleKey(e);
    return false;
  }
}

/** オーディオクリップの波形とゲイン */
class AudioView {
  constructor(app) {
    this.app = app;
    this.cv = h('canvas');
    this.fig = h('div', { class: 'aud-fig' }, this.cv);
    this.side = h('div', { class: 'aud-side' });
    this.ph = h('div', { class: 'playhead' });
    this.fig.append(this.ph);
    this.el = h('div', { class: 'aud' }, this.side, this.fig);
    this.sig = null;
    new ResizeObserver(() => this.draw()).observe(this.fig);
  }
  render() {
    const ref = this.app.store.editing;
    if (!ref) return;
    const { clip } = ref;
    const a = this.app.store.assets.get(clip.assetId);
    const sig = clip.id;
    if (sig !== this.sig) {
      this.sig = sig;
      this.side.textContent = '';
      const store = this.app.store;
      const k = knob({ label: 'ゲイン', min: -24, max: 12, unit: 'dB' }, clip.gain || 0, {
        dflt: 0,
        color: ref.track.color,
        on: {
          start: () => store.begin(),
          input: (v) => {
            const r = store.editing;
            if (r) r.clip.gain = v;
            store.live('clips');
          },
          end: () => store.commit('クリップのゲイン'),
        },
      });
      this.knob = k;
      this.meta = h('div', { class: 'aud-meta' });
      this.side.append(k, this.meta);
    } else this.knob?.setValue(clip.gain || 0);
    this.meta.textContent = a ? `${a.name}\n全体 ${fmtTime(a.duration)}・使用 ${fmtTime(clip.durSec)}` : '音声データが見つかりません';
    this.draw();
  }
  draw() {
    const ref = this.app.store.editing;
    const W = this.fig.clientWidth, H = this.fig.clientHeight;
    if (!ref || !W || !H || !isAudioClip(ref.clip)) return;
    const g = fitCanvas(this.cv, W, H);
    g.fillStyle = '#18171c';
    g.fillRect(0, 0, W, H);
    const { clip, track } = ref;
    const a = this.app.store.assets.get(clip.assetId);
    if (!a) return;
    const { data, block, sampleRate } = a.peaks;
    const n = data.length / 2;
    const mid = H / 2;
    const amp = (H / 2 - 8) * Math.min(2.5, dbToGain(clip.gain || 0));
    const total = a.duration;
    for (let px = 0; px < W; px++) {
      const t0 = (px / W) * total, t1 = ((px + 1) / W) * total;
      const i0 = Math.floor((t0 * sampleRate) / block), i1 = Math.max(i0 + 1, Math.floor((t1 * sampleRate) / block));
      let mn = 0, mx = 0;
      for (let i = i0; i < Math.min(i1, n); i++) {
        if (data[i * 2] < mn) mn = data[i * 2];
        if (data[i * 2 + 1] > mx) mx = data[i * 2 + 1];
      }
      const used = t0 >= clip.offsetSec && t0 <= clip.offsetSec + clip.durSec;
      g.fillStyle = used ? shade(track.color, 0.35) : '#4a4752';
      const top = mid - Math.min(1, mx) * amp, bot = mid - Math.max(-1, mn) * amp;
      g.fillRect(px, top, 1, Math.max(1, bot - top));
    }
    const x0 = (clip.offsetSec / total) * W, x1 = ((clip.offsetSec + clip.durSec) / total) * W;
    g.fillStyle = rgba(track.color, 0.12);
    g.fillRect(x0, 0, x1 - x0, H);
    g.fillStyle = track.color;
    g.fillRect(Math.round(x0), 0, 2, H);
    g.fillRect(Math.round(x1) - 2, 0, 2, H);
  }
  updatePlayhead(beat) {
    const ref = this.app.store.editing;
    if (!ref) return;
    const { clip } = ref;
    const a = this.app.store.assets.get(clip.assetId);
    const p = this.app.store.project;
    const sec = ((beat - clip.start) * 60) / p.bpm;
    const vis = !!a && sec >= 0 && sec <= clip.durSec;
    this.ph.style.display = vis ? '' : 'none';
    if (vis) this.ph.style.transform = `translateX(${((clip.offsetSec + sec) / a.duration) * this.fig.clientWidth}px)`;
  }
}
