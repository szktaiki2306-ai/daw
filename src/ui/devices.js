// 下のパネル「音源・エフェクト」：選んだトラック（またはマスター）の音源とエフェクトの並び
import { h, icon } from './dom.js';
import { knob, pick } from './controls.js';
import { menu } from './dialogs.js';
import { SYNTH_PARAMS, SYNTH_PRESETS, presetById, synthInstrument } from '../audio/instruments.js';
import { DRUM_VOICES, DRUM_KITS, defaultDrumVoiceParams } from '../audio/drums.js';
import { FX_TYPES, FX_ORDER } from '../audio/effects.js';
import { newFx, TYPE_LABEL } from '../core/model.js';
import { isBlackKey, noteName } from '../core/util.js';

const DRUM_PARAMS = [
  { key: 'level', label: '音量', min: -30, max: 6, unit: 'dB' },
  { key: 'tune', label: 'ピッチ', min: -12, max: 12, unit: 'st', step: 1 },
  { key: 'decay', label: '長さ', min: 0.25, max: 2.5, unit: 'x', curve: 'log' },
];

export class Devices {
  constructor(app) {
    this.app = app;
    this.host = document.getElementById('p-devices');
    this.el = h('div', { class: 'devices' });
    this.host.append(this.el);
    this.key = null;
    this.target = 'track'; // 'track' | 'master'
  }

  /** いま表示している対象（トラック or マスター） */
  get subject() {
    if (this.target === 'master') return { master: true, fx: this.app.store.project.master.effects, label: 'マスター' };
    const t = this.app.store.selectedTrack;
    return t ? { track: t, fx: t.effects, label: t.name } : null;
  }

  showMaster(on) {
    this.target = on ? 'master' : 'track';
    this.key = null;
    this.render();
  }

  render() {
    const s = this.subject;
    const t = s?.track;
    const key = s ? [this.target, t?.id, t?.name, t?.color, t?.instrument?.preset, t?.instrument?.engine, t?.instrument?.kit, t?.instrument?.p?.wave, s.fx.map((f) => [f.id, f.type, f.on, f.p.mode, f.p.type, f.p.div].join(':')).join(',')].join('|') : 'none';
    if (this.app.store.ui.tab === 'devices') this.info();
    if (key === this.key) {
      this.refreshValues();
      return;
    }
    this.key = key;
    this.el.textContent = '';
    this.knobs = [];
    if (!s) {
      this.el.append(h('div', { class: 'empty' }, h('div', null, h('b', { text: 'トラックがありません' }), h('span', { text: 'トラックを追加すると、ここで音色やエフェクトを調整できます。' }))));
      return;
    }
    if (t) this.el.append(this.instrumentDevice(t));
    else this.el.append(this.masterCard());
    s.fx.forEach((fx, i) => {
      this.el.append(icon('chevR', 'i arrow'));
      this.el.append(this.fxDevice(s, fx, i));
    });
    this.el.append(icon('chevR', 'i arrow'));
    this.el.append(this.addCard(s));
  }

  info() {
    const el = document.getElementById('dock-info');
    el.textContent = '';
    const { app } = this;
    const sel = h('select', { 'aria-label': '表示する対象', title: '表示する対象' },
      app.store.project.tracks.map((t) => h('option', { value: t.id, text: t.name, selected: this.target === 'track' && t.id === app.store.ui.selTrack })),
      h('option', { value: '__master', text: 'マスター', selected: this.target === 'master' }));
    sel.addEventListener('change', () => {
      if (sel.value === '__master') this.showMaster(true);
      else {
        this.target = 'track';
        app.selectTrack(sel.value);
      }
    });
    el.append(sel);
  }

  /** 値だけの更新（元に戻す等で値が変わったとき） */
  refreshValues() {
    for (const k of this.knobs) {
      const v = k.get();
      if (v !== undefined) k.el.setValue(v);
    }
  }

  /** つまみを作り、元に戻せる変更として project に書き込む */
  paramKnob(def, get, set, { color, label } = {}) {
    const store = this.app.store;
    const el = knob(def, get(), {
      dflt: def.dflt,
      color,
      on: {
        start: () => store.begin(),
        input: (v) => {
          set(v);
          store.live('param');
        },
        end: () => store.commit(label || def.label),
      },
    });
    this.knobs.push({ el, get });
    return el;
  }

  instrumentDevice(t) {
    const { app } = this;
    const store = app.store;
    const color = t.color;
    if (t.type === 'synth') {
      const ins = t.instrument;
      const presetSel = h('select', { 'aria-label': '音色' },
        SYNTH_PRESETS.map((p) => h('option', { value: p.id, text: p.name, selected: p.id === ins.preset })));
      presetSel.addEventListener('change', () => {
        store.change('音色を変更', () => {
          t.instrument = synthInstrument(presetSel.value);
        }, 'devices');
        app.preview(t.id, 60, 0.8, 0.5);
      });
      const body = h('div', { class: 'dev-body' });
      const pr = presetById(ins.preset);
      for (const def of SYNTH_PARAMS[ins.engine]) {
        const find = () => app.track(t.id)?.instrument;
        if (def.type === 'enum') {
          body.append(pick(def, ins.p[def.key], (v) => store.change(def.label, () => (find().p[def.key] = v), 'param')));
          continue;
        }
        body.append(this.paramKnob({ ...def, dflt: pr.engine === ins.engine ? pr.p[def.key] : undefined }, () => find()?.p[def.key], (v) => (find().p[def.key] = v), { color }));
      }
      body.append(this.miniKeys(t));
      return h('section', { class: 'dev dev-inst', 'aria-label': 'シンセ' },
        h('div', { class: 'dev-head' }, icon('piano'), h('b', { text: ins.engine === 'fm' ? 'FMシンセ' : 'アナログシンセ' }), presetSel),
        body);
    }
    if (t.type === 'drum') {
      const ins = t.instrument;
      const kitSel = h('select', { 'aria-label': 'キット' }, DRUM_KITS.map((k) => h('option', { value: k.id, text: k.name, selected: k.id === ins.kit })));
      kitSel.addEventListener('change', () => {
        store.change('キットを変更', () => (app.track(t.id).instrument.kit = kitSel.value), 'devices');
        app.preview(t.id, 36, 0.9);
      });
      const grid = h('div', { class: 'drum-voices' }, h('span'), DRUM_PARAMS.map((d) => h('span', { class: 'hd', text: d.label })));
      const def0 = defaultDrumVoiceParams();
      for (const v of DRUM_VOICES) {
        const play = h('button', { title: v.name + ' を試聴', 'aria-label': v.name + ' を試聴' }, icon('play'));
        play.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          app.preview(t.id, v.midi, 0.9);
        });
        grid.append(h('div', { class: 'vname' }, play, h('span', { text: v.name })));
        for (const d of DRUM_PARAMS) {
          const find = () => app.track(t.id)?.instrument.voices[v.key];
          const k = this.paramKnob({ ...d, label: d.label, dflt: def0[v.key][d.key] }, () => find()?.[d.key], (val) => (find()[d.key] = val), { color, label: `${v.name}の${d.label}` });
          k.setAttribute('aria-label', `${v.name}の${d.label}`);
          grid.append(k);
        }
      }
      return h('section', { class: 'dev dev-inst', 'aria-label': 'ドラム' },
        h('div', { class: 'dev-head' }, icon('drum'), h('b', { text: 'ドラム音源' }), kitSel),
        h('div', { class: 'dev-body' }, grid));
    }
    // オーディオ
    return h('section', { class: 'dev dev-inst', 'aria-label': 'オーディオ' },
      h('div', { class: 'dev-head' }, icon('wave'), h('b', { text: 'オーディオトラック' })),
      h('div', { class: 'dev-add' },
        h('p', { text: '読み込んだ音声や録音を再生するトラックです。右のエフェクトで音を整えられます。' }),
        h('button', { class: 'btn', onclick: () => app.pickFiles('audio') }, icon('folder'), '音声ファイルを読み込む')));
  }

  masterCard() {
    return h('section', { class: 'dev dev-inst', 'aria-label': 'マスター' },
      h('div', { class: 'dev-head' }, icon('sliders'), h('b', { text: 'マスター' })),
      h('div', { class: 'dev-add' },
        h('p', { text: '全トラックをまとめた最終出力です。最後に音割れ防止のリミッターが入っています。' }),
        h('button', { class: 'btn', onclick: () => this.showMaster(false) }, icon('chevL'), 'トラックに戻る')));
  }

  miniKeys(t) {
    const { app } = this;
    const wrap = h('div', { class: 'mini-keys', role: 'group', 'aria-label': '試し弾き' });
    const base = 60;
    for (let m = base; m <= base + 24; m++) {
      const b = h('button', { class: isBlackKey(m) ? 'blk' : '', 'aria-label': noteName(m), tabindex: -1, dataset: { m } });
      wrap.append(b);
    }
    let cur = null;
    const on = (m) => {
      cur = m;
      app.noteOn(t.id, m, 0.8);
      wrap.querySelector(`[data-m="${m}"]`)?.classList.add('down');
    };
    const off = () => {
      if (cur === null) return;
      app.noteOff(t.id, cur);
      wrap.querySelector(`[data-m="${cur}"]`)?.classList.remove('down');
      cur = null;
    };
    wrap.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      e.preventDefault();
      wrap.setPointerCapture(e.pointerId);
      on(+b.dataset.m);
      const mv = (ev) => {
        const tb = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.mini-keys button');
        if (tb && wrap.contains(tb) && +tb.dataset.m !== cur) {
          off();
          on(+tb.dataset.m);
        }
      };
      const up = () => {
        off();
        wrap.removeEventListener('pointermove', mv);
        wrap.removeEventListener('pointerup', up);
        wrap.removeEventListener('pointercancel', up);
      };
      wrap.addEventListener('pointermove', mv);
      wrap.addEventListener('pointerup', up);
      wrap.addEventListener('pointercancel', up);
    });
    return wrap;
  }

  fxDevice(s, fx, i) {
    const { app } = this;
    const store = app.store;
    const def = FX_TYPES[fx.type];
    const color = s.track?.color || '#e8452c';
    const list = () => (this.target === 'master' ? store.project.master.effects : app.track(s.track.id)?.effects || []);
    const find = () => list().find((f) => f.id === fx.id);
    const power = h('button', { class: 'ib' + (fx.on ? ' on' : ''), title: fx.on ? 'オフにする' : 'オンにする', 'aria-pressed': String(fx.on), 'aria-label': def.name + ' のオン/オフ' }, icon('power'));
    power.addEventListener('click', () => store.change(fx.on ? 'エフェクトをオフ' : 'エフェクトをオン', () => (find().on = !find().on), 'devices'));
    const more = h('button', { class: 'ib', title: 'メニュー', 'aria-label': def.name + ' のメニュー' }, icon('more'));
    more.addEventListener('click', () => {
      const n = list().length;
      menu(more, [
        { label: '左へ移動', icon: 'chevL', disabled: i === 0, onClick: () => this.moveFx(s, fx.id, -1) },
        { label: '右へ移動', icon: 'chevR', disabled: i === n - 1, onClick: () => this.moveFx(s, fx.id, 1) },
        { label: '初期値に戻す', icon: 'undo', onClick: () => store.change('エフェクトを初期化', () => (find().p = { ...def.defaults }), 'devices') },
        { sep: true },
        { label: '削除', icon: 'trash', onClick: () => store.change('エフェクトを削除', () => list().splice(list().indexOf(find()), 1), 'devices') },
      ], { owner: more });
    });
    const body = h('div', { class: 'dev-body' });
    for (const pd of def.params) {
      if (pd.type === 'enum') {
        body.append(pick(pd, fx.p[pd.key], (v) => store.change(pd.label, () => (find().p[pd.key] = v), pd.key === 'mode' ? 'devices' : 'param')));
        continue;
      }
      body.append(this.paramKnob({ ...pd, dflt: def.defaults[pd.key] }, () => find()?.p[pd.key], (v) => (find().p[pd.key] = v), { color, label: `${def.name}：${pd.label}` }));
    }
    return h('section', { class: 'dev dev-fx' + (fx.on ? '' : ' off'), 'aria-label': def.name },
      h('div', { class: 'dev-head' }, power, h('b', { text: def.name }), more),
      body);
  }

  moveFx(s, id, dir) {
    const { app } = this;
    app.store.change('エフェクトを移動', () => {
      const list = this.target === 'master' ? app.store.project.master.effects : app.track(s.track.id).effects;
      const i = list.findIndex((f) => f.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
    }, 'devices');
  }

  addCard(s) {
    const { app } = this;
    const sel = h('select', { 'aria-label': 'エフェクトを追加' },
      h('option', { value: '', text: 'エフェクトを選ぶ…', selected: true }),
      FX_ORDER.map((k) => h('option', { value: k, text: FX_TYPES[k].name })));
    sel.addEventListener('change', () => {
      const type = sel.value;
      if (!type) return;
      app.store.change('エフェクトを追加', () => {
        const list = this.target === 'master' ? app.store.project.master.effects : app.track(s.track.id).effects;
        list.push(newFx(type));
      }, 'devices');
    });
    return h('section', { class: 'dev dev-add-card', 'aria-label': 'エフェクトを追加' },
      h('div', { class: 'dev-head' }, icon('plus'), h('b', { text: 'エフェクトを追加' })),
      h('div', { class: 'dev-add' },
        h('p', { text: `「${s.label}」の音の通り道に、左から順にかかります。` }),
        sel,
        s.track ? h('button', { class: 'btn ghost', onclick: () => this.showMaster(true) }, icon('sliders'), 'マスターを表示') : null));
  }
}

export { TYPE_LABEL };
