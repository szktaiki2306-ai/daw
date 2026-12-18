// 書き出しダイアログ：WAV（オフラインで高速レンダリング）と MIDI
import { h } from '../ui/dom.js';
import { modal, toast } from '../ui/dialogs.js';
import { renderOffline } from '../audio/render.js';
import { encodeWav, normalizeBuffer } from '../audio/wav.js';
import { exportMidi } from './midi.js';
import { saveFile, platform } from './platform.js';
import { songEnd } from '../core/model.js';
import { barLength, fmtTime } from '../core/util.js';

export function safeName(s) {
  return (s || 'kanade').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'kanade';
}

export function exportDialog(app) {
  const p = app.store.project;
  const bar = barLength(p.timeSig);
  const end = Math.ceil(songEnd(p) / bar - 1e-6) * bar;
  const radio = (name, value, label, checked) => h('label', null, h('input', { type: 'radio', name, value, checked }), h('span', { text: label }));
  const fmtBox = h('div', { class: 'opts', role: 'radiogroup', 'aria-label': '形式' },
    radio('fmt', 'wav16', 'WAV 16bit', true),
    radio('fmt', 'wav24', 'WAV 24bit', false),
    radio('fmt', 'midi', 'MIDI', false));
  const loopBars = `${Math.round(p.loop.start / bar) + 1}〜${Math.round(p.loop.end / bar)} 小節`;
  const rangeBox = h('div', { class: 'opts', role: 'radiogroup', 'aria-label': '範囲' },
    radio('range', 'song', `曲全体（${Math.round(end / bar)} 小節）`, true),
    radio('range', 'loop', `ループ範囲（${loopBars}）`, false));
  const norm = h('label', null, h('input', { type: 'checkbox', checked: true }), h('span', { text: '音量を最大まで揃える（ノーマライズ）' }));
  const normRow = h('div', { class: 'opts' }, norm);
  const note = h('p', { class: 'note', text: platform.inArtifact ? 'この画面では WAV と MIDI は ZIP にまとめて保存されます。' : '' });
  const prog = h('div', { class: 'progress', hidden: true }, h('i'));
  const status = h('p', { class: 'note', 'aria-live': 'polite' });
  const body = h('div', null,
    h('div', { class: 'row' }, h('span', { text: '形式' }), fmtBox),
    h('div', { class: 'row' }, h('span', { text: '範囲' }), rangeBox),
    normRow, note, prog, status);
  const sel = (name) => body.querySelector(`input[name="${name}"]:checked`).value;
  body.addEventListener('change', () => {
    normRow.style.display = sel('fmt') === 'midi' ? 'none' : '';
  });
  let busy = false;
  const m = modal({
    title: '書き出し',
    body,
    actions: [
      { label: 'キャンセル', ghost: true, onClick: () => !busy },
      {
        label: '書き出す',
        primary: true,
        onClick: async () => {
          if (busy) return false;
          const fmt = sel('fmt');
          const range = sel('range');
          const r = range === 'loop' ? { start: p.loop.start, end: p.loop.end } : { start: 0, end };
          if (!(r.end > r.start)) {
            status.textContent = '書き出す範囲に何もありません。クリップを置いてからお試しください。';
            return false;
          }
          busy = true;
          for (const a of m.actions) a.el.disabled = true;
          const base = safeName(p.name) + (range === 'loop' ? '（ループ）' : '');
          try {
            if (fmt === 'midi') {
              const bytes = exportMidi(app.store.project, r);
              const res = await saveFile(base + '.mid', bytes);
              done(res);
              return true;
            }
            prog.hidden = false;
            const t0 = performance.now();
            status.textContent = '音を作っています…';
            const buf = await renderOffline(app.store, {
              start: r.start,
              end: r.end,
              onProgress: (f) => {
                prog.firstChild.style.width = Math.round(f * 100) + '%';
                status.textContent = `音を作っています… ${Math.round(f * 100)}%`;
              },
            });
            if (norm.querySelector('input').checked) normalizeBuffer(buf, -0.5);
            const bytes = encodeWav(buf, fmt === 'wav24' ? 24 : 16);
            status.textContent = `${fmtTime(buf.duration)} の音声を ${((performance.now() - t0) / 1000).toFixed(1)} 秒で作りました。保存しています…`;
            const res = await saveFile(base + '.wav', bytes);
            done(res);
            return true;
          } catch (err) {
            console.error(err);
            status.textContent = err?.message || '書き出しに失敗しました。';
            busy = false;
            for (const a of m.actions) a.el.disabled = false;
            prog.hidden = true;
            return false;
          }
        },
      },
    ],
  });
  const done = (res) => {
    busy = false;
    if (res.status === 'declined') toast('保存をキャンセルしました');
    else toast(`「${res.name}」を保存しました${res.zipped ? '（ZIP の中に入っています）' : ''}`);
  };
}
