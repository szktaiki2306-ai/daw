// DOM の小さな道具：要素の生成、アイコン、キャンバスの大きさ合わせ、ポインター操作
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** h('div', {class:'x', onclick:fn, style:{'--c':'red'}}, child, ...) */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sk.startsWith('--')) el.style.setProperty(sk, sv);
          else el.style[sk] = sv;
        }
      } else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

// ---------------------------------------------------------------- アイコン（24×24 の線画）
const P = {
  home: '<path d="M6 5v14"/><path class="f" d="M18.5 5.5v13L8.5 12z"/>',
  play: '<path class="f" d="M7 4.6v14.8L19.4 12z"/>',
  stop: '<rect class="f" x="6" y="6" width="12" height="12" rx="1.6"/>',
  rec: '<circle class="f" cx="12" cy="12" r="6.4"/>',
  loop: '<path d="M4 11.5V9.5a3 3 0 0 1 3-3h12"/><path d="M16 3.5l3 3-3 3"/><path d="M20 12.5v2a3 3 0 0 1-3 3H5"/><path d="M8 20.5l-3-3 3-3"/>',
  metro: '<path d="M8.8 3.5h6.4L19 20.5H5z"/><path d="M12 16.5l4.6-9.5"/><path d="M7.2 13.5h9.6"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  follow: '<path d="M3.5 12h11"/><path d="M10.5 7.5l4.5 4.5-4.5 4.5"/><path d="M19.5 4.5v15"/>',
  keys: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14.2h9"/>',
  piano: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M9.2 13v6.5M14.8 13v6.5"/><path class="f" d="M7.6 4.5h3.2V13H7.6zM13.2 4.5h3.2V13h-3.2z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  download: '<path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M5 20h14"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4"/><path d="M8 20v-6h8v6"/>',
  file: '<path d="M6 3.5h8l4.5 4.5v12.5H6z"/><path d="M14 3.5V8h4.5"/><path d="M12.2 11.5v6M9.2 14.5h6"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3"/>',
  chevL: '<path d="M14.5 6l-6 6 6 6"/>',
  chevR: '<path d="M9.5 6l6 6-6 6"/>',
  chevD: '<path d="M6 9.5l6 6 6-6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  power: '<path d="M12 3.5v8"/><path d="M7.2 6.6a7 7 0 1 0 9.6 0"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l1 13h9l1-13"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  cut: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4L19 16M8.6 15.6L19 8"/>',
  paste: '<rect x="5" y="5" width="14" height="16" rx="1.5"/><path d="M9 5V3.5h6V5"/><path d="M9 11h6M9 15h4"/>',
  note: '<path d="M9 18V5.5l10-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  drum: '<ellipse cx="12" cy="10" rx="8" ry="3.4"/><path d="M4 10v5.6c0 1.9 3.6 3.4 8 3.4s8-1.5 8-3.4V10"/><path d="M7.5 3.5l3.5 5M16.5 3.5L13 8.5"/>',
  wave: '<path d="M3.5 12h1.5M7.5 8.5v7M11 5v14M14.5 8v8M18 10.5v3M20.5 12h.01"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect class="f" x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect class="f" x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',
  pencil: '<path d="M4.5 19.5l1-4.4L16.2 4.4l3.4 3.4L8.9 18.5z"/><path d="M13.8 6.8l3.4 3.4"/>',
  cursor: '<path d="M6 3.5v14.8l4-3.8 2.8 6.2 2.6-1.2-2.8-6h5.6z"/>',
  quant: '<path d="M4 4v16M10 4v16M16 4v16"/><rect class="f" x="10" y="7" width="6" height="3.2" rx="1"/><rect class="f" x="4" y="14" width="6" height="3.2" rx="1"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 0 1 4.8.7c0 1.8-2.4 2.1-2.4 3.7"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><path d="M12 7.6h.01"/>',
  install: '<rect x="3.5" y="4.5" width="17" height="12" rx="1.5"/><path d="M8.5 20h7M12 16.5V20"/><path d="M12 7.5v5.5M9.6 10.8L12 13.2l2.4-2.4"/>',
  midi: '<circle cx="12" cy="12" r="8.5"/><path d="M7.6 12.6h.01M16.4 12.6h.01M9 8.9h.01M15 8.9h.01M12 7.4h.01" stroke-width="2.4"/>',
  split: '<path d="M12 3.5v17"/><path d="M4 8h5v8H4M20 8h-5v8h5"/>',
  zoomfit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  vel: '<path d="M5 20v-5M10 20V9.5M15 20v-8M20 20V4.5"/>',
  dup: '<rect x="3.5" y="3.5" width="11" height="11" rx="1.5"/><path d="M9.5 18.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-1"/><path d="M9 6.5v5M6.5 9h5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  edit: '<path d="M4.5 19.5h15"/><path d="M6.5 15.5l9.8-9.8 2.5 2.5-9.8 9.8H6.5z"/>',
  color: '<circle cx="12" cy="12" r="8.5"/><path class="f" d="M12 3.5a8.5 8.5 0 0 1 0 17z"/>',
  magnet: '<path d="M5 4h4.5v7.5a2.5 2.5 0 0 0 5 0V4H19v7.5a7 7 0 0 1-14 0z"/><path d="M5 8.5h4.5M14.5 8.5H19"/>',
};

export function icon(name, cls = 'i') {
  const t = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  t.setAttribute('viewBox', '0 0 24 24');
  t.setAttribute('class', cls);
  t.setAttribute('aria-hidden', 'true');
  t.innerHTML = P[name] || '';
  return t;
}

/** data-icon 属性を持つボタンにアイコンを入れる（文字があれば前に置く） */
export function fillIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (el.querySelector('svg')) continue;
    el.prepend(icon(el.dataset.icon));
    if (el.tagName === 'BUTTON' && !el.getAttribute('aria-label') && el.title && !el.textContent.trim()) el.setAttribute('aria-label', el.title.replace(/（.*?）/g, ''));
  }
}

export function setIcon(el, name) {
  const old = el.querySelector('svg');
  const n = icon(name);
  if (old) old.replaceWith(n);
  else el.prepend(n);
}

// ---------------------------------------------------------------- キャンバス
/** 要素の見た目の大きさに合わせて、高解像度ディスプレイ向けにキャンバスを用意する */
export function fitCanvas(cv, w, h) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(w * dpr));
  const H = Math.max(1, Math.round(h * dpr));
  if (cv.width !== W || cv.height !== H) {
    cv.width = W;
    cv.height = H;
    cv.style.width = w + 'px';
    cv.style.height = h + 'px';
  }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

export function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** '#rrggbb' → 'rgba(r,g,b,a)' */
export function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
/** 色を白（t>0）または黒（t<0）に寄せる */
export function shade(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.round(t >= 0 ? c + (255 - c) * t : c * (1 + t));
  const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

// ---------------------------------------------------------------- ポインター
/**
 * 押してからドラッグする操作をまとめる。
 * opts.down(e) が false を返したら何もしない。move(e, dx, dy) / up(e, moved) / cancel()
 */
export function drag(e, { move, up, cancel, threshold = 3 } = {}) {
  const el = e.currentTarget || e.target;
  const id = e.pointerId;
  const x0 = e.clientX, y0 = e.clientY;
  let moved = false;
  try { el.setPointerCapture(id); } catch { /* noop */ }
  const onMove = (ev) => {
    if (ev.pointerId !== id) return;
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!moved && Math.hypot(dx, dy) < threshold) return;
    moved = true;
    move?.(ev, dx, dy);
  };
  const end = (ev) => {
    if (ev.pointerId !== id) return;
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', end);
    el.removeEventListener('pointercancel', end);
    el.removeEventListener('lostpointercapture', end);
    if (ev.type === 'pointerup') up?.(ev, moved);
    else (cancel || up)?.(ev, moved);
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
}

/** 長押し（タッチ用の右クリック代わり）。戻り値の関数で取り消す */
export function longPress(e, fn, ms = 480) {
  const x0 = e.clientX, y0 = e.clientY;
  const el = e.currentTarget;
  let t = setTimeout(() => {
    t = 0;
    cleanup();
    fn();
  }, ms);
  const mv = (ev) => {
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 9) stop();
  };
  const stop = () => {
    if (t) clearTimeout(t);
    t = 0;
    cleanup();
  };
  const cleanup = () => {
    el.removeEventListener('pointermove', mv);
    el.removeEventListener('pointerup', stop);
    el.removeEventListener('pointercancel', stop);
  };
  el.addEventListener('pointermove', mv);
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
  return () => {
    const fired = !t;
    stop();
    return fired;
  };
}

/** 連続タップ・クリックの判定（ダブルタップ用） */
export function tapCounter(ms = 320, dist = 22) {
  let last = { t: 0, x: 0, y: 0, n: 0 };
  return (e) => {
    const now = performance.now();
    if (now - last.t < ms && Math.hypot(e.clientX - last.x, e.clientY - last.y) < dist) last.n++;
    else last.n = 1;
    last = { t: now, x: e.clientX, y: e.clientY, n: last.n };
    return last.n;
  };
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = (e) => (isMac ? e.metaKey : e.ctrlKey);
export const MOD = isMac ? '⌘' : 'Ctrl+';
