// 再生エンジン：Tone.js の音源・エフェクトをトラックごとにつなぎ、
// 独自の先読みスケジューラで「拍」単位のデータを正確な時刻に変換して鳴らす。
import * as Tone from 'tone';
import { createInstrument, instrumentSignature, scheduleDispose } from './instruments.js';
import { createFx, fxRebuildKey } from './effects.js';
import { synthClick } from './drums.js';
import { clipLen, isAudioClip } from '../core/model.js';
import { dbToGain, barLength, beatUnit } from '../core/util.js';

const LOOKAHEAD = 0.12; // 何秒先まで予約するか
const START_DELAY = 0.06; // 再生開始までの余裕

/** エフェクトの列（トラックとマスターで共通） */
class FxChain {
  constructor(input, output) {
    this.input = input;
    this.output = output;
    this.list = [];
    this.sig = null;
  }
  update(effects, bpm) {
    const sig = effects.map((e) => `${e.id}|${fxRebuildKey(e)}|${e.on ? 1 : 0}`).join(',');
    if (sig === this.sig) {
      effects.forEach((e, i) => this.list[i].apply(e.p, bpm));
      return;
    }
    const old = new Map(this.list.map((f) => [f.id, f]));
    const next = [];
    for (const e of effects) {
      let f = old.get(e.id);
      if (f && f.key === fxRebuildKey(e)) old.delete(e.id);
      else f = createFx(e, bpm);
      f.on = e.on;
      f.apply(e.p, bpm);
      next.push(f);
    }
    for (const f of old.values()) f.dispose();
    this.input.disconnect();
    for (const f of next) f.output.disconnect();
    let node = this.input;
    for (const f of next) {
      if (!f.on) continue;
      node.connect(f.input);
      node = f.output;
    }
    node.connect(this.output);
    this.list = next;
    this.sig = sig;
  }
  ready() {
    return Promise.all(this.list.map((f) => f.ready()));
  }
  dispose() {
    for (const f of this.list) f.dispose();
    this.list = [];
  }
}

/** 1 トラック分の音の通り道：音源 → エフェクト → チャンネル（音量・パン・M/S） */
export class TrackNode {
  constructor(track, dest, { offline = false, bpm = 120 } = {}) {
    this.offline = offline;
    this.input = new Tone.Gain(1);
    this.fxOut = new Tone.Gain(1);
    this.channel = new Tone.Channel({ channelCount: 2, volume: track.volume, pan: track.pan, mute: track.mute, solo: track.solo });
    this.fxOut.connect(this.channel);
    this.channel.connect(dest);
    this.meter = offline ? null : new Tone.Meter({ channelCount: 2, smoothing: 0.72 });
    if (this.meter) this.channel.connect(this.meter);
    this.chain = new FxChain(this.input, this.fxOut);
    this.inst = null;
    this.instSig = null;
    this.mix = { volume: track.volume, pan: track.pan };
    this.update(track, bpm);
  }
  update(track, bpm) {
    const sig = instrumentSignature(track);
    if (sig !== this.instSig) {
      this.inst?.dispose();
      this.inst = createInstrument(track, this.offline);
      this.inst?.output.connect(this.input);
      this.instSig = sig;
    } else if (this.inst) {
      this.inst.update(track.instrument);
    }
    this.chain.update(track.effects, bpm);
    const ch = this.channel;
    if (this.mix.volume !== track.volume) {
      ch.volume.rampTo(track.volume, 0.03);
      this.mix.volume = track.volume;
    }
    if (this.mix.pan !== track.pan) {
      ch.pan.rampTo(track.pan, 0.03);
      this.mix.pan = track.pan;
    }
    if (ch.mute !== track.mute) ch.mute = track.mute;
    if (ch.solo !== track.solo) ch.solo = track.solo;
  }
  /** 停止時：予約済みのノートごと音源をフェードアウトして新しく作り直す */
  resetInstrument(track, t) {
    if (!this.inst) return;
    const old = this.inst;
    try {
      const g = old.output.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(0, t + 0.04);
    } catch { /* noop */ }
    setTimeout(() => {
      try { old.dispose(); } catch { /* noop */ }
    }, 500);
    this.inst = createInstrument(track, this.offline);
    this.inst?.output.connect(this.input);
  }
  dispose() {
    try {
      this.inst?.dispose();
      this.chain.dispose();
      this.input.dispose();
      this.fxOut.dispose();
      this.channel.dispose();
      this.meter?.dispose();
    } catch { /* noop */ }
  }
}

/** WaveShaper 用：入力は 1/2 に縮めて渡されるので 2 倍に戻してから -1.9dB 以上をなめらかに丸める */
function softClip(u) {
  const x = u * 2;
  const a = Math.abs(x);
  if (a <= 0.8) return x;
  return Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
}

/** マスター：エフェクト → 音量 → リミッター → ソフトクリップ → 出力 */
export class MasterNode {
  constructor({ offline = false } = {}) {
    this.input = new Tone.Gain(1);
    this.fxOut = new Tone.Gain(1);
    this.volume = new Tone.Volume(0);
    // 音割れ防止：速いコンプ（リミッター）＋ 0dBFS 手前でなめらかに頭打ちにするソフトクリッパー
    this.limiter = new Tone.Compressor({ threshold: -3, ratio: 20, knee: 0, attack: 0.002, release: 0.09 });
    this.pre = new Tone.Gain(0.5);
    this.clip = new Tone.WaveShaper(softClip, 4096);
    this.clip.oversample = '2x';
    this.fxOut.connect(this.volume);
    this.volume.connect(this.limiter);
    this.limiter.connect(this.pre);
    this.pre.connect(this.clip);
    this.clip.toDestination();
    this.meter = offline ? null : new Tone.Meter({ channelCount: 2, smoothing: 0.72 });
    if (this.meter) this.clip.connect(this.meter);
    this.chain = new FxChain(this.input, this.fxOut);
    this.vol = 0;
  }
  update(master, bpm) {
    this.chain.update(master.effects, bpm);
    if (this.vol !== master.volume) {
      this.volume.volume.rampTo(master.volume, 0.03);
      this.vol = master.volume;
    }
  }
}

export class Engine {
  constructor(store) {
    this.store = store;
    this.ready = false;
    this.nodes = new Map();
    this.master = null;
    this.playing = false;
    this.position = 0; // 停止中の位置（拍）
    this.playStart = 0;
    this.anchors = [];
    this.cursor = null;
    this.spb = 0.5;
    this.sources = [];
    this.clicks = [];
    this._ls = new Map();
    store.on('change', (kind) => {
      if (kind === 'selection' || kind === 'notes' || kind === 'clips') return;
      this.sync();
    });
    store.on('load', () => {
      if (this.playing) this.stop();
      this.position = 0;
      this.playStart = 0;
    });
  }

  on(evt, fn) {
    if (!this._ls.has(evt)) this._ls.set(evt, new Set());
    this._ls.get(evt).add(fn);
  }
  emit(evt, d) {
    for (const fn of this._ls.get(evt) || []) fn(d);
  }

  /** ユーザー操作の中で呼ぶ（ブラウザの自動再生制限のため） */
  resume() {
    const p = Tone.start();
    if (!this.ready) this._build();
    return p;
  }

  get running() {
    return this.ready && Tone.getContext().state === 'running';
  }

  _build() {
    const ctx = Tone.getContext();
    ctx.lookAhead = 0.05;
    const sr = ctx.sampleRate;
    this.metro = new Tone.Gain(0.7).toDestination();
    this.clickBufs = [true, false].map((acc) => {
      const d = synthClick(sr, acc);
      const ab = ctx.createBuffer(1, d.length, sr);
      ab.copyToChannel(d, 0);
      return new Tone.ToneAudioBuffer(ab);
    });
    this.master = new MasterNode();
    this.ready = true;
    this.sync();
    ctx.on('tick', () => this.schedule());
    this.emit('ready');
  }

  /** プロジェクトの内容に合わせて音の通り道を作る/更新する */
  sync() {
    if (!this.ready) return;
    const p = this.store.project;
    const seen = new Set();
    for (const t of p.tracks) {
      seen.add(t.id);
      const n = this.nodes.get(t.id);
      if (!n) this.nodes.set(t.id, new TrackNode(t, this.master.input, { bpm: p.bpm }));
      else n.update(t, p.bpm);
    }
    for (const [id, n] of this.nodes) {
      if (!seen.has(id)) {
        n.dispose();
        this.nodes.delete(id);
      }
    }
    this.master.update(p.master, p.bpm);
    if (this.playing && Math.abs(60 / p.bpm - this.spb) > 1e-9) this._retempo(p.bpm);
  }

  // ------------------------------------------------------------ 再生位置

  _latency() {
    try {
      const raw = Tone.getContext().rawContext;
      const l = (raw.outputLatency || 0) || raw.baseLatency || 0;
      return Math.min(0.2, Math.max(0, l));
    } catch {
      return 0;
    }
  }

  positionAt(t) {
    if (!this.playing || !this.anchors.length) return this.position;
    let a = this.anchors[0];
    if (t < a.time) return a.beat;
    for (const x of this.anchors) {
      if (x.time <= t) a = x;
      else break;
    }
    return a.beat + (t - a.time) / a.spb;
  }

  /** 画面表示用の現在位置（拍） */
  currentBeat() {
    if (!this.playing) return this.position;
    return this.positionAt(Tone.getContext().currentTime - this._latency());
  }

  /** 録音用：いま鳴っている（聞こえている）位置 */
  heardBeat() {
    return this.currentBeat();
  }

  // ------------------------------------------------------------ 操作

  play() {
    if (!this.ready || this.playing) return;
    this.playStart = this.position;
    this._start(this.position);
    this.emit('play');
  }

  stop() {
    if (!this.playing) {
      this.position = 0;
      this.playStart = 0;
      this.emit('position');
      return;
    }
    const t = Tone.getContext().currentTime;
    const stoppedAt = this.positionAt(t);
    this._halt(t);
    this.position = this.playStart;
    this.emit('stop', stoppedAt);
    this.emit('position');
  }

  seek(beat) {
    beat = Math.max(0, beat);
    if (this.playing) {
      const t = Tone.getContext().currentTime;
      this._halt(t);
      this.playStart = beat;
      this._start(beat);
    } else {
      this.position = beat;
      this.playStart = beat;
    }
    this.emit('position');
  }

  _start(beat) {
    const ctx = Tone.getContext();
    const t0 = ctx.currentTime + START_DELAY;
    this.spb = 60 / this.store.project.bpm;
    this.anchors = [{ time: t0, beat, spb: this.spb }];
    this.cursor = { time: t0, beat };
    this.playing = true;
    this._startAudioAt(beat, t0);
    clearInterval(this._timer);
    this._timer = setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  _halt(t) {
    clearInterval(this._timer);
    this.playing = false;
    const p = this.store.project;
    for (const tr of p.tracks) this.nodes.get(tr.id)?.resetInstrument(tr, t);
    for (const s of this.sources) {
      try { s.src.stop(t); } catch { /* noop */ }
    }
    this.sources = [];
    for (const c of this.clicks) {
      if (c.t > t) {
        try { c.src.stop(t); } catch { /* noop */ }
      }
    }
    this.clicks = [];
  }

  _retempo(bpm) {
    const spb = 60 / bpm;
    this.anchors.push({ time: this.cursor.time, beat: this.cursor.beat, spb });
    this.spb = spb;
  }

  // ------------------------------------------------------------ スケジューラ

  schedule() {
    if (!this.playing) return;
    const ctx = Tone.getContext();
    const now = ctx.currentTime;
    const horizon = now + LOOKAHEAD;
    const p = this.store.project;
    let guard = 0;
    while (this.cursor.time < horizon && guard++ < 64) {
      const spb = this.spb;
      const b0 = this.cursor.beat;
      let b1 = b0 + (horizon - this.cursor.time) / spb;
      let wrap = false;
      const L = p.loop;
      if (L.enabled && L.end - L.start >= 0.25 && b0 < L.end && b1 >= L.end) {
        b1 = L.end;
        wrap = true;
      }
      this._scheduleRange(b0, b1, this.cursor.time, spb);
      const t1 = this.cursor.time + (b1 - b0) * spb;
      if (!wrap) {
        this.cursor = { time: t1, beat: b1 };
        break;
      }
      // ループの先頭へ戻る
      this._cutSourcesAt(t1);
      this.cursor = { time: t1, beat: L.start };
      this.anchors.push({ time: t1, beat: L.start, spb });
      this._startAudioAt(L.start, t1);
      this.emit('loop', { time: t1 });
    }
    // 古いアンカーを整理
    while (this.anchors.length > 2 && this.anchors[1].time < now - 1) this.anchors.shift();
  }

  _scheduleRange(b0, b1, t0, spb) {
    const p = this.store.project;
    for (const tr of p.tracks) {
      const node = this.nodes.get(tr.id);
      if (!node) continue;
      const evs = [];
      for (const c of tr.clips) {
        const len = clipLen(c, p.bpm);
        const cs = c.start;
        if (cs + len <= b0 || cs >= b1) continue;
        if (isAudioClip(c)) {
          if (cs >= b0) this._startAudioClip(c, node, t0 + (cs - b0) * spb, 0, spb);
          continue;
        }
        if (!node.inst) continue;
        for (const n of c.notes) {
          const rel = n.start - c.offset;
          if (rel < 0 || rel >= len) continue;
          const nb = cs + rel;
          if (nb < b0 || nb >= b1) continue;
          const dur = Math.min(n.dur, len - rel);
          evs.push([t0 + (nb - b0) * spb, n.pitch, Math.max(0.02, dur * spb), n.vel]);
        }
      }
      if (!evs.length) continue;
      evs.sort((a, b) => a[0] - b[0]);
      for (const e of evs) {
        try {
          node.inst.play(e[1], e[0], e[2], e[3]);
        } catch (err) {
          console.warn('note', err);
        }
      }
    }
    if (p.metronome || this.countIn) this._scheduleClicks(b0, b1, t0, spb);
  }

  _scheduleClicks(b0, b1, t0, spb) {
    const ts = this.store.project.timeSig;
    const unit = beatUnit(ts);
    const bar = barLength(ts);
    for (let k = Math.ceil(b0 / unit - 1e-9) * unit; k < b1 - 1e-9; k += unit) {
      const acc = Math.abs(k / bar - Math.round(k / bar)) < 1e-6;
      const src = new Tone.ToneBufferSource({ url: this.clickBufs[acc ? 0 : 1] });
      src.connect(this.metro);
      const t = t0 + (k - b0) * spb;
      src.start(t);
      const rec = { src, t };
      this.clicks.push(rec);
      src.onended = () => {
        this.clicks = this.clicks.filter((r) => r !== rec);
        scheduleDispose(src);
      };
    }
  }

  _startAudioAt(beat, time) {
    const p = this.store.project;
    for (const tr of p.tracks) {
      if (tr.type !== 'audio') continue;
      const node = this.nodes.get(tr.id);
      if (!node) continue;
      for (const c of tr.clips) {
        const len = clipLen(c, p.bpm);
        if (c.start < beat && c.start + len > beat) this._startAudioClip(c, node, time, beat - c.start, this.spb);
      }
    }
  }

  _startAudioClip(c, node, time, intoBeats, spb) {
    const a = this.store.assets.get(c.assetId);
    if (!a) return;
    const into = intoBeats * spb;
    const dur = c.durSec - into;
    const offset = c.offsetSec + into;
    if (dur <= 0.005 || offset >= a.duration) return;
    const src = new Tone.ToneBufferSource({ url: a.tbuf, fadeIn: into > 0 ? 0.008 : 0.002, fadeOut: 0.008 });
    src.connect(node.input);
    src.start(time, offset, dur, dbToGain(c.gain || 0));
    const rec = { src, end: time + dur };
    this.sources.push(rec);
    src.onended = () => {
      const i = this.sources.indexOf(rec);
      if (i >= 0) this.sources.splice(i, 1);
      scheduleDispose(src);
    };
  }

  _cutSourcesAt(t) {
    for (const s of this.sources) {
      if (s.end > t + 0.001) {
        try { s.src.stop(t); } catch { /* noop */ }
      }
    }
  }

  // ------------------------------------------------------------ 演奏入力

  noteOn(trackId, midi, vel = 0.8) {
    const n = this.ready && this.nodes.get(trackId);
    if (!n || !n.inst) return;
    try { n.inst.noteOn(midi, Tone.getContext().currentTime + 0.005, vel); } catch { /* noop */ }
  }
  noteOff(trackId, midi) {
    const n = this.ready && this.nodes.get(trackId);
    if (!n || !n.inst) return;
    try { n.inst.noteOff(midi, Tone.getContext().currentTime + 0.005); } catch { /* noop */ }
  }
  preview(trackId, midi, vel = 0.8, dur = 0.3) {
    const n = this.ready && this.nodes.get(trackId);
    if (!n || !n.inst) return;
    try { n.inst.play(midi, Tone.getContext().currentTime + 0.01, dur, vel); } catch { /* noop */ }
  }

  /** メーター（dB）。trackId に 'master' を渡すとマスター */
  levels(trackId) {
    const n = trackId === 'master' ? this.master : this.nodes.get(trackId);
    if (!n || !n.meter) return null;
    const v = n.meter.getValue();
    return Array.isArray(v) ? v : [v, v];
  }
}
