// メニュー・ダイアログ・通知（ブラウザの alert/confirm/prompt は使えないので自前で用意）
import { h, icon } from './dom.js';

const root = () => document.getElementById('overlay-root');

// ---------------------------------------------------------------- 通知
const toastTimers = new WeakMap();
/** key を渡すと、同じ key の表示中のトーストを置き換える（元に戻す・やり直すの連打で積み重ならない） */
export function toast(msg, { error = false, action, actionLabel, ms, key } = {}) {
  const box = document.getElementById('toasts');
  if (key) for (const old of box.querySelectorAll('.toast')) if (old.dataset.key === key) old.remove();
  const el = h('div', { class: 'toast' + (error ? ' err' : ''), role: error ? 'alert' : 'status' }, h('span', { text: msg }));
  if (key) el.dataset.key = key;
  if (action) {
    el.append(h('button', {
      text: actionLabel || '元に戻す',
      onclick: () => {
        action();
        el.remove();
      },
    }));
  }
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  toastTimers.set(el, setTimeout(() => el.remove(), ms ?? (error ? 6000 : action ? 5000 : 2600)));
  return el;
}

// ---------------------------------------------------------------- メニュー
let openMenu = null;
export function closeMenu() {
  if (openMenu) {
    const m = openMenu;
    openMenu = null;
    m.close();
  }
}
export const menuIsOpen = () => !!openMenu;

/**
 * at: 要素（その下に出す）または {x, y}
 * items: {label, icon, key, onClick, disabled, checked} | {sep:true} | {header:'…'} | {node: Element}
 */
export function menu(at, items, { onClose, focusFirst = false, owner } = {}) {
  closeMenu();
  const el = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it.sep) {
      el.append(h('hr'));
      continue;
    }
    if (it.header) {
      el.append(h('div', { class: 'mlabel', text: it.header }));
      continue;
    }
    if (it.node) {
      el.append(it.node);
      continue;
    }
    const b = h('button', {
      role: it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem',
      'aria-checked': it.checked !== undefined ? String(!!it.checked) : null,
      disabled: !!it.disabled,
      onclick: () => {
        closeMenu();
        it.onClick?.();
      },
    });
    if (it.icon) b.append(icon(it.icon));
    else if (it.checked !== undefined) b.append(it.checked ? icon('chevR') : h('span', { style: { width: '16px', flex: 'none' } }));
    b.append(h('span', { text: it.label }));
    if (it.key) b.append(h('span', { class: 'k', text: it.key }));
    el.append(b);
  }
  root().append(el);
  // 位置
  const r = el.getBoundingClientRect();
  let x, y;
  if (at instanceof Element) {
    const a = at.getBoundingClientRect();
    x = a.left;
    y = a.bottom + 4;
    if (y + r.height > innerHeight - 8) y = Math.max(8, a.top - r.height - 4);
  } else {
    x = at.x;
    y = at.y;
    if (y + r.height > innerHeight - 8) y = Math.max(8, innerHeight - r.height - 8);
  }
  x = Math.max(8, Math.min(x, innerWidth - r.width - 8));
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  if (owner) owner.setAttribute('aria-expanded', 'true');

  const btns = () => [...el.querySelectorAll('button:not(:disabled)')];
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      owner?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const bs = btns();
      const i = bs.indexOf(document.activeElement);
      const n = e.key === 'ArrowDown' ? (i + 1) % bs.length : (i - 1 + bs.length) % bs.length;
      bs[n]?.focus();
    } else if (e.key === 'Tab') {
      closeMenu();
    }
  };
  const onDown = (e) => {
    if (!el.contains(e.target) && e.target !== owner && !owner?.contains(e.target)) closeMenu();
  };
  const onBlur = () => closeMenu();
  setTimeout(() => {
    document.addEventListener('pointerdown', onDown, true);
  }, 0);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onBlur);
  if (focusFirst) btns()[0]?.focus();
  openMenu = {
    el,
    owner,
    close() {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
      el.remove();
      owner?.setAttribute('aria-expanded', 'false');
      onClose?.();
    },
  };
  return openMenu;
}

/** ボタンで開閉するメニュー */
export function menuButton(btn, itemsFn) {
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', (e) => {
    if (openMenu && openMenu.owner === btn) {
      closeMenu();
      return;
    }
    menu(btn, itemsFn(), { owner: btn, focusFirst: e.detail === 0 });
  });
}

// ---------------------------------------------------------------- ダイアログ
let modalDepth = 0;
export const modalIsOpen = () => modalDepth > 0;

/**
 * actions: [{label, primary, danger, onClick}]（onClick が false を返すと閉じない）
 */
export function modal({ title, body, actions = [{ label: '閉じる', primary: true }], onClose, labelledBy } = {}) {
  closeMenu();
  const prevFocus = document.activeElement;
  const titleId = 'dlg-' + Math.random().toString(36).slice(2, 7);
  const acts = h('div', { class: 'acts' });
  const dlg = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': labelledBy || titleId },
    title ? h('h2', { id: titleId, text: title }) : null,
    body instanceof Node ? body : h('p', { text: body || '' }),
    acts);
  const scrim = h('div', { class: 'scrim' }, dlg);
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    modalDepth--;
    scrim.remove();
    document.removeEventListener('keydown', onKey, true);
    onClose?.(result);
    if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
  };
  for (const a of actions) {
    const b = h('button', { class: 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : '') + (a.ghost ? ' ghost' : ''), text: a.label });
    b.addEventListener('click', async () => {
      const r = a.onClick ? await a.onClick() : undefined;
      if (r !== false) close(a.value ?? a.label);
    });
    if (a.disabled) b.disabled = true;
    a.el = b;
    acts.append(b);
  }
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(null);
    } else if (e.key === 'Tab') {
      const f = [...dlg.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && (i <= 0)) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && i === f.length - 1) {
        e.preventDefault();
        f[0].focus();
      }
    }
  };
  scrim.addEventListener('pointerdown', (e) => {
    if (e.target === scrim) close(null);
  });
  document.addEventListener('keydown', onKey, true);
  modalDepth++;
  root().append(scrim);
  const first = dlg.querySelector('input,select,textarea') || acts.querySelector('.primary') || acts.querySelector('button');
  setTimeout(() => first?.focus(), 0);
  return { close, el: dlg, actions };
}

export function confirmDialog({ title, message, ok = 'OK', cancel = 'キャンセル', danger = false }) {
  return new Promise((resolve) => {
    modal({
      title,
      body: message,
      actions: [
        { label: cancel, ghost: true, value: false },
        { label: ok, primary: !danger, danger, value: true },
      ],
      onClose: (r) => resolve(r === true),
    });
  });
}

export function promptDialog({ title, label, value = '', ok = 'OK', maxLength = 80 }) {
  return new Promise((resolve) => {
    const inp = h('input', { class: 'inp', type: 'text', value, maxlength: maxLength, 'aria-label': label || title });
    const body = h('div', null, label ? h('label', { class: 'row' }, h('span', { text: label }), inp) : inp);
    let result = null;
    const m = modal({
      title,
      body,
      actions: [
        { label: 'キャンセル', ghost: true },
        { label: ok, primary: true, onClick: () => { result = inp.value.trim(); } },
      ],
      onClose: () => resolve(result),
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        result = inp.value.trim();
        m.close();
      }
    });
    setTimeout(() => inp.select(), 10);
  });
}
