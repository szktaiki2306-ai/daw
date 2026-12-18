// キーボード操作：ショートカットと、パソコンのキーボードを鍵盤として使う機能
import { isTypingTarget, clamp } from '../core/util.js';
import { modKey } from './dom.js';
import { menuIsOpen, modalIsOpen } from './dialogs.js';

/** キーの位置（配列に依らない）→ 半音 */
export const PIANO_CODES = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9,
  KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
};

export function installKeys(app) {
  const held = new Map();
  const releaseAll = () => {
    for (const m of held.values()) app.pianoOff(m);
    held.clear();
  };
  app.releaseKeys = releaseAll;

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (modalIsOpen() || menuIsOpen()) return;
    if (isTypingTarget(e.target)) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const mod = modKey(e);
    const ui = app.store.ui;

    if (ui.keyboard && !mod && !e.altKey) {
      if (e.code in PIANO_CODES) {
        e.preventDefault();
        if (e.repeat || held.has(e.code)) return;
        const m = clamp(12 * (ui.octave + 1) + PIANO_CODES[e.code], 0, 127);
        held.set(e.code, m);
        app.pianoOn(m, e.shiftKey ? 1 : 0.8);
        return;
      }
      if (e.code === 'KeyZ' || e.code === 'KeyX') {
        e.preventDefault();
        releaseAll();
        ui.octave = clamp(ui.octave + (e.code === 'KeyZ' ? -1 : 1), 0, 8);
        app.showKeyboardHint();
        return;
      }
    }

    if (mod) {
      const k = e.key.toLowerCase();
      const act = {
        z: () => (e.shiftKey ? app.redo() : app.undo()),
        y: () => app.redo(),
        c: () => app.copy(),
        x: () => app.cut(),
        v: () => app.paste(),
        d: () => app.duplicate(),
        a: () => app.selectAll(),
        e: () => app.splitClips(),
        s: () => app.saveProject(),
        o: () => app.pickFiles('project'),
      }[k];
      if (act) {
        e.preventDefault();
        act();
      }
      return;
    }
    if (e.altKey) return;

    if (app.focus === 'editor' && app.editor.handleKey(e)) {
      e.preventDefault();
      return;
    }

    switch (e.code) {
      case 'Space':
        e.preventDefault();
        if (!e.repeat) app.togglePlay();
        return;
      case 'Home':
        e.preventDefault();
        app.goHome();
        return;
      case 'KeyR':
        app.toggleRecord();
        return;
      case 'KeyL':
        app.toggleLoop();
        return;
      case 'KeyC':
        app.toggleMetronome();
        return;
      case 'KeyM':
        app.toggleKeyboard();
        return;
      case 'KeyF':
        app.toggleFollow();
        return;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        app.deleteSelection();
        return;
      case 'Escape':
        app.clearSelection();
        return;
      case 'Equal':
      case 'NumpadAdd':
        app.zoomBy(1.4);
        return;
      case 'Minus':
      case 'NumpadSubtract':
        app.zoomBy(1 / 1.4);
        return;
      case 'Digit1':
        app.setTab('editor');
        return;
      case 'Digit2':
        app.setTab('devices');
        return;
      case 'Digit3':
        app.setTab('mixer');
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
        if (app.focus === 'arrange' && !app.engine.playing) {
          e.preventDefault();
          app.stepPlayhead(e.code === 'ArrowLeft' ? -1 : 1);
        }
        return;
      default:
    }
  });

  window.addEventListener('keyup', (e) => {
    const m = held.get(e.code);
    if (m === undefined) return;
    held.delete(e.code);
    app.pianoOff(m);
  });
  window.addEventListener('blur', releaseAll);

  // デスクトップ版の「編集」メニュー（コピー等）から届くイベント
  document.addEventListener('copy', (e) => {
    if (isTypingTarget(e.target) || modalIsOpen()) return;
    e.preventDefault();
    app.copy();
  });
  document.addEventListener('cut', (e) => {
    if (isTypingTarget(e.target) || modalIsOpen()) return;
    e.preventDefault();
    app.cut();
  });
  document.addEventListener('paste', (e) => {
    if (isTypingTarget(e.target) || modalIsOpen()) return;
    e.preventDefault();
    app.paste();
  });
}
