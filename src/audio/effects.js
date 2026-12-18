// エフェクト：Tone.js のエフェクトを「パラメータ定義＋生成＋更新」の形に包む
import * as Tone from 'tone';
import { dbToGain, debounce } from '../core/util.js';

export const DIVISIONS = [
  [0.25, '1/16'],
  [1 / 3, '3連1/8'],
  [0.5, '1/8'],
  [0.75, '付点1/8'],
  [2 / 3, '3連1/4'],
  [1, '1/4'],
  [1.5, '付点1/4'],
  [2, '1/2'],
];

const WET = { key: 'wet', label: 'ミックス', min: 0, max: 1, unit: '%' };

/** エフェクトの種類。params はつまみ、rebuild は変更時に作り直す値 */
export const FX_TYPES = {
  eq: {
    name: 'EQ',
    params: [
      { key: 'low', label: 'ロー', min: -24, max: 12, unit: 'dB' },
      { key: 'mid', label: 'ミッド', min: -24, max: 12, unit: 'dB' },
      { key: 'high', label: 'ハイ', min: -24, max: 12, unit: 'dB' },
      { key: 'lowFreq', label: 'ロー境界', min: 60, max: 1000, unit: 'Hz', curve: 'log' },
      { key: 'highFreq', label: 'ハイ境界', min: 1000, max: 12000, unit: 'Hz', curve: 'log' },
    ],
    defaults: { low: 0, mid: 0, high: 0, lowFreq: 300, highFreq: 3000 },
    create: (p) => new Tone.EQ3({ low: p.low, mid: p.mid, high: p.high, lowFrequency: p.lowFreq, highFrequency: p.highFreq }),
    apply: (n, p) => {
      n.low.value = p.low;
      n.mid.value = p.mid;
      n.high.value = p.high;
      n.lowFrequency.value = p.lowFreq;
      n.highFrequency.value = p.highFreq;
    },
  },
  comp: {
    name: 'コンプレッサー',
    params: [
      { key: 'threshold', label: 'スレッショルド', min: -60, max: 0, unit: 'dB' },
      { key: 'ratio', label: 'レシオ', min: 1, max: 20, curve: 'log' },
      { key: 'attack', label: 'アタック', min: 0.001, max: 0.3, unit: 's', curve: 'log' },
      { key: 'release', label: 'リリース', min: 0.02, max: 1, unit: 's', curve: 'log' },
      { key: 'makeup', label: 'メイクアップ', min: 0, max: 24, unit: 'dB' },
    ],
    defaults: { threshold: -20, ratio: 4, attack: 0.01, release: 0.2, makeup: 3 },
    create: (p) => {
      const c = new Tone.Compressor({ threshold: p.threshold, ratio: p.ratio, attack: p.attack, release: p.release, knee: 6 });
      const g = new Tone.Gain(dbToGain(p.makeup));
      c.connect(g);
      return { input: c, output: g, parts: [c, g] };
    },
    apply: (n, p) => {
      const [c, g] = n.parts;
      c.threshold.value = p.threshold;
      c.ratio.value = p.ratio;
      c.attack.value = p.attack;
      c.release.value = p.release;
      g.gain.value = dbToGain(p.makeup);
    },
  },
  reverb: {
    name: 'リバーブ',
    params: [
      { key: 'decay', label: '残響時間', min: 0.3, max: 10, unit: 's', curve: 'log' },
      { key: 'preDelay', label: 'プリディレイ', min: 0.001, max: 0.2, unit: 's', curve: 'log' },
      WET,
    ],
    defaults: { decay: 2.4, preDelay: 0.02, wet: 0.3 },
    create: (p) => {
      const r = new Tone.Reverb({ decay: p.decay, preDelay: p.preDelay, wet: p.wet });
      // 残響時間の変更は IR の再計算が必要なので間引く
      r._kanadeRegen = debounce((d, pd) => {
        if (r.disposed) return;
        r.decay = d;
        r.preDelay = pd;
      }, 160);
      return r;
    },
    apply: (n, p) => {
      n.wet.value = p.wet;
      if (Math.abs(n.decay - p.decay) > 1e-3 || Math.abs(n.preDelay - p.preDelay) > 1e-4) n._kanadeRegen(p.decay, p.preDelay);
    },
    ready: (n) => n.ready,
  },
  delay: {
    name: 'ディレイ',
    params: [
      { key: 'div', label: 'タイム', type: 'enum', options: DIVISIONS },
      { key: 'feedback', label: 'フィードバック', min: 0, max: 0.9, unit: '%' },
      { key: 'mode', label: 'モード', type: 'enum', options: [['mono', 'ステレオ'], ['pingpong', 'ピンポン']] },
      WET,
    ],
    rebuild: ['mode'],
    defaults: { div: 0.75, feedback: 0.35, mode: 'pingpong', wet: 0.25 },
    create: (p, bpm) => {
      const time = (p.div * 60) / bpm;
      const opt = { delayTime: time, feedback: p.feedback, wet: p.wet, maxDelay: 4 };
      return p.mode === 'pingpong' ? new Tone.PingPongDelay(opt) : new Tone.FeedbackDelay(opt);
    },
    apply: (n, p, bpm) => {
      n.delayTime.rampTo((p.div * 60) / bpm, 0.05);
      n.feedback.value = p.feedback;
      n.wet.value = p.wet;
    },
  },
  chorus: {
    name: 'コーラス',
    params: [
      { key: 'rate', label: '速さ', min: 0.1, max: 8, unit: 'Hz', curve: 'log' },
      { key: 'depth', label: '深さ', min: 0, max: 1, unit: '%' },
      { key: 'delay', label: 'ディレイ', min: 2, max: 20, unit: 'ms' },
      WET,
    ],
    defaults: { rate: 1.2, depth: 0.6, delay: 3.5, wet: 0.45 },
    create: (p) => new Tone.Chorus({ frequency: p.rate, depth: p.depth, delayTime: p.delay, wet: p.wet, spread: 180 }).start(),
    apply: (n, p) => {
      n.frequency.value = p.rate;
      n.depth = p.depth;
      n.delayTime = p.delay;
      n.wet.value = p.wet;
    },
  },
  dist: {
    name: 'ディストーション',
    params: [
      { key: 'amount', label: '歪み', min: 0, max: 1, unit: '%' },
      { key: 'tone', label: 'トーン', min: 500, max: 16000, unit: 'Hz', curve: 'log' },
      WET,
    ],
    defaults: { amount: 0.35, tone: 6000, wet: 1 },
    create: (p) => {
      const d = new Tone.Distortion({ distortion: p.amount, oversample: '2x', wet: p.wet });
      const f = new Tone.Filter({ type: 'lowpass', frequency: p.tone, Q: 0.5 });
      d.connect(f);
      return { input: d, output: f, parts: [d, f] };
    },
    apply: (n, p) => {
      const [d, f] = n.parts;
      d.distortion = p.amount;
      d.wet.value = p.wet;
      f.frequency.value = p.tone;
    },
  },
  filter: {
    name: 'フィルター',
    params: [
      { key: 'type', label: 'タイプ', type: 'enum', options: [['lowpass', 'ローパス'], ['highpass', 'ハイパス'], ['bandpass', 'バンドパス'], ['notch', 'ノッチ']] },
      { key: 'cutoff', label: 'カットオフ', min: 20, max: 20000, unit: 'Hz', curve: 'log' },
      { key: 'q', label: 'レゾナンス', min: 0.1, max: 18, curve: 'log' },
    ],
    defaults: { type: 'lowpass', cutoff: 2400, q: 1 },
    create: (p) => new Tone.Filter({ type: p.type, frequency: p.cutoff, Q: p.q, rolloff: -24 }),
    apply: (n, p) => {
      n.type = p.type;
      n.frequency.rampTo(p.cutoff, 0.03);
      n.Q.value = p.q;
    },
  },
  phaser: {
    name: 'フェイザー',
    params: [
      { key: 'rate', label: '速さ', min: 0.05, max: 8, unit: 'Hz', curve: 'log' },
      { key: 'octaves', label: '幅', min: 0.5, max: 6, unit: 'oct' },
      { key: 'base', label: '基準周波数', min: 100, max: 2000, unit: 'Hz', curve: 'log' },
      WET,
    ],
    defaults: { rate: 0.4, octaves: 3, base: 350, wet: 0.5 },
    create: (p) => new Tone.Phaser({ frequency: p.rate, octaves: p.octaves, baseFrequency: p.base, wet: p.wet }),
    apply: (n, p) => {
      n.frequency.value = p.rate;
      n.octaves = p.octaves;
      n.baseFrequency = p.base;
      n.wet.value = p.wet;
    },
  },
  autopan: {
    name: 'オートパン',
    params: [
      { key: 'rate', label: '速さ', min: 0.05, max: 10, unit: 'Hz', curve: 'log' },
      { key: 'depth', label: '深さ', min: 0, max: 1, unit: '%' },
    ],
    defaults: { rate: 0.5, depth: 0.7 },
    create: (p) => new Tone.AutoPanner({ frequency: p.rate, depth: p.depth }).start(),
    apply: (n, p) => {
      n.frequency.value = p.rate;
      n.depth.value = p.depth;
    },
  },
  widener: {
    name: 'ステレオ幅',
    params: [{ key: 'width', label: '広がり', min: 0, max: 1, unit: '%' }],
    defaults: { width: 0.65 },
    create: (p) => new Tone.StereoWidener({ width: p.width }),
    apply: (n, p) => {
      n.width.value = p.width;
    },
  },
  lofi: {
    name: 'ローファイ',
    params: [
      { key: 'bits', label: 'ビット', min: 2, max: 16, step: 1 },
      { key: 'tone', label: 'トーン', min: 800, max: 16000, unit: 'Hz', curve: 'log' },
      WET,
    ],
    defaults: { bits: 8, tone: 5000, wet: 1 },
    create: (p) => {
      const input = new Tone.Gain(1);
      const dry = new Tone.Gain(1 - p.wet);
      const shaper = new Tone.WaveShaper(crushCurve(p.bits), 4096);
      const wet = new Tone.Gain(p.wet);
      const f = new Tone.Filter({ type: 'lowpass', frequency: p.tone, Q: 0.4 });
      const out = new Tone.Gain(1);
      input.connect(dry);
      input.connect(shaper);
      shaper.connect(f);
      f.connect(wet);
      dry.connect(out);
      wet.connect(out);
      const n = { input, output: out, parts: [input, dry, shaper, wet, f, out], bits: p.bits };
      return n;
    },
    apply: (n, p) => {
      const [, dry, shaper, wet, f] = n.parts;
      if (n.bits !== p.bits) {
        shaper.setMap(crushCurve(p.bits));
        n.bits = p.bits;
      }
      dry.gain.value = 1 - p.wet;
      wet.gain.value = p.wet;
      f.frequency.value = p.tone;
    },
  },
};

function crushCurve(bits) {
  const steps = Math.pow(2, Math.round(bits) - 1);
  return (x) => Math.round(x * steps) / steps;
}

export const FX_ORDER = ['eq', 'comp', 'reverb', 'delay', 'chorus', 'dist', 'filter', 'phaser', 'autopan', 'widener', 'lofi'];

export function fxDefaults(type) {
  return { ...FX_TYPES[type].defaults };
}

/** 作り直しが必要かどうかを判定するためのキー */
export function fxRebuildKey(fx) {
  const def = FX_TYPES[fx.type];
  return fx.type + ':' + (def?.rebuild || []).map((k) => fx.p[k]).join(',');
}

/** プロジェクトのエフェクト設定から Tone のノード群を作る */
export function createFx(fx, bpm) {
  const def = FX_TYPES[fx.type];
  const made = def.create(fx.p, bpm);
  const isWrap = made && made.input && made.output && made.parts;
  const node = isWrap ? made : { input: made, output: made, parts: [made], main: made };
  return {
    id: fx.id,
    type: fx.type,
    key: fxRebuildKey(fx),
    on: fx.on,
    input: node.input,
    output: node.output,
    apply(p, bpmNow) {
      def.apply(isWrap ? node : made, p, bpmNow);
    },
    ready() {
      return def.ready ? def.ready(made) : Promise.resolve();
    },
    dispose() {
      for (const part of node.parts) {
        try { part.dispose(); } catch { /* noop */ }
      }
    },
  };
}
