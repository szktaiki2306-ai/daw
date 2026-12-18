// ドラム音を数式（DSP）で合成してサンプルを作る。
// 同じパラメータなら同じ音になるので、書き出しでもリアルタイムでも結果が一致する。
import { mulberry32 } from '../core/util.js';

/** ドラムの各パート。midi は GM ドラムの標準ノート番号、alias は同じパートで鳴らす番号 */
export const DRUM_VOICES = [
  { key: 'kick', name: 'キック', midi: 36, alias: [35] },
  { key: 'snare', name: 'スネア', midi: 38, alias: [40, 37] },
  { key: 'clap', name: 'クラップ', midi: 39, alias: [] },
  { key: 'chh', name: 'ハイハット', midi: 42, alias: [44] },
  { key: 'ohh', name: 'オープンHH', midi: 46, alias: [] },
  { key: 'ltom', name: 'ロータム', midi: 45, alias: [41, 43] },
  { key: 'htom', name: 'ハイタム', midi: 50, alias: [47, 48] },
  { key: 'crash', name: 'シンバル', midi: 49, alias: [57, 51, 52, 53, 55, 59] },
];

export const DRUM_MAP = (() => {
  const m = new Map();
  for (const v of DRUM_VOICES) {
    m.set(v.midi, v.key);
    for (const a of v.alias) m.set(a, v.key);
  }
  return m;
})();

/** キット（音色の傾向）。各値は合成パラメータの基準値 */
export const DRUM_KITS = [
  {
    id: 'standard', name: 'スタンダード',
    kick: { freq: 52, sweep: 4.2, pdec: 0.035, t60: 0.55, click: 0.55, drive: 0.35 },
    snare: { tone: 0.55, f1: 185, f2: 330, t60tone: 0.16, t60noise: 0.26, hp: 1400, lp: 9500 },
    clap: { bp: 1150, q: 1.1, t60: 0.3 },
    hat: { base: 1.0, hp: 7200, metal: 0.6, t60c: 0.07, t60o: 0.5 },
    tom: { low: 98, high: 147, t60: 0.6 },
    crash: { t60: 1.8, hp: 4200, metal: 0.5 },
    lofi: 0,
  },
  {
    id: 'tr808', name: '808風',
    kick: { freq: 46, sweep: 3.2, pdec: 0.05, t60: 1.5, click: 0.2, drive: 0.15 },
    snare: { tone: 0.75, f1: 238, f2: 476, t60tone: 0.13, t60noise: 0.2, hp: 1800, lp: 8000 },
    clap: { bp: 1000, q: 0.9, t60: 0.36 },
    hat: { base: 1.0, hp: 7800, metal: 1.0, t60c: 0.055, t60o: 0.62 },
    tom: { low: 90, high: 140, t60: 0.85 },
    crash: { t60: 2.2, hp: 5200, metal: 0.9 },
    lofi: 0,
  },
  {
    id: 'electro', name: 'エレクトロ',
    kick: { freq: 56, sweep: 6, pdec: 0.025, t60: 0.42, click: 1.0, drive: 0.75 },
    snare: { tone: 0.4, f1: 200, f2: 380, t60tone: 0.09, t60noise: 0.2, hp: 2200, lp: 12000 },
    clap: { bp: 1500, q: 1.4, t60: 0.22 },
    hat: { base: 1.15, hp: 8500, metal: 0.8, t60c: 0.045, t60o: 0.35 },
    tom: { low: 110, high: 165, t60: 0.45 },
    crash: { t60: 1.4, hp: 5500, metal: 0.7 },
    lofi: 0,
  },
  {
    id: 'lofi', name: 'ローファイ',
    kick: { freq: 50, sweep: 3.5, pdec: 0.04, t60: 0.5, click: 0.3, drive: 0.55 },
    snare: { tone: 0.5, f1: 175, f2: 310, t60tone: 0.14, t60noise: 0.24, hp: 1100, lp: 4800 },
    clap: { bp: 950, q: 1.0, t60: 0.26 },
    hat: { base: 0.9, hp: 5600, metal: 0.4, t60c: 0.06, t60o: 0.4 },
    tom: { low: 95, high: 140, t60: 0.55 },
    crash: { t60: 1.3, hp: 3500, metal: 0.4 },
    lofi: 1,
  },
];

export const kitById = (id) => DRUM_KITS.find((k) => k.id === id) || DRUM_KITS[0];

/** 各パートのユーザー調整値の初期値 */
export function defaultDrumVoiceParams() {
  const o = {};
  const lv = { kick: -1, snare: -3, clap: -5, chh: -9, ohh: -10, ltom: -4, htom: -4, crash: -11 };
  for (const v of DRUM_VOICES) o[v.key] = { level: lv[v.key] ?? -3, tune: 0, decay: 1 };
  return o;
}

// ---------------------------------------------------------------- DSP 部品

const TAU = Math.PI * 2;
const t60k = (t60) => 6.907755 / Math.max(0.005, t60); // exp(-k t) が t60 秒で -60dB

/** RBJ の双二次フィルタを配列にかける */
function biquad(x, sr, type, freq, q = 0.707) {
  const f = Math.min(freq, sr * 0.45);
  const w0 = (TAU * f) / sr;
  const cs = Math.cos(w0);
  const al = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
  else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; }
  else { b0 = al; b1 = 0; b2 = -al; } // bp
  const a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  b0 /= a0; b1 /= a0; b2 /= a0;
  const A1 = a1 / a0, A2 = a2 / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = b0 * xi + b1 * x1 + b2 * x2 - A1 * y1 - A2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = y;
    x[i] = y;
  }
  return x;
}

function noise(n, seed) {
  const r = mulberry32(seed);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = r() * 2 - 1;
  return x;
}

/** 808 風の金属音：非整数比の矩形波 6 本 */
function metal(n, sr, scale) {
  const fr = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0].map((f) => f * scale);
  const x = new Float32Array(n);
  const ph = new Float64Array(6);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < 6; k++) {
      ph[k] += fr[k] / sr;
      s += ph[k] % 1 < 0.5 ? 1 : -1;
    }
    x[i] = s / 6;
  }
  return x;
}

function fadeTail(x, sr, ms = 6) {
  const n = Math.min(x.length, Math.floor((sr * ms) / 1000));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
}

function normalizePeak(x, peak = 0.9) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) {
    const g = peak / m;
    for (let i = 0; i < x.length; i++) x[i] *= g;
  }
  return x;
}

function lofi(x, sr, amount) {
  if (!amount) return x;
  // 簡易ビット落とし＋サンプルホールド
  const hold = Math.max(1, Math.round(sr / 14000));
  const steps = 48;
  let held = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % hold === 0) held = Math.round(x[i] * steps) / steps;
    x[i] = held;
  }
  return biquad(x, sr, 'lp', 7000, 0.6);
}

// ---------------------------------------------------------------- 各パート

function kick(sr, k, tune, dmul) {
  const t60 = k.t60 * dmul;
  const n = Math.ceil(sr * (t60 + 0.02));
  const x = new Float32Array(n);
  const f0 = k.freq * Math.pow(2, tune / 12);
  const ka = t60k(t60);
  const clickN = noise(Math.ceil(sr * 0.006), 11);
  biquad(clickN, sr, 'hp', 2500, 0.7);
  let ph = 0;
  const drive = 1 + k.drive * 4;
  const dn = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = f0 * (1 + k.sweep * Math.exp(-t / k.pdec));
    ph += (TAU * f) / sr;
    const env = Math.exp(-ka * t) * Math.min(1, t / 0.0008);
    let s = Math.sin(ph) * env;
    if (i < clickN.length) s += clickN[i] * k.click * 0.35 * (1 - i / clickN.length);
    x[i] = Math.tanh(s * drive) / dn;
  }
  return x;
}

function snare(sr, s, tune, dmul) {
  const t60n = s.t60noise * dmul;
  const n = Math.ceil(sr * (t60n + 0.02));
  const p = Math.pow(2, tune / 12);
  const nz = noise(n, 23);
  biquad(nz, sr, 'hp', s.hp, 0.7);
  biquad(nz, sr, 'lp', s.lp, 0.7);
  const x = new Float32Array(n);
  const kn = t60k(t60n), kt = t60k(s.t60tone * dmul);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const bend = 1 + 0.25 * Math.exp(-t / 0.015);
    p1 += (TAU * s.f1 * p * bend) / sr;
    p2 += (TAU * s.f2 * p * bend) / sr;
    const tone = (Math.sin(p1) * 0.65 + Math.sin(p2) * 0.35) * Math.exp(-kt * t);
    const atk = Math.min(1, t / 0.0006);
    x[i] = (tone * s.tone + nz[i] * 1.1 * Math.exp(-kn * t)) * atk;
  }
  return x;
}

function clap(sr, c, tune, dmul) {
  const t60 = c.t60 * dmul;
  const n = Math.ceil(sr * (t60 + 0.05));
  const nz = noise(n, 37);
  biquad(nz, sr, 'bp', c.bp * Math.pow(2, tune / 12), c.q);
  const x = new Float32Array(n);
  const kt = t60k(t60);
  const kb = t60k(0.012);
  const bursts = [0, 0.011, 0.022];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let env = 0;
    for (const b of bursts) if (t >= b) env = Math.max(env, Math.exp(-kb * (t - b)));
    if (t >= 0.031) env = Math.max(env, 0.85 * Math.exp(-kt * (t - 0.031)));
    x[i] = nz[i] * env * 2.2;
  }
  return x;
}

function hat(sr, h, tune, dmul, open) {
  const t60 = (open ? h.t60o : h.t60c) * dmul;
  const n = Math.ceil(sr * (t60 + 0.01));
  const sc = h.base * Math.pow(2, tune / 12);
  const m = metal(n, sr, sc * 1.6);
  const nz = noise(n, open ? 51 : 47);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = m[i] * h.metal + nz[i] * (1 - h.metal * 0.5);
  biquad(x, sr, 'hp', h.hp * Math.min(1.4, sc), 0.8);
  biquad(x, sr, 'hp', h.hp * 0.9 * Math.min(1.4, sc), 0.6);
  const k = t60k(t60);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    x[i] *= Math.exp(-k * t) * Math.min(1, t / 0.0005) * 2.5;
  }
  return x;
}

function tom(sr, tm, which, tune, dmul) {
  const t60 = tm.t60 * dmul;
  const n = Math.ceil(sr * (t60 + 0.02));
  const f0 = (which === 'low' ? tm.low : tm.high) * Math.pow(2, tune / 12);
  const x = new Float32Array(n);
  const k = t60k(t60);
  const nz = noise(n, which === 'low' ? 61 : 67);
  biquad(nz, sr, 'bp', f0 * 4, 1.2);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = f0 * (1 + 0.55 * Math.exp(-t / 0.05));
    ph += (TAU * f) / sr;
    x[i] = (Math.sin(ph) + nz[i] * 0.25 * Math.exp(-t / 0.02)) * Math.exp(-k * t) * Math.min(1, t / 0.0008);
  }
  return x;
}

function crash(sr, c, tune, dmul) {
  const t60 = c.t60 * dmul;
  const n = Math.ceil(sr * (t60 + 0.02));
  const sc = Math.pow(2, tune / 12);
  const m = metal(n, sr, 2.2 * sc);
  const nz = noise(n, 71);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = m[i] * c.metal + nz[i];
  biquad(x, sr, 'hp', c.hp * sc, 0.7);
  biquad(x, sr, 'lp', 14000, 0.5);
  const k = t60k(t60);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    x[i] *= Math.exp(-k * t) * Math.min(1, t / 0.002) * (1 + 0.6 * Math.exp(-t / 0.04));
  }
  return x;
}

/**
 * 1 パート分のサンプル（Float32Array）を合成する。
 * @param {string} voice パートのキー
 * @param {object} kit DRUM_KITS の要素
 * @param {{tune:number, decay:number}} vp ユーザー調整値
 */
export function synthDrum(voice, kit, vp, sr) {
  const tune = vp?.tune || 0;
  const dm = vp?.decay || 1;
  let x;
  switch (voice) {
    case 'kick': x = kick(sr, kit.kick, tune, dm); break;
    case 'snare': x = snare(sr, kit.snare, tune, dm); break;
    case 'clap': x = clap(sr, kit.clap, tune, dm); break;
    case 'chh': x = hat(sr, kit.hat, tune, dm, false); break;
    case 'ohh': x = hat(sr, kit.hat, tune, dm, true); break;
    case 'ltom': x = tom(sr, kit.tom, 'low', tune, dm); break;
    case 'htom': x = tom(sr, kit.tom, 'high', tune, dm); break;
    case 'crash': x = crash(sr, kit.crash, tune, dm); break;
    default: x = new Float32Array(16);
  }
  lofi(x, sr, kit.lofi);
  normalizePeak(x, voice === 'chh' || voice === 'ohh' || voice === 'crash' ? 0.55 : 0.9);
  fadeTail(x, sr);
  return x;
}

/** メトロノームのクリック音 */
export function synthClick(sr, accent) {
  const n = Math.ceil(sr * 0.05);
  const x = new Float32Array(n);
  const f = accent ? 1760 : 1175;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    x[i] = Math.sin(TAU * f * t) * Math.exp(-t * 90) * (accent ? 0.9 : 0.6);
  }
  return x;
}

/** デモ用の「ライザー」効果音（上昇するノイズ）。秒数を指定 */
export function synthRiser(sr, seconds) {
  const n = Math.ceil(sr * seconds);
  const L = noise(n, 91);
  const R = noise(n, 97);
  // 時間とともに上がるバンドパスを、ブロックごとに係数を変えて近似
  const out = [new Float32Array(n), new Float32Array(n)];
  const block = 256;
  const st = [[0, 0, 0, 0], [0, 0, 0, 0]];
  for (let b = 0; b < n; b += block) {
    const t = b / n;
    const f = 300 * Math.pow(30, t);
    const w0 = (TAU * Math.min(f, sr * 0.45)) / sr;
    const cs = Math.cos(w0), al = Math.sin(w0) / (2 * 2.5);
    const a0 = 1 + al;
    const b0 = al / a0, b2 = -al / a0, A1 = (-2 * cs) / a0, A2 = (1 - al) / a0;
    for (let c = 0; c < 2; c++) {
      const src = c ? R : L;
      const s = st[c];
      for (let i = b; i < Math.min(n, b + block); i++) {
        const xi = src[i];
        const y = b0 * xi + b2 * s[1] - A1 * s[2] - A2 * s[3];
        s[1] = s[0]; s[0] = xi; s[3] = s[2]; s[2] = y;
        const tt = i / n;
        out[c][i] = y * (0.15 + 2.6 * tt * tt) * (tt > 0.97 ? (1 - tt) / 0.03 : 1);
      }
    }
  }
  normalizePeak(out[0], 0.7);
  normalizePeak(out[1], 0.7);
  return out;
}
