// 小さな共通ユーティリティ（時間・音名・数値の変換など）

export const uid = (prefix = '') => prefix + Math.random().toString(36).slice(2, 10);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const deepClone = (o) => JSON.parse(JSON.stringify(o));

export const dbToGain = (db) => (db <= -70 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g) => (g <= 0.0000001 ? -Infinity : 20 * Math.log10(g));

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** MIDI 60 = C4 */
export const noteName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const isBlackKey = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

/** 1小節の長さ（四分音符単位） */
export const barLength = (ts) => (ts[0] * 4) / ts[1];
/** 拍の単位（四分音符単位）。6/8 なら 0.5 */
export const beatUnit = (ts) => 4 / ts[1];

/** 位置を「小節.拍.16分」で表示 */
export function fmtPos(beat, ts) {
  const bl = barLength(ts);
  const bu = beatUnit(ts);
  const b = Math.max(0, beat + 1e-7);
  const bar = Math.floor(b / bl);
  const inBar = b - bar * bl;
  const beatIdx = Math.floor(inBar / bu);
  const sub = Math.floor((inBar - beatIdx * bu) / 0.25);
  return `${bar + 1}.${beatIdx + 1}.${sub + 1}`;
}

/** 秒を m:ss.t で表示 */
export function fmtTime(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
}

export function debounce(fn, ms) {
  let t = 0;
  const d = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  d.flush = (...args) => {
    clearTimeout(t);
    fn(...args);
  };
  return d;
}

/** 決定的な乱数（ドラムのノイズ生成用） */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** パラメータ表示用のフォーマッタ */
export function fmtParam(v, unit) {
  if (unit === 'Hz') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + 'k' : Math.round(v) + '';
  if (unit === 's') return v >= 1 ? v.toFixed(2) + 's' : Math.round(v * 1000) + 'ms';
  if (unit === 'ms') return v.toFixed(1) + 'ms';
  if (unit === 'dB') return (v > 0 ? '+' : '') + v.toFixed(1);
  if (unit === '%') return Math.round(v * 100) + '%';
  if (unit === 'pan') return Math.abs(v) < 0.005 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100);
  if (unit === 'st') return (v > 0 ? '+' : '') + Math.round(v);
  if (unit === 'x') return '×' + v.toFixed(2);
  if (unit === 'oct') return v.toFixed(1);
  if (unit === 'ct') return Math.round(v) + 'ct';
  if (Math.abs(v) >= 100) return Math.round(v) + '';
  return (Math.round(v * 100) / 100).toString();
}

export function bytesToBase64(u8) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}

export function base64ToBytes(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

export const isTypingTarget = (el) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
