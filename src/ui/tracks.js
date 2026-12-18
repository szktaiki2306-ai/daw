// トラックの見出し（名前・ミュート/ソロ/録音待機・音量・メーター）
import { h, icon, longPress } from './dom.js';
import { meterEl, setMeter, fmtDb, FADER_MIN, FADER_MAX } from './controls.js';
import { menu, closeMenu } from './dialogs.js';
import { TRACK_COLORS, TYPE_LABEL } from '../core/model.js';

export const TYPE_ICON = { synth: 'piano', drum: 'drum', audio: 'wave' };

export class TrackHeaders {
  constructor(app) {
    this.app = app;
    this.list = document.getElementById('track-list');
    this.inner = document.getElementById('tracks-inner');
    this.rows = new Map();
    this.sig = null;
    this.list.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return;
      app.arrange.scroller.scrollTop += e.deltaY;
      e.preventDefault();
    }, { passive: false });
  }

  render() {
    const p = this.app.store.project;
    const sig = p.tracks.map((t) => `${t.id}|${t.name}|${t.color}|${t.type}`).join(',');
    if (sig !== this.sig) {
      this.sig = sig;
      this.build();
    }
    this.update();
  }

  build() {
    const { app } = this;
    const p = app.store.project;
    this.inner.textContent = '';
    this.rows.clear();
    if (!p.tracks.length) {
      this.inner.append(h('div', { class: 'tracks-empty', text: '左上の「トラック」から追加できます。音声ファイルを右側にドロップしても読み込めます。' }));
      return;
    }
    for (const t of p.tracks) {
      const id = t.id;
      const name = h('span', { class: 'th-name', text: t.name, title: t.name + '（ダブルクリックで名前を変更）' });
      const more = h('button', { class: 'tb more', title: 'トラックのメニュー', 'aria-label': t.name + ' のメニュー' }, icon('more'));
      const m = h('button', { class: 'tb m', text: 'M', title: 'ミュート（消音）', 'aria-pressed': 'false' });
      const s = h('button', { class: 'tb s', text: 'S', title: 'ソロ（このトラックだけ聴く）', 'aria-pressed': 'false' });
      const r = h('button', { class: 'tb r', title: t.type === 'audio' ? '録音待機（マイク）' : '録音待機（鍵盤の演奏を記録）', 'aria-pressed': 'false' }, icon('rec'));
      const vol = h('input', { class: 'th-vol', type: 'range', min: FADER_MIN, max: FADER_MAX, step: 0.5, value: t.volume, 'aria-label': t.name + ' の音量' });
      const meter = meterEl('th-meter');
      const el = h('div', { class: 'thead', style: { '--c': t.color }, dataset: { id } },
        h('div', { class: 'th-color' }),
        h('div', { class: 'th-main' },
          h('div', { class: 'th-top' }, icon(TYPE_ICON[t.type]), name, more),
          h('div', { class: 'th-ctl' }, m, s, r, vol)),
        meter);
      el.addEventListener('pointerdown', (e) => {
        app.focus = 'arrange';
        if (e.target.closest('button,input')) return;
        app.selectTrack(id);
        if (e.pointerType === 'touch') longPress(e, () => this.trackMenu(id, { x: e.clientX, y: e.clientY }));
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        app.selectTrack(id);
        this.trackMenu(id, { x: e.clientX, y: e.clientY });
      });
      name.addEventListener('dblclick', () => app.renameTrack(id));
      more.addEventListener('click', () => {
        app.selectTrack(id);
        this.trackMenu(id, more);
      });
      m.addEventListener('click', () => app.toggleTrackFlag(id, 'mute'));
      s.addEventListener('click', () => app.toggleTrackFlag(id, 'solo'));
      r.addEventListener('click', () => app.toggleArm(id));
      vol.addEventListener('input', () => {
        const tr = app.track(id);
        if (!tr) return;
        app.store.begin();
        tr.volume = parseFloat(vol.value);
        vol.title = '音量 ' + fmtDb(tr.volume) + ' dB';
        app.store.live('mix');
      });
      vol.addEventListener('change', () => app.store.commit('音量'));
      vol.addEventListener('dblclick', () => {
        app.store.change('音量', () => (app.track(id).volume = 0), 'mix');
      });
      this.inner.append(el);
      this.rows.set(id, { el, m, s, r, vol, meter });
    }
  }

  update() {
    const { store } = this.app;
    for (const t of store.project.tracks) {
      const row = this.rows.get(t.id);
      if (!row) continue;
      row.el.classList.toggle('sel', store.ui.selTrack === t.id);
      row.m.classList.toggle('on', t.mute);
      row.m.setAttribute('aria-pressed', String(t.mute));
      row.s.classList.toggle('on', t.solo);
      row.s.setAttribute('aria-pressed', String(t.solo));
      row.r.classList.toggle('on', t.arm);
      row.r.setAttribute('aria-pressed', String(t.arm));
      if (document.activeElement !== row.vol) row.vol.value = t.volume;
      row.vol.title = '音量 ' + fmtDb(t.volume) + ' dB';
    }
  }

  setScroll(top) {
    this.inner.style.transform = `translateY(${-top}px)`;
  }

  meters(active) {
    const { engine } = this.app;
    for (const [id, row] of this.rows) setMeter(row.meter, active ? engine.levels(id) : null);
  }

  trackMenu(id, at) {
    const { app } = this;
    const t = app.track(id);
    if (!t) return;
    const i = app.store.project.tracks.indexOf(t);
    const n = app.store.project.tracks.length;
    const sw = h('div', { class: 'swatches', role: 'group', 'aria-label': '色' },
      TRACK_COLORS.map((c) => h('button', {
        class: c === t.color ? 'on' : '',
        style: { '--c': c },
        'aria-label': '色 ' + c,
        onclick: () => {
          closeMenu();
          app.setTrackColor(id, c);
        },
      })));
    menu(at, [
      { header: `${TYPE_LABEL[t.type]}トラック` },
      { label: '名前を変更', icon: 'edit', onClick: () => app.renameTrack(id) },
      { label: '複製', icon: 'dup', onClick: () => app.duplicateTrack(id) },
      { label: '上へ移動', icon: 'up', disabled: i === 0, onClick: () => app.moveTrack(id, -1) },
      { label: '下へ移動', icon: 'down', disabled: i === n - 1, onClick: () => app.moveTrack(id, 1) },
      { label: '音源・エフェクトを開く', icon: 'sliders', onClick: () => app.setTab('devices') },
      { header: '色' },
      { node: sw },
      { sep: true },
      { label: 'トラックを削除', icon: 'trash', onClick: () => app.deleteTrack(id) },
    ]);
  }
}
