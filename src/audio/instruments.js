// 音源：Tone.js のシンセ（PolySynth）と、合成サンプルで鳴らすドラムキット
import * as Tone from 'tone';
import { dbToGain, midiToFreq } from '../core/util.js';
import { DRUM_VOICES, DRUM_MAP, kitById, synthDrum, defaultDrumVoiceParams } from './drums.js';

export const WAVES = [
  ['sine', 'サイン'],
  ['triangle', '三角'],
  ['sawtooth', 'ノコギリ'],
  ['square', '矩形'],
  ['fatsawtooth', 'ノコギリ×3'],
  ['fatsquare', '矩形×3'],
  ['fattriangle', '三角×3'],
  ['organ', 'オルガン'],
];

const ADSR = [
  { key: 'attack', label: 'アタック', min: 0.001, max: 4, unit: 's', curve: 'log' },
  { key: 'decay', label: 'ディケイ', min: 0.01, max: 4, unit: 's', curve: 'log' },
  { key: 'sustain', label: 'サステイン', min: 0, max: 1, unit: '%' },
  { key: 'release', label: 'リリース', min: 0.01, max: 6, unit: 's', curve: 'log' },
];

/** シンセのエンジンごとのパラメータ定義（音源パネルのつまみになる） */
export const SYNTH_PARAMS = {
  analog: [
    { key: 'wave', label: '波形', type: 'enum', options: WAVES },
    { key: 'spread', label: 'デチューン', min: 0, max: 60, unit: 'ct', step: 1 },
    ...ADSR,
    { key: 'cutoff', label: 'カットオフ', min: 40, max: 16000, unit: 'Hz', curve: 'log' },
    { key: 'reso', label: 'レゾナンス', min: 0.1, max: 18, curve: 'log' },
    { key: 'envAmt', label: 'フィルターEG', min: 0, max: 7, unit: 'oct' },
    { key: 'fDecay', label: 'EGディケイ', min: 0.01, max: 4, unit: 's', curve: 'log' },
    { key: 'volume', label: '音量', min: -40, max: 6, unit: 'dB' },
  ],
  fm: [
    { key: 'wave', label: 'キャリア', type: 'enum', options: WAVES.slice(0, 4) },
    { key: 'harm', label: '倍音比', min: 0.25, max: 8, step: 0.25 },
    { key: 'modIndex', label: 'FMの深さ', min: 0, max: 40 },
    ...ADSR,
    { key: 'modDecay', label: 'FMディケイ', min: 0.01, max: 4, unit: 's', curve: 'log' },
    { key: 'modSustain', label: 'FMサステイン', min: 0, max: 1, unit: '%' },
    { key: 'volume', label: '音量', min: -40, max: 6, unit: 'dB' },
  ],
};

/** シンセのプリセット。gm は MIDI 書き出し時の GM 音色番号 */
export const SYNTH_PRESETS = [
  { id: 'pluck', name: 'プラック', engine: 'analog', gm: 45,
    p: { wave: 'sawtooth', spread: 20, attack: 0.002, decay: 0.3, sustain: 0, release: 0.3, cutoff: 260, reso: 2.2, envAmt: 4.6, fDecay: 0.2, volume: -9 } },
  { id: 'supersaw', name: 'スーパーソウ', engine: 'analog', gm: 81,
    p: { wave: 'fatsawtooth', spread: 28, attack: 0.01, decay: 0.4, sustain: 0.7, release: 0.4, cutoff: 1800, reso: 1, envAmt: 2, fDecay: 0.6, volume: -15 } },
  { id: 'lead', name: 'スクエアリード', engine: 'analog', gm: 80,
    p: { wave: 'square', spread: 20, attack: 0.005, decay: 0.25, sustain: 0.65, release: 0.22, cutoff: 1300, reso: 3, envAmt: 2.5, fDecay: 0.3, volume: -15 } },
  { id: 'pad', name: 'ソフトパッド', engine: 'analog', gm: 89,
    p: { wave: 'fattriangle', spread: 18, attack: 0.7, decay: 1.2, sustain: 0.8, release: 1.8, cutoff: 1500, reso: 0.7, envAmt: 1, fDecay: 1.5, volume: -9 } },
  { id: 'strings', name: 'ストリングス', engine: 'analog', gm: 48,
    p: { wave: 'fatsawtooth', spread: 22, attack: 0.35, decay: 0.6, sustain: 0.85, release: 0.9, cutoff: 2400, reso: 0.5, envAmt: 0.8, fDecay: 1, volume: -17 } },
  { id: 'brass', name: 'ブラス', engine: 'analog', gm: 61,
    p: { wave: 'sawtooth', spread: 20, attack: 0.04, decay: 0.4, sustain: 0.75, release: 0.25, cutoff: 480, reso: 1.5, envAmt: 3, fDecay: 0.35, volume: -13 } },
  { id: 'organ', name: 'オルガン', engine: 'analog', gm: 16,
    p: { wave: 'organ', spread: 20, attack: 0.004, decay: 0.1, sustain: 1, release: 0.08, cutoff: 9000, reso: 0.5, envAmt: 0, fDecay: 0.2, volume: -14 } },
  { id: 'bass', name: 'シンセベース', engine: 'analog', gm: 38,
    p: { wave: 'sawtooth', spread: 20, attack: 0.004, decay: 0.28, sustain: 0.45, release: 0.12, cutoff: 150, reso: 4.5, envAmt: 3.3, fDecay: 0.22, volume: -8 } },
  { id: 'subbass', name: 'サブベース', engine: 'analog', gm: 39,
    p: { wave: 'sine', spread: 20, attack: 0.008, decay: 0.3, sustain: 0.9, release: 0.15, cutoff: 900, reso: 0.5, envAmt: 0, fDecay: 0.3, volume: -6 } },
  { id: 'chip', name: 'チップチューン', engine: 'analog', gm: 80,
    p: { wave: 'square', spread: 20, attack: 0.001, decay: 0.12, sustain: 0.75, release: 0.05, cutoff: 12000, reso: 0.5, envAmt: 0, fDecay: 0.2, volume: -17 } },
  { id: 'epiano', name: 'エレピ', engine: 'fm', gm: 4,
    p: { wave: 'sine', harm: 1, modIndex: 6, attack: 0.002, decay: 1.6, sustain: 0.18, release: 0.9, modDecay: 0.7, modSustain: 0.12, volume: -9 } },
  { id: 'bell', name: 'ベル', engine: 'fm', gm: 14,
    p: { wave: 'sine', harm: 3.5, modIndex: 12, attack: 0.001, decay: 2.4, sustain: 0, release: 2.4, modDecay: 1.4, modSustain: 0, volume: -14 } },
  { id: 'marimba', name: 'マリンバ', engine: 'fm', gm: 12,
    p: { wave: 'sine', harm: 4, modIndex: 3, attack: 0.001, decay: 0.55, sustain: 0, release: 0.5, modDecay: 0.08, modSustain: 0, volume: -7 } },
  { id: 'fmbass', name: 'FMベース', engine: 'fm', gm: 38,
    p: { wave: 'sine', harm: 1, modIndex: 11, attack: 0.002, decay: 0.4, sustain: 0.4, release: 0.15, modDecay: 0.18, modSustain: 0.05, volume: -8 } },
];

export const presetById = (id) => SYNTH_PRESETS.find((p) => p.id === id) || SYNTH_PRESETS[0];

/** トラック用の音源設定を作る */
export function synthInstrument(presetId) {
  const pr = presetById(presetId);
  return { kind: 'synth', preset: pr.id, engine: pr.engine, p: { ...pr.p } };
}
export function drumInstrument(kitId = 'standard') {
  return { kind: 'drum', kit: kitId, voices: defaultDrumVoiceParams() };
}

// オフライン書き出し中は onended での破棄をしない（シミュレーション段階で切断されるため）
function scheduleDispose(node, offline) {
  if (offline) return;
  setTimeout(() => {
    try { node.dispose(); } catch { /* 既に破棄済み */ }
  }, 50);
}

// 波形の名前 → OscillatorNode の type
const basicWave = (w) => (['sine', 'triangle', 'sawtooth', 'square'].includes(w) ? w : 'sawtooth');

/** エンベロープ（アタック→ディケイ→サステイン）の、開始から tau 秒後の値 */
function envValue(tau, peak, a, d, s) {
  if (tau <= 0) return 0;
  if (tau < a) return (peak * tau) / a;
  return peak * s + (peak - peak * s) * Math.exp(-(tau - a) / Math.max(0.001, d / 3));
}

/** AudioParam に ADS を書き込む（from → peak → from+(peak-from)*s） */
function writeAds(param, t, from, peak, a, d, s) {
  param.cancelScheduledValues(t);
  param.setValueAtTime(from, t);
  param.linearRampToValueAtTime(peak, t + a);
  param.setTargetAtTime(from + (peak - from) * s, t + a, Math.max(0.001, d / 3));
}

/**
 * シンセ音源。Tone.js の PolySynth は書き出し時に発音を再利用できず重くなるため、
 * 1 音ごとに Web Audio のノード（発振器→フィルター→アンプ）を組み、鳴り終わったら捨てる。
 */
class SynthInst {
  constructor(instr, offline) {
    this.offline = offline;
    this.output = new Tone.Gain(1);
    this.ctx = this.output.context;
    this.bus = this.ctx.createGain();
    Tone.connect(this.bus, this.output);
    this.active = new Set();
    this.held = new Map();
    this.update(instr);
  }
  update(instr) {
    this.engine = instr.engine;
    this.p = { ...instr.p };
    this.level = dbToGain(this.p.volume);
  }
  _organ() {
    if (!this._organWave) {
      const parts = [1, 0.72, 0.5, 0.36, 0, 0.22, 0, 0.14];
      const real = new Float32Array(parts.length + 1);
      const imag = new Float32Array(parts.length + 1);
      parts.forEach((v, i) => (imag[i + 1] = v));
      this._organWave = this.ctx.createPeriodicWave(real, imag);
    }
    return this._organWave;
  }
  _start(midi, t, vel) {
    const p = this.p;
    const ctx = this.ctx;
    const f = midiToFreq(midi);
    const amp = ctx.createGain();
    amp.gain.value = 0;
    const v = { t, p, amp, oscs: [], nodes: [amp], peak: this.level * Math.pow(Math.max(0.02, vel), 1.2) };
    if (this.engine === 'fm') {
      const car = ctx.createOscillator();
      car.type = basicWave(p.wave);
      car.frequency.value = f;
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = f * p.harm;
      const mg = ctx.createGain();
      mg.gain.value = 0;
      mod.connect(mg);
      mg.connect(car.frequency);
      car.connect(amp);
      v.oscs.push(car, mod);
      v.nodes.push(mg);
      const depth = f * p.harm * p.modIndex * (0.45 + 0.55 * vel);
      writeAds(mg.gain, t, 0, depth, 0.002, p.modDecay, p.modSustain);
    } else {
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.Q.value = p.reso;
      const fat = p.wave.startsWith('fat');
      const n = fat ? 3 : 1;
      for (let i = 0; i < n; i++) {
        const o = ctx.createOscillator();
        if (p.wave === 'organ') o.setPeriodicWave(this._organ());
        else o.type = basicWave(fat ? p.wave.slice(3) : p.wave);
        o.frequency.value = f;
        if (fat) {
          o.detune.value = (i - 1) * p.spread;
          const g = ctx.createGain();
          g.gain.value = 0.55;
          o.connect(g);
          g.connect(filt);
          v.nodes.push(g);
        } else {
          o.connect(filt);
        }
        v.oscs.push(o);
      }
      filt.connect(amp);
      v.nodes.push(filt);
      const base = Math.min(p.cutoff, 20000);
      const peakF = Math.min(base * Math.pow(2, p.envAmt * (0.55 + 0.45 * vel)), 20000);
      if (peakF > base * 1.01) writeAds(filt.frequency, t, base, peakF, Math.min(p.attack, 1) + 0.001, p.fDecay, 0.25);
      else filt.frequency.setValueAtTime(base, t);
    }
    writeAds(amp.gain, t, 0, v.peak, p.attack, p.decay, p.sustain);
    amp.connect(this.bus);
    for (const o of v.oscs) o.start(t);
    this.active.add(v);
    if (this.active.size > 64) {
      const oldest = this.active.values().next().value;
      this._release(oldest, Math.max(t, oldest.t + 0.001), 0.02);
    }
    return v;
  }
  _release(v, tr, fast) {
    if (v.released) return;
    v.released = true;
    const p = v.p;
    const R = fast ?? Math.max(0.005, p.release);
    const tau = Math.max(0, tr - v.t);
    const cur = envValue(tau, v.peak, p.attack, p.decay, p.sustain);
    const g = v.amp.gain;
    g.cancelScheduledValues(tr);
    if (tau < p.attack) g.linearRampToValueAtTime(cur, tr);
    else g.setValueAtTime(cur, tr);
    g.setTargetAtTime(0, tr, Math.max(0.002, R / 5));
    const end = tr + R * 1.2 + 0.03;
    for (const o of v.oscs) {
      try { o.stop(end); } catch { /* noop */ }
    }
    v.oscs[0].onended = () => this._cleanup(v);
  }
  _cleanup(v) {
    if (!this.active.has(v)) return;
    this.active.delete(v);
    for (const o of v.oscs) o.disconnect();
    for (const n of v.nodes) n.disconnect();
  }
  play(midi, time, dur, vel) {
    const v = this._start(midi, time, vel);
    this._release(v, time + dur);
  }
  noteOn(midi, time, vel) {
    const prev = this.held.get(midi);
    if (prev) this._release(prev, time, 0.02);
    this.held.set(midi, this._start(midi, time, vel));
  }
  noteOff(midi, time) {
    const v = this.held.get(midi);
    if (!v) return;
    this.held.delete(midi);
    this._release(v, Math.max(time, v.t + 0.005));
  }
  dispose() {
    for (const v of [...this.active]) {
      for (const o of v.oscs) {
        try { o.stop(); } catch { /* noop */ }
      }
      this._cleanup(v);
    }
    this.bus.disconnect();
    this.output.dispose();
  }
}

// ドラムサンプルのキャッシュ（同じ設定なら再合成しない）
const drumCache = new Map();
function drumBuffer(kit, key, vp, context) {
  const sr = context.sampleRate;
  const ck = `${kit.id}|${key}|${vp.tune}|${vp.decay}|${sr}`;
  let b = drumCache.get(ck);
  if (b) {
    drumCache.delete(ck);
    drumCache.set(ck, b);
    return b;
  }
  const data = synthDrum(key, kit, vp, sr);
  const ab = context.createBuffer(1, data.length, sr);
  ab.copyToChannel(data, 0);
  b = new Tone.ToneAudioBuffer(ab);
  drumCache.set(ck, b);
  if (drumCache.size > 48) drumCache.delete(drumCache.keys().next().value);
  return b;
}

class DrumInst {
  constructor(instr, offline) {
    this.offline = offline;
    this.output = new Tone.Gain(1);
    this.gains = {};
    this.buffers = {};
    this.open = [];
    for (const v of DRUM_VOICES) this.gains[v.key] = new Tone.Gain(1).connect(this.output);
    this.update(instr);
  }
  update(instr) {
    const kit = kitById(instr.kit);
    for (const v of DRUM_VOICES) {
      const vp = instr.voices?.[v.key] || { level: 0, tune: 0, decay: 1 };
      this.gains[v.key].gain.value = dbToGain(vp.level);
      this.buffers[v.key] = drumBuffer(kit, v.key, vp, this.output.context);
    }
  }
  play(midi, time, dur, vel) {
    const key = DRUM_MAP.get(midi);
    if (!key) return;
    if (key === 'chh') this.choke(time);
    const src = new Tone.ToneBufferSource({ url: this.buffers[key], fadeOut: 0.004 });
    src.connect(this.gains[key]);
    src.start(time, 0, undefined, Math.pow(Math.max(0.05, vel), 1.3));
    if (key === 'ohh') this.open.push({ src, t: time });
    src.onended = () => {
      this.open = this.open.filter((o) => o.src !== src);
      scheduleDispose(src, this.offline);
    };
  }
  /** クローズドHHが鳴ったらオープンHHを止める */
  choke(time) {
    for (const o of this.open) {
      if (o.t < time) {
        try { o.src.stop(time); } catch { /* 既に停止 */ }
      }
    }
  }
  noteOn(midi, time, vel) { this.play(midi, time, 0.1, vel); }
  noteOff() {}
  dispose() {
    for (const g of Object.values(this.gains)) g.dispose();
    this.output.dispose();
  }
}

export function createInstrument(track, offline = false) {
  if (track.type === 'synth') return new SynthInst(track.instrument, offline);
  if (track.type === 'drum') return new DrumInst(track.instrument, offline);
  return null;
}

export const instrumentSignature = (track) =>
  track.type === 'synth' ? 'synth:' + track.instrument.engine : track.type;

export { scheduleDispose };
