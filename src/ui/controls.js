// つまみ・フェーダー・メーター
import { h } from './dom.js';
import { clamp, fmtParam } from '../core/util.js';

/** パラメータ定義（min/max/curve/step）と 0〜1 の位置の相互変換 */
export function toNorm(def, v) {
  if (def.curve === 'log' && def.min > 0) return clamp(Math.log(v / def.min) / Math.log(def.max / def.min), 0, 1);
  return clamp((v - def.min) / (def.max - def.min), 0, 1);
}
export function fromNorm(def, n) {
  n = clamp(n, 0, 1);
  let v = def.curve === 'log' && def.min > 0 ? def.min * Math.pow(def.max / def.min, n) : def.min + n * (def.max - def.min);
  if (def.step) v = Math.round(v / def.step) * def.step;
  else {
    // 表示に意味のない桁を落とす
    const mag = Math.max(Math.abs(v), 1e-9);
    const q = mag >= 100 ? 1 : mag >= 10 ? 0.1 : mag >= 1 ? 0.01 : 0.001;
    v = Math.round(v / q) * q;
  }
  return clamp(v, def.min, def.max);
}

const A0 = (135 * Math.PI) / 180;
const SWEEP = (270 * Math.PI) / 180;
const arcPath = (n0, n1, r) => {
  const a0 = A0 + SWEEP * n0, a1 = A0 + SWEEP * n1;
  const x0 = 21 + r * Math.cos(a0), y0 = 21 + r * Math.sin(a0);
  const x1 = 21 + r * Math.cos(a1), y1 = 21 + r * Math.sin(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

/**
 * つまみ。上下ドラッグ・ホイール（フォーカス中）・矢印キーで動かし、ダブルクリックで初期値。
 * def: {label,min,max,unit,curve,step}, value, dflt, color
 * on: { start(), input(v), end() }
 */
export function knob(def, value, { dflt, color, on = {}, small = false } = {}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 42 42');
  svg.innerHTML = `<path class="trk" d="${arcPath(0, 1, 16)}"/><path class="val"/><circle class="cap" cx="21" cy="21" r="11"/><line class="ptr" x1="21" y1="21" x2="21" y2="12"/>`;
  const valPath = svg.querySelector('.val');
  const ptr = svg.querySelector('.ptr');
  const vEl = h('span', { class: 'v' });
  const el = h('div', {
    class: 'knob' + (small ? ' sm' : ''),
    tabindex: 0,
    role: 'slider',
    'aria-label': def.label,
    'aria-valuemin': def.min,
    'aria-valuemax': def.max,
    title: def.label + '（ドラッグで調整・ダブルクリックで初期値）',
    style: color ? { '--kc': color } : null,
  }, svg, h('span', { class: 'lbl', text: def.label }), vEl);
  let v = value;
  const bipolar = def.min < 0 && def.max > 0;
  const draw = () => {
    const n = toNorm(def, v);
    const n0 = bipolar ? toNorm(def, 0) : 0;
    valPath.setAttribute('d', Math.abs(n - n0) < 0.004 ? '' : arcPath(Math.min(n0, n), Math.max(n0, n), 16));
    const a = A0 + SWEEP * n;
    ptr.setAttribute('x2', (21 + 8.5 * Math.cos(a)).toFixed(2));
    ptr.setAttribute('y2', (21 + 8.5 * Math.sin(a)).toFixed(2));
    vEl.textContent = (def.fmt || fmtParam)(v, def.unit);
    el.setAttribute('aria-valuenow', v);
    el.setAttribute('aria-valuetext', vEl.textContent);
  };
  const set = (nv, emit = true) => {
    nv = clamp(nv, def.min, def.max);
    if (nv === v) return;
    v = nv;
    draw();
    if (emit) on.input?.(v);
  };
  draw();

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    const y0 = e.clientY;
    const n0 = toNorm(def, v);
    let started = false;
    el.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      const dy = y0 - ev.clientY;
      if (!started) {
        if (Math.abs(dy) < 2) return;
        started = true;
        on.start?.();
      }
      const range = ev.shiftKey ? 900 : e.pointerType === 'touch' ? 260 : 180;
      set(fromNorm(def, n0 + dy / range));
    };
    const end = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (started) on.end?.();
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
  el.addEventListener('dblclick', () => {
    if (dflt === undefined) return;
    on.start?.();
    set(dflt);
    on.end?.();
  });
  let wheelT = 0;
  const bump = (dn) => {
    if (!wheelT) on.start?.();
    clearTimeout(wheelT);
    set(fromNorm(def, toNorm(def, v) + dn));
    wheelT = setTimeout(() => {
      wheelT = 0;
      on.end?.();
    }, 500);
  };
  el.addEventListener('wheel', (e) => {
    if (document.activeElement !== el) return;
    e.preventDefault();
    bump(-Math.sign(e.deltaY) * (e.shiftKey ? 0.004 : 0.02));
  }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const step = def.step ? def.step / (def.max - def.min) : 0.01;
    const k = e.key;
    let dn = 0;
    if (k === 'ArrowUp' || k === 'ArrowRight') dn = e.shiftKey ? 0.1 : step;
    else if (k === 'ArrowDown' || k === 'ArrowLeft') dn = -(e.shiftKey ? 0.1 : step);
    else if (k === 'Home') dn = -1;
    else if (k === 'End') dn = 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    bump(dn);
  });
  el.setValue = (nv) => set(nv, false);
  return el;
}

/** 選択式のパラメータ（波形・モードなど） */
export function pick(def, value, onPick) {
  const sel = h('select', { 'aria-label': def.label },
    def.options.map(([val, name]) => h('option', { value: String(val), selected: String(val) === String(value), text: name })));
  sel.addEventListener('change', () => {
    const raw = sel.value;
    const opt = def.options.find(([val]) => String(val) === raw);
    onPick(opt ? opt[0] : raw);
  });
  return h('label', { class: 'pick' }, h('span', { text: def.label }), sel);
}

// ---------------------------------------------------------------- フェーダー
export const FADER_MIN = -60;
export const FADER_MAX = 6;
const law = (db) => Math.pow(Math.pow(10, db / 20), 0.25);
const LAW_MAX = law(FADER_MAX);
const LAW_MIN = law(FADER_MIN);
export const faderPos = (db) => clamp((law(clamp(db, FADER_MIN, FADER_MAX)) - LAW_MIN) / (LAW_MAX - LAW_MIN), 0, 1);
export function faderDb(pos) {
  const l = LAW_MIN + clamp(pos, 0, 1) * (LAW_MAX - LAW_MIN);
  const db = 20 * Math.log10(Math.pow(l, 4));
  return Math.round(clamp(db, FADER_MIN, FADER_MAX) * 10) / 10;
}
export const fmtDb = (db) => (db <= FADER_MIN + 0.05 ? '-∞' : (db > 0 ? '+' : '') + db.toFixed(1));

/** 縦のフェーダー（dB）。on: {start, input(db), end} */
export function fader(value, { label = '音量', on = {} } = {}) {
  const thumb = h('div', { class: 'thumb' });
  const zero = h('div', { class: 'zero' });
  const el = h('div', { class: 'fader', tabindex: 0, role: 'slider', 'aria-label': label, 'aria-valuemin': FADER_MIN, 'aria-valuemax': FADER_MAX, title: label + '（ダブルクリックで 0dB）' }, zero, thumb);
  let v = value;
  const PAD = 8;
  const place = () => {
    const H = el.clientHeight || 120;
    const y = PAD + (1 - faderPos(v)) * (H - PAD * 2);
    thumb.style.top = y + 'px';
    zero.style.top = PAD + (1 - faderPos(0)) * (H - PAD * 2) + 'px';
    el.setAttribute('aria-valuenow', v);
    el.setAttribute('aria-valuetext', fmtDb(v) + ' dB');
  };
  const set = (nv, emit = true) => {
    nv = clamp(nv, FADER_MIN, FADER_MAX);
    if (nv === v) return;
    v = nv;
    place();
    if (emit) on.input?.(v);
  };
  new ResizeObserver(place).observe(el);
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    const H = el.clientHeight;
    const y0 = e.clientY;
    const p0 = faderPos(v);
    const onThumb = e.target === thumb;
    let started = false;
    el.setPointerCapture(e.pointerId);
    const begin = () => {
      if (!started) {
        started = true;
        on.start?.();
      }
    };
    if (!onThumb) {
      // 溝をクリック：その位置へ
      begin();
      const r = el.getBoundingClientRect();
      set(faderDb(1 - (e.clientY - r.top - PAD) / (H - PAD * 2)));
    }
    const pStart = faderPos(v);
    const mv = (ev) => {
      const dy = y0 - ev.clientY;
      if (!started && Math.abs(dy) < 2) return;
      begin();
      const scale = ev.shiftKey ? 0.25 : 1;
      set(faderDb((onThumb ? p0 : pStart) + (dy / (H - PAD * 2)) * scale));
    };
    const end = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (started) on.end?.();
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
  el.addEventListener('dblclick', () => {
    on.start?.();
    set(0);
    on.end?.();
  });
  let kt = 0;
  el.addEventListener('keydown', (e) => {
    let d = 0;
    if (e.key === 'ArrowUp') d = e.shiftKey ? 3 : 0.5;
    else if (e.key === 'ArrowDown') d = e.shiftKey ? -3 : -0.5;
    else return;
    e.preventDefault();
    e.stopPropagation();
    if (!kt) on.start?.();
    clearTimeout(kt);
    set(Math.round((v + d) * 10) / 10);
    kt = setTimeout(() => {
      kt = 0;
      on.end?.();
    }, 500);
  });
  el.setValue = (nv) => set(nv, false);
  requestAnimationFrame(place);
  return el;
}

// ---------------------------------------------------------------- メーター
export function meterEl(cls = 'meter') {
  const l = h('i');
  const r = h('i');
  const el = h('div', { class: cls, 'aria-hidden': 'true' }, l, r);
  el._bars = [l, r];
  el._last = [-1, -1];
  return el;
}
/** dB の配列 [L, R] をメーターに反映 */
export function setMeter(el, dbs) {
  for (let i = 0; i < 2; i++) {
    const db = dbs ? dbs[i] : -Infinity;
    const pct = Number.isFinite(db) ? clamp((db + 60) / 63, 0, 1) * 100 : 0;
    const q = Math.round(pct * 2) / 2;
    if (q !== el._last[i]) {
      el._last[i] = q;
      el._bars[i].style.setProperty('--lv', q + '%');
    }
  }
}
