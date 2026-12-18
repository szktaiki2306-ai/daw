// 下のパネル「ミキサー」：トラックごとの音量フェーダー・パン・ミュート/ソロとマスター
import { h, icon } from './dom.js';
import { knob, fader, meterEl, setMeter, fmtDb } from './controls.js';

const PAN = { label: 'パン', min: -1, max: 1, unit: 'pan' };

export class Mixer {
  constructor(app) {
    this.app = app;
    this.host = document.getElementById('p-mixer');
    this.el = h('div', { class: 'mixer' });
    this.host.append(this.el);
    this.strips = new Map();
    this.sig = null;
  }

  render() {
    const p = this.app.store.project;
    const sig = p.tracks.map((t) => `${t.id}|${t.name}|${t.color}`).join(',');
    if (sig !== this.sig) {
      this.sig = sig;
      this.build();
    }
    this.update();
    if (this.app.store.ui.tab === 'mixer') document.getElementById('dock-info').textContent = 'フェーダーはダブルクリックで 0dB';
  }

  build() {
    const { app } = this;
    const store = app.store;
    this.el.textContent = '';
    this.strips.clear();
    for (const t of store.project.tracks) {
      const id = t.id;
      const tr = () => app.track(id);
      const name = h('button', { class: 'strip-name', text: t.name, title: t.name + '（選択）' });
      name.addEventListener('click', () => app.selectTrack(id));
      const pan = knob(PAN, t.pan, {
        dflt: 0,
        color: t.color,
        on: {
          start: () => store.begin(),
          input: (v) => {
            tr().pan = Math.round(v * 100) / 100;
            store.live('mix');
          },
          end: () => store.commit('パン'),
        },
      });
      const db = h('span', { class: 'db' });
      const fd = fader(t.volume, {
        label: t.name + ' の音量',
        on: {
          start: () => store.begin(),
          input: (v) => {
            tr().volume = v;
            db.textContent = fmtDb(v);
            store.live('mix');
          },
          end: () => store.commit('音量'),
        },
      });
      const meter = meterEl('meter');
      const m = h('button', { class: 'tb m', text: 'M', title: 'ミュート', 'aria-pressed': 'false' });
      const s = h('button', { class: 'tb s', text: 'S', title: 'ソロ', 'aria-pressed': 'false' });
      m.addEventListener('click', () => app.toggleTrackFlag(id, 'mute'));
      s.addEventListener('click', () => app.toggleTrackFlag(id, 'solo'));
      const el = h('div', { class: 'strip', style: { '--c': t.color }, role: 'group', 'aria-label': t.name },
        name, pan, h('div', { class: 'fader-wrap' }, fd, meter), db, h('div', { class: 'strip-btns' }, m, s));
      el.addEventListener('pointerdown', () => (app.focus = 'mixer'));
      this.el.append(el);
      this.strips.set(id, { el, pan, fd, db, meter, m, s });
    }
    // マスター
    const mdb = h('span', { class: 'db' });
    const mfd = fader(store.project.master.volume, {
      label: 'マスター音量',
      on: {
        start: () => store.begin(),
        input: (v) => {
          store.project.master.volume = v;
          mdb.textContent = fmtDb(v);
          store.live('mix');
        },
        end: () => store.commit('マスター音量'),
      },
    });
    const mmeter = meterEl('meter');
    const fxBtn = h('button', { class: 'btn ghost', style: { height: '30px', padding: '0 8px', fontSize: '13px' }, title: 'マスターのエフェクト', onclick: () => {
      app.setTab('devices');
      app.devices.showMaster(true);
    } }, icon('sliders'), 'FX');
    const mel = h('div', { class: 'strip master', style: { '--c': '#e8452c' }, role: 'group', 'aria-label': 'マスター' },
      h('div', { class: 'strip-name', text: 'マスター' }), fxBtn, h('div', { class: 'fader-wrap' }, mfd, mmeter), mdb, h('div', { class: 'strip-btns' }));
    this.el.append(mel);
    this.master = { fd: mfd, db: mdb, meter: mmeter };
    if (!store.project.tracks.length) this.el.prepend(h('div', { class: 'empty', style: { flex: 1 } }, h('div', null, h('b', { text: 'トラックがありません' }), h('span', { text: 'トラックを追加するとここに並びます。' }))));
  }

  update() {
    const { store } = this.app;
    for (const t of store.project.tracks) {
      const s = this.strips.get(t.id);
      if (!s) continue;
      s.el.classList.toggle('sel', t.id === store.ui.selTrack);
      s.pan.setValue(t.pan);
      s.fd.setValue(t.volume);
      s.db.textContent = fmtDb(t.volume);
      s.m.classList.toggle('on', t.mute);
      s.m.setAttribute('aria-pressed', String(t.mute));
      s.s.classList.toggle('on', t.solo);
      s.s.setAttribute('aria-pressed', String(t.solo));
    }
    if (this.master) {
      this.master.fd.setValue(store.project.master.volume);
      this.master.db.textContent = fmtDb(store.project.master.volume);
    }
  }

  meters(active) {
    const { engine } = this.app;
    for (const [id, s] of this.strips) setMeter(s.meter, active ? engine.levels(id) : null);
    if (this.master) setMeter(this.master.meter, active ? engine.levels('master') : null);
  }
}
