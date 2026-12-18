// KANADE DAW：画面全体の組み立てと、各パーツから呼ばれる操作
import { Store } from './core/store.js';
import { Engine } from './audio/engine.js';
import { buildDemo, DEMO_RISER_SECONDS } from './core/demo.js';
import { generatedAsset, decodeAsset, assetFromBuffer } from './audio/assets.js';
import {
  newProject, newTrack, newMidiClip, newAudioClip, newNote, findClip, findTrack, clipLen, isAudioClip,
  cloneClip, cloneTrack,
} from './core/model.js';
import { barLength, clamp, fmtPos, fmtTime, deepClone } from './core/util.js';
import { $, h, fillIcons, MOD } from './ui/dom.js';
import { toast, menuButton, modal, confirmDialog, promptDialog } from './ui/dialogs.js';
import { setMeter } from './ui/controls.js';
import { TrackHeaders } from './ui/tracks.js';
import { Arrange } from './ui/arrange.js';
import { Editor } from './ui/editor.js';
import { Devices } from './ui/devices.js';
import { Mixer } from './ui/mixer.js';
import { installKeys } from './ui/keys.js';
import { platform, initPlatform, saveFile, setupDesktop } from './io/platform.js';
import { serializeProject, parseProject } from './io/projectfile.js';
import { AutoSave } from './io/autosave.js';
import { exportDialog, safeName } from './io/exporter.js';
import { importMidi } from './io/midi.js';
import { MicRecorder } from './io/record.js';
import { SYNTH_PRESETS } from './audio/instruments.js';

const SNAPS = [['bar', '1小節'], [1, '1/4'], [0.5, '1/8'], [0.25, '1/16'], [0.125, '1/32'], [1 / 3, '3連 1/8'], [1 / 6, '3連 1/16'], [0, 'オフ']];
const TIMESIGS = [[4, 4], [3, 4], [2, 4], [5, 4], [6, 8], [7, 8], [12, 8]];
const KIND_PARTS = {
  all: ['topbar', 'headers', 'arrange', 'ruler', 'editor', 'devices', 'mixer'],
  tracks: ['topbar', 'headers', 'arrange', 'editor', 'devices', 'mixer'],
  mix: ['headers', 'mixer'],
  clips: ['arrange', 'editor'],
  notes: ['arrange', 'editor'],
  param: [],
  devices: ['devices'],
  selection: ['headers', 'arrange', 'editor', 'devices', 'mixer'],
  transport: ['topbar', 'arrange', 'ruler', 'editor'],
};
const AUDIO_EXT = ['wav', 'wave', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'aif', 'aiff', 'webm', 'opus'];

class App {
  constructor() {
    this.store = new Store();
    this.engine = new Engine(this.store);
    this.ppb = 24;
    this.trackH = 72;
    this.focus = 'arrange';
    this.dirty = new Set();
    this.raf = 0;
    this.meterUntil = 0;
    this.loopRunning = false;
    this.recording = null;
    this.installState = null;
    this.hintTimer = 0;

    this.readMetrics();
    this.headers = new TrackHeaders(this);
    this.arrange = new Arrange(this);
    this.editor = new Editor(this);
    this.devices = new Devices(this);
    this.mixer = new Mixer(this);
    this.autosave = new AutoSave(this);
    this.setupTopbar();
    this.setupDock();
    installKeys(this);

    this.store.on('change', (kind) => this.invalidate(...(KIND_PARTS[kind] || KIND_PARTS.all)));
    this.store.on('history', () => this.invalidate('topbar'));
    this.store.on('commit', () => this.autosave.schedule());
    this.store.on('load', () => this.autosave.schedule());
    for (const ev of ['play', 'stop', 'position', 'loop']) this.engine.on(ev, () => {
      this.invalidate('topbar');
      this.wake(ev === 'stop' ? 1500 : 0);
      this.updateLcd();
      this.updatePlayheads();
    });
    this.engine.on('ready', () => this.invalidate('topbar'));
    window.addEventListener('resize', () => {
      if (this.readMetrics()) this.invalidate('arrange', 'headers');
    });
    // 最初の操作で音声を有効にする（ブラウザの自動再生制限）
    const unlock = () => {
      this.engine.resume();
      if (this.engine.ready) {
        document.removeEventListener('pointerdown', unlock, true);
        document.removeEventListener('keydown', unlock, true);
      }
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
  }

  readMetrics() {
    const th = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--track-h')) || 72;
    const changed = th !== this.trackH;
    this.trackH = th;
    return changed;
  }

  // ------------------------------------------------------------ 描画の予約
  invalidate(...parts) {
    for (const p of parts) this.dirty.add(p);
    if (!this.raf) this.raf = requestAnimationFrame(() => this.flush());
  }

  flush() {
    this.raf = 0;
    const d = this.dirty;
    this.dirty = new Set();
    const tab = this.store.ui.tab;
    if (d.has('topbar')) this.renderTopbar();
    if (d.has('headers')) this.headers.render();
    if (d.has('arrange')) this.arrange.render();
    if (d.has('ruler') || d.has('arrange')) this.arrange.drawRuler();
    // 隠れているパネルは、タブを開いたとき（setTab）に描く
    if (d.has('editor') && tab === 'editor') this.editor.render();
    if (d.has('devices') && tab === 'devices') this.devices.render();
    if (d.has('mixer') && tab === 'mixer') this.mixer.render();
    this.updatePlayheads();
  }

  renderAll() {
    this.invalidate(...KIND_PARTS.all);
  }

  // ------------------------------------------------------------ 毎フレームの更新（再生位置・メーター）
  wake(ms = 0) {
    this.meterUntil = Math.max(this.meterUntil, performance.now() + ms);
    if (!this.loopRunning) {
      this.loopRunning = true;
      requestAnimationFrame(() => this.loop());
    }
  }

  loop() {
    const playing = this.engine.playing;
    const now = performance.now();
    const beat = this.engine.currentBeat();
    this.updateLcd(beat);
    this.updatePlayheads(beat, playing);
    if (playing && this.store.ui.follow) this.arrange.follow(beat);
    const active = this.engine.ready && (playing || now < this.meterUntil);
    this.frameNo = (this.frameNo || 0) + 1;
    if (this.frameNo % 2 === 0 || !active) this.meters(active);
    if (playing || now < this.meterUntil + 400 || this.recording) requestAnimationFrame(() => this.loop());
    else {
      this.loopRunning = false;
      this.meters(false);
    }
  }

  meters(active) {
    this.headers.meters(active);
    if (this.store.ui.tab === 'mixer') this.mixer.meters(active);
    setMeter(this.masterMeter, active ? this.engine.levels('master') : null);
  }

  updatePlayheads(beat = this.engine.currentBeat(), playing = this.engine.playing) {
    this.arrange.updatePlayhead(beat);
    if (this.store.ui.tab === 'editor') this.editor.updatePlayhead(beat, playing);
  }

  updateLcd(beat = this.engine.currentBeat()) {
    const p = this.store.project;
    const pos = fmtPos(beat, p.timeSig);
    if (pos !== this._lcdPos) {
      this._lcdPos = pos;
      this.lcdPos.textContent = pos;
    }
    const t = fmtTime((Math.max(0, beat) * 60) / p.bpm);
    if (t !== this._lcdTime) {
      this._lcdTime = t;
      this.lcdTime.textContent = t;
    }
  }

  // ------------------------------------------------------------ 上のバー
  setupTopbar() {
    this.lcdPos = $('#lcd-pos');
    this.lcdTime = $('#lcd-time');
    this.masterMeter = { _bars: [$('#mm-l'), $('#mm-r')], _last: [-1, -1] };
    $('#t-play').addEventListener('click', () => this.togglePlay());
    $('#t-stop').addEventListener('click', () => this.stop());
    $('#t-home').addEventListener('click', () => this.goHome());
    $('#t-rec').addEventListener('click', () => this.toggleRecord());
    $('#t-loop').addEventListener('click', () => this.toggleLoop());
    $('#t-metro').addEventListener('click', () => this.toggleMetronome());
    $('#t-follow').addEventListener('click', () => this.toggleFollow());
    $('#t-keys').addEventListener('click', () => this.toggleKeyboard());
    $('#t-undo').addEventListener('click', () => this.undo());
    $('#t-redo').addEventListener('click', () => this.redo());
    $('#t-export').addEventListener('click', () => this.exportDialog());
    $('#z-in').addEventListener('click', () => this.zoomBy(1.4));
    $('#z-out').addEventListener('click', () => this.zoomBy(1 / 1.4));
    $('#proj-name').addEventListener('click', () => this.renameProject());
    $('#t-keys').title = 'パソコンのキーボードで演奏（M）';

    const bpm = $('#bpm');
    bpm.addEventListener('change', () => this.setBpm(parseFloat(bpm.value)));
    bpm.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') bpm.blur();
    });
    const ts = $('#ts');
    for (const [n, d] of TIMESIGS) ts.append(h('option', { value: `${n}/${d}`, text: `${n}/${d}` }));
    ts.addEventListener('change', () => {
      const [n, d] = ts.value.split('/').map(Number);
      this.store.change('拍子', (p) => (p.timeSig = [n, d]), 'transport');
    });
    const snap = $('#snap');
    for (const [v, label] of SNAPS) snap.append(h('option', { value: String(v), text: label }));
    snap.addEventListener('change', () => {
      const v = snap.value === 'bar' ? 'bar' : parseFloat(snap.value);
      this.store.ui.snap = v;
      this.invalidate('arrange', 'editor');
    });

    menuButton($('#m-file'), () => this.fileMenu());
    menuButton($('#m-edit'), () => this.editMenu());
    menuButton($('#add-track'), () => this.addTrackMenu());
  }

  renderTopbar() {
    const p = this.store.project;
    const ui = this.store.ui;
    const playing = this.engine.playing;
    $('#proj-name').textContent = p.name;
    const tog = (id, on) => {
      const el = $(id);
      el.classList.toggle('on', !!on);
      el.setAttribute('aria-pressed', String(!!on));
    };
    tog('#t-play', playing);
    tog('#t-rec', !!this.recording);
    tog('#t-loop', p.loop.enabled);
    tog('#t-metro', p.metronome);
    tog('#t-follow', ui.follow);
    tog('#t-keys', ui.keyboard);
    const bpm = $('#bpm');
    if (document.activeElement !== bpm) bpm.value = String(Math.round(p.bpm * 100) / 100);
    $('#ts').value = p.timeSig.join('/');
    $('#snap').value = String(ui.snap);
    const u = $('#t-undo'), r = $('#t-redo');
    u.disabled = !this.store.canUndo;
    r.disabled = !this.store.canRedo;
    const ul = this.store.undoStack.at(-1)?.label, rl = this.store.redoStack.at(-1)?.label;
    u.title = ul ? `元に戻す：${ul}（${MOD}Z）` : '元に戻す';
    r.title = rl ? `やり直し：${rl}（${MOD}Shift+Z）` : 'やり直し';
  }

  fileMenu() {
    const items = [
      { label: '新規プロジェクト', icon: 'file', onClick: () => this.newProject() },
      { label: 'デモ曲を開く', icon: 'note', onClick: () => this.openDemo() },
      { label: 'プロジェクトを開く…', icon: 'folder', key: MOD + 'O', onClick: () => this.pickFiles('project') },
      { label: 'プロジェクトを保存', icon: 'save', key: MOD + 'S', onClick: () => this.saveProject() },
      { label: '曲名を変更…', icon: 'edit', onClick: () => this.renameProject() },
      { sep: true },
      { label: '音声ファイルを読み込む…', icon: 'wave', onClick: () => this.pickFiles('audio') },
      { label: 'MIDI ファイルを読み込む…', icon: 'midi', onClick: () => this.pickFiles('midi') },
      { label: 'MIDI キーボードをつなぐ', icon: 'piano', onClick: () => this.connectMidi() },
      { sep: true },
      { label: '書き出し（WAV / MIDI）…', icon: 'download', onClick: () => this.exportDialog() },
    ];
    const d = platform.desktop;
    if (this.installState === 'available') items.push({ label: 'デスクトップアプリとしてインストール', icon: 'install', onClick: () => this.installApp() });
    else if (this.installState === 'installed' && d?.install?.open) items.push({ label: 'デスクトップアプリで開く', icon: 'install', onClick: () => this.installApp() });
    items.push({ sep: true }, { label: '使い方とショートカット', icon: 'help', onClick: () => this.helpDialog() }, { label: 'このソフトについて', icon: 'info', onClick: () => this.aboutDialog() });
    return items;
  }

  editMenu() {
    const s = this.store;
    const ed = this.focus === 'editor';
    const hasSel = ed ? s.ui.selNotes.size > 0 : s.ui.selClips.size > 0;
    return [
      { label: '元に戻す', icon: 'undo', key: MOD + 'Z', disabled: !s.canUndo, onClick: () => this.undo() },
      { label: 'やり直し', icon: 'redo', key: MOD + 'Shift+Z', disabled: !s.canRedo, onClick: () => this.redo() },
      { sep: true },
      { header: ed ? 'ノート' : 'クリップ' },
      { label: 'カット', icon: 'cut', key: MOD + 'X', disabled: !hasSel, onClick: () => this.cut() },
      { label: 'コピー', icon: 'copy', key: MOD + 'C', disabled: !hasSel, onClick: () => this.copy() },
      { label: '貼り付け', icon: 'paste', key: MOD + 'V', disabled: !s.ui.clipboard, onClick: () => this.paste() },
      { label: '複製', icon: 'dup', key: MOD + 'D', disabled: !hasSel, onClick: () => this.duplicate() },
      { label: '削除', icon: 'trash', key: 'Delete', disabled: !hasSel, onClick: () => this.deleteSelection() },
      { label: 'すべて選択', key: MOD + 'A', onClick: () => this.selectAll() },
      { sep: true },
      { label: '再生位置でクリップを分割', icon: 'split', key: MOD + 'E', onClick: () => this.splitClips() },
      { label: 'ノートをクオンタイズ', icon: 'quant', key: 'Q', disabled: !s.editing || isAudioClip(s.editing.clip), onClick: () => this.editor.pr.quantize() },
    ];
  }

  addTrackMenu() {
    return [
      { label: 'ドラム', icon: 'drum', onClick: () => this.addTrack('drum') },
      { label: 'オーディオ（録音・音声ファイル）', icon: 'wave', onClick: () => this.addTrack('audio') },
      { header: 'シンセ（音色を選ぶ）' },
      ...SYNTH_PRESETS.map((pr) => ({ label: pr.name, icon: 'piano', onClick: () => this.addTrack('synth', { preset: pr.id, name: pr.name }) })),
    ];
  }

  // ------------------------------------------------------------ 下のパネル
  setupDock() {
    const tabs = $('#dock-tabs');
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (b) this.setTab(b.dataset.tab);
    });
    tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const order = ['editor', 'devices', 'mixer'];
      const i = order.indexOf(this.store.ui.tab);
      const n = order[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3];
      this.setTab(n);
      tabs.querySelector(`[data-tab="${n}"]`).focus();
      e.preventDefault();
    });
    for (const b of tabs.querySelectorAll('button[data-tab]')) {
      b.id = 'tab-' + b.dataset.tab;
      b.setAttribute('aria-controls', 'p-' + b.dataset.tab);
      $('#p-' + b.dataset.tab).setAttribute('aria-labelledby', b.id);
    }
    // 仕切りのドラッグで高さを変える
    const sp = $('#splitter');
    const ws = $('#workspace');
    const setH = (px) => {
      const max = ws.clientHeight - 100;
      const v = clamp(px, 44, Math.max(44, max));
      ws.style.setProperty('--dock-h', v + 'px');
      sp.setAttribute('aria-valuenow', String(Math.round(v)));
    };
    sp.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      const y0 = e.clientY;
      const h0 = $('#dock').getBoundingClientRect().height;
      const mv = (ev) => setH(h0 - (ev.clientY - y0));
      const up = () => {
        sp.removeEventListener('pointermove', mv);
        sp.removeEventListener('pointerup', up);
      };
      sp.addEventListener('pointermove', mv);
      sp.addEventListener('pointerup', up);
    });
    sp.addEventListener('dblclick', () => {
      const h0 = $('#dock').getBoundingClientRect().height;
      if (h0 > 60) {
        this._dockH = h0;
        setH(44);
      } else setH(this._dockH || ws.clientHeight * 0.42);
    });
    sp.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const h0 = $('#dock').getBoundingClientRect().height;
      setH(h0 + (e.key === 'ArrowUp' ? 24 : -24));
    });
  }

  setTab(tab) {
    const ui = this.store.ui;
    ui.tab = tab;
    for (const b of $('#dock-tabs').querySelectorAll('button[data-tab]')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const id of ['editor', 'devices', 'mixer']) $('#p-' + id).classList.toggle('on', id === tab);
    if (tab === 'editor') this.editor.render();
    if (tab === 'devices') this.devices.render();
    if (tab === 'mixer') this.mixer.render();
    this.updatePlayheads();
  }

  // ------------------------------------------------------------ 選択
  track(id) {
    return findTrack(this.store.project, id);
  }
  select(kind) {
    this.store.select(kind);
  }
  selectTrack(id) {
    const ui = this.store.ui;
    if (ui.selTrack === id && this.devices.target === 'track') return;
    ui.selTrack = id;
    this.devices.target = 'track';
    this.select();
  }
  openClip(id, showTab = false) {
    const f = findClip(this.store.project, id);
    if (!f) return;
    const ui = this.store.ui;
    if (ui.editClip !== id) ui.selNotes.clear();
    ui.editClip = id;
    ui.selTrack = f.track.id;
    ui.selClips = new Set([id]);
    this.devices.target = 'track';
    if (showTab && ui.tab !== 'editor') this.setTab('editor');
    this.focus = 'editor';
    this.select();
  }
  clearSelection() {
    const ui = this.store.ui;
    if (this.focus === 'editor' && ui.selNotes.size) ui.selNotes.clear();
    else ui.selClips.clear();
    this.select();
  }

  // ------------------------------------------------------------ スナップ・ズーム
  snapUnit(view = 'arrange') {
    const s = this.store.ui.snap;
    let u = s === 'bar' ? barLength(this.store.project.timeSig) : s;
    if (!u) return 0;
    if (view === 'arrange') while (u * this.ppb < 8) u *= 2;
    return u;
  }
  snapBeat(b, mode = 'round', view = 'arrange') {
    const u = this.snapUnit(view);
    if (!u) return Math.round(b * 1e4) / 1e4;
    const q = mode === 'floor' ? Math.floor(b / u + 1e-6) : Math.round(b / u);
    return Math.round(q * u * 1e6) / 1e6;
  }
  setZoom(ppb, anchorX) {
    ppb = clamp(ppb, 3, 240);
    const sc = this.arrange.scroller;
    if (anchorX === undefined) anchorX = sc.clientWidth / 2;
    const beat = (sc.scrollLeft + anchorX) / this.ppb;
    this.ppb = ppb;
    this.arrange.render();
    sc.scrollLeft = Math.max(0, beat * ppb - anchorX);
    this.arrange.draw();
    this.arrange.drawRuler();
    this.updatePlayheads();
  }
  zoomBy(f) {
    if (this.focus === 'editor' && this.editor.mode === 'pr') this.editor.pr.zoom(this.editor.pr.ppb * f, this.editor.pr.scroll.clientWidth / 2);
    else this.setZoom(this.ppb * f);
  }

  // ------------------------------------------------------------ 再生
  async ensureAudio() {
    try {
      await this.engine.resume();
    } catch (err) {
      console.warn(err);
    }
  }
  async togglePlay() {
    await this.ensureAudio();
    if (this.engine.playing) this.stop();
    else this.engine.play();
    this.wake();
  }
  stop() {
    if (this.recording) this.finishRecording();
    this.engine.stop();
  }
  goHome() {
    this.engine.seek(0);
    this.arrange.scroller.scrollLeft = 0;
  }
  seek(beat) {
    this.engine.seek(beat);
  }
  stepPlayhead(dir) {
    const bar = barLength(this.store.project.timeSig);
    const b = this.engine.currentBeat();
    const n = dir > 0 ? Math.floor(b / bar + 1e-6) + 1 : Math.ceil(b / bar - 1e-6) - 1;
    this.seek(Math.max(0, n * bar));
  }
  toggleLoop() {
    this.store.change('ループ', (p) => (p.loop.enabled = !p.loop.enabled), 'transport');
  }
  toggleMetronome() {
    this.store.project.metronome = !this.store.project.metronome;
    this.store.live('transport');
    this.autosave.schedule();
  }
  toggleFollow() {
    this.store.ui.follow = !this.store.ui.follow;
    this.invalidate('topbar');
  }
  toggleKeyboard() {
    const ui = this.store.ui;
    ui.keyboard = !ui.keyboard;
    if (!ui.keyboard) this.releaseKeys?.();
    this.invalidate('topbar');
    this.showKeyboardHint();
  }
  showKeyboardHint() {
    let el = $('.kbd-hint');
    const ui = this.store.ui;
    if (!ui.keyboard) {
      el?.remove();
      return;
    }
    if (!el) {
      el = h('div', { class: 'kbd-hint', role: 'status' });
      document.body.append(el);
    }
    const t = this.playTarget();
    el.textContent = '';
    el.append(h('b', { text: 'キーボードで演奏中' }), ` ${t ? '「' + t.name + '」' : ''} A〜' で C${ui.octave}〜F${ui.octave + 1}・Z / X でオクターブ・M で終了`);
  }
  setBpm(v) {
    if (!Number.isFinite(v)) return this.invalidate('topbar');
    v = clamp(Math.round(v * 100) / 100, 30, 300);
    if (v === this.store.project.bpm) return this.invalidate('topbar');
    this.store.change('テンポ', (p) => (p.bpm = v), 'transport');
  }
  renameProject() {
    promptDialog({ title: '曲名', value: this.store.project.name, ok: '変更' }).then((v) => {
      if (v) this.store.change('曲名', (p) => (p.name = v), 'transport');
    });
  }

  // ------------------------------------------------------------ 演奏入力（鍵盤・MIDI）
  playTarget() {
    const p = this.store.project;
    const armed = p.tracks.find((t) => t.arm && t.type !== 'audio');
    const t = armed || this.store.selectedTrack;
    return t && t.type !== 'audio' ? t : null;
  }
  noteOn(trackId, midi, vel = 0.8) {
    if (!this.engine.ready) this.engine.resume();
    this.engine.noteOn(trackId, midi, vel);
    this.wake(1500);
    const r = this.recording;
    if (r && r.kind === 'midi' && r.trackId === trackId) r.held.set(midi, { pitch: midi, start: this.engine.heardBeat(), vel });
  }
  noteOff(trackId, midi) {
    this.engine.noteOff(trackId, midi);
    this.wake(1500);
    const r = this.recording;
    if (r && r.kind === 'midi' && r.trackId === trackId) this.recNoteOff(midi);
  }
  preview(trackId, midi, vel = 0.8, dur = 0.3) {
    if (!this.engine.ready) this.engine.resume();
    this.engine.preview(trackId, midi, vel, dur);
    this.wake(1200);
  }
  pianoOn(m, vel) {
    const t = this.playTarget();
    if (!t) {
      if (!this._warnedTarget) toast('シンセかドラムのトラックを選ぶと演奏できます');
      this._warnedTarget = true;
      return;
    }
    this.noteOn(t.id, m, vel);
  }
  pianoOff(m) {
    const t = this.playTarget();
    if (t) this.noteOff(t.id, m);
  }
  async connectMidi() {
    if (!navigator.requestMIDIAccess) {
      toast('このブラウザは MIDI キーボードに対応していません', { error: true });
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess();
      const attach = () => {
        let n = 0;
        for (const input of access.inputs.values()) {
          n++;
          input.onmidimessage = (e) => {
            const [st, d1, d2] = e.data;
            const cmd = st & 0xf0;
            if (cmd === 0x90 && d2 > 0) this.pianoOn(d1, d2 / 127);
            else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) this.pianoOff(d1);
          };
        }
        return n;
      };
      const n = attach();
      access.onstatechange = () => attach();
      toast(n ? `MIDI キーボードを ${n} 台つなぎました。選んだトラックで鳴ります` : 'MIDI キーボードが見つかりません。つないでからもう一度お試しください');
    } catch {
      toast('この画面では MIDI キーボードを使えません', { error: true });
    }
  }

  // ------------------------------------------------------------ 録音
  async toggleRecord() {
    if (this.recording) {
      this.stop();
      return;
    }
    await this.ensureAudio();
    const p = this.store.project;
    let t = p.tracks.find((x) => x.arm) || this.store.selectedTrack;
    if (!t) {
      toast('録音するトラックを選んでください');
      return;
    }
    if (!t.arm) {
      for (const x of p.tracks) x.arm = x.id === t.id;
      this.store.live('mix');
    }
    if (t.type === 'audio') {
      const mic = new MicRecorder();
      try {
        await mic.start();
      } catch {
        const where = platform.inArtifact ? 'この画面ではマイクを使えません。「このソフトについて」から単体版を保存してブラウザで開くと録音できます。' : 'マイクを使えませんでした。ブラウザのマイクの許可を確認してください。';
        toast(where, { error: true, ms: 8000 });
        return;
      }
      const wasPlaying = this.engine.playing;
      if (!wasPlaying) this.engine.play();
      const startBeat = wasPlaying ? this.engine.currentBeat() : this.engine.playStart;
      this.recording = { kind: 'audio', trackId: t.id, mic, startBeat, lead: wasPlaying ? 0 : (performance.now() - mic.t0) / 1000 + 0.06 };
    } else {
      if (!this.engine.playing) this.engine.play();
      this.recording = { kind: 'midi', trackId: t.id, held: new Map(), notes: [] };
      if (!this.store.ui.keyboard) toast(`録音中：MIDI キーボードか、M キーでパソコンのキーボードを鍵盤にして「${t.name}」を弾いてください`);
    }
    this.invalidate('topbar');
    this.wake();
  }

  recNoteOff(midi) {
    const r = this.recording;
    const o = r.held.get(midi);
    if (!o) return;
    r.held.delete(midi);
    let e = this.engine.heardBeat();
    if (e <= o.start) e = Math.max(o.start + 0.125, this.store.project.loop.end);
    r.notes.push({ ...o, dur: Math.max(0.05, e - o.start) });
  }

  finishRecording() {
    const r = this.recording;
    this.recording = null;
    this.invalidate('topbar');
    if (!r) return;
    const p = this.store.project;
    const bar = barLength(p.timeSig);
    if (r.kind === 'midi') {
      for (const m of [...r.held.keys()]) {
        this.recording = r;
        this.recNoteOff(m);
        this.recording = null;
      }
      if (!r.notes.length) {
        toast('ノートは記録されませんでした');
        return;
      }
      const lo = Math.min(...r.notes.map((n) => n.start));
      const hi = Math.max(...r.notes.map((n) => n.start + n.dur));
      const cs = Math.floor(lo / bar) * bar;
      const ce = Math.max(cs + bar, Math.ceil(hi / bar - 1e-6) * bar);
      const clip = newMidiClip(cs, ce - cs, '録音');
      for (const n of r.notes) clip.notes.push(newNote(n.pitch, n.start - cs, n.dur, Math.round(n.vel * 100) / 100));
      this.store.change('録音', () => this.track(r.trackId)?.clips.push(clip), 'clips');
      this.openClip(clip.id, true);
      toast(`${r.notes.length} 個のノートを記録しました（Q でクオンタイズ）`);
      return;
    }
    r.mic.stop().then((buffer) => {
      if (!buffer) {
        toast('録音できませんでした', { error: true });
        return;
      }
      const n = this.store.project.tracks.reduce((a, t) => a + t.clips.filter(isAudioClip).length, 0) + 1;
      const asset = assetFromBuffer(buffer, `録音 ${n}`);
      this.store.assets.set(asset.id, asset);
      const clip = newAudioClip(r.startBeat, asset, p.bpm, `録音 ${n}`);
      clip.offsetSec = Math.min(Math.max(0, r.lead), Math.max(0, asset.duration - 0.05));
      clip.durSec = asset.duration - clip.offsetSec;
      this.store.change('録音', () => this.track(r.trackId)?.clips.push(clip), 'clips');
      this.openClip(clip.id, true);
    }).catch((err) => {
      console.error(err);
      toast('録音を保存できませんでした', { error: true });
    });
  }

  // ------------------------------------------------------------ トラック
  addTrack(type, opts = {}) {
    let id;
    this.store.change('トラックを追加', (p) => {
      const t = newTrack(type, p, opts);
      p.tracks.push(t);
      id = t.id;
    }, 'tracks');
    this.selectTrack(id);
    const i = this.store.project.tracks.length - 1;
    const sc = this.arrange.scroller;
    const y = i * this.trackH;
    if (y + this.trackH > sc.scrollTop + sc.clientHeight) sc.scrollTop = y + this.trackH - sc.clientHeight;
    if (type !== 'audio') this.preview(id, type === 'drum' ? 36 : 60, 0.8, 0.4);
    return id;
  }
  deleteTrack(id) {
    const t = this.track(id);
    if (!t) return;
    this.store.change('トラックを削除', (p) => (p.tracks = p.tracks.filter((x) => x.id !== id)), 'tracks');
    this.store.fixSelection();
    toast(`「${t.name}」を削除しました`, { action: () => this.undo() });
  }
  duplicateTrack(id) {
    const t = this.track(id);
    if (!t) return;
    let nid;
    this.store.change('トラックを複製', (p) => {
      const c = cloneTrack(t);
      c.name = (t.name + ' コピー').slice(0, 40);
      p.tracks.splice(p.tracks.indexOf(t) + 1, 0, c);
      nid = c.id;
    }, 'tracks');
    this.selectTrack(nid);
  }
  moveTrack(id, dir) {
    this.store.change('トラックを移動', (p) => {
      const i = p.tracks.findIndex((t) => t.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= p.tracks.length) return;
      [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]];
    }, 'tracks');
  }
  renameTrack(id) {
    const t = this.track(id);
    if (!t) return;
    promptDialog({ title: 'トラック名', value: t.name, ok: '変更', maxLength: 40 }).then((v) => {
      if (v) this.store.change('トラック名', () => (this.track(id).name = v), 'tracks');
    });
  }
  setTrackColor(id, color) {
    this.store.change('トラックの色', () => (this.track(id).color = color), 'tracks');
  }
  toggleTrackFlag(id, flag) {
    const t = this.track(id);
    if (!t) return;
    this.store.change(flag === 'mute' ? 'ミュート' : 'ソロ', () => (t[flag] = !t[flag]), 'mix');
  }
  toggleArm(id) {
    const p = this.store.project;
    const t = this.track(id);
    if (!t) return;
    const on = !t.arm;
    for (const x of p.tracks) x.arm = on && x.id === id;
    this.store.live('mix');
    this.autosave.schedule();
    if (on) toast(t.type === 'audio' ? `「${t.name}」にマイクの音を録音します（R で録音開始）` : `「${t.name}」に演奏を録音します（R で録音開始）`);
  }

  // ------------------------------------------------------------ クリップ
  createClip(trackId, beat, len) {
    const t = this.track(trackId);
    if (!t || t.type === 'audio') return null;
    const bar = barLength(this.store.project.timeSig);
    const c = newMidiClip(Math.max(0, beat), len || bar, t.type === 'drum' ? 'ビート' : t.name);
    this.store.change('クリップを作成', () => this.track(trackId).clips.push(c), 'clips');
    this.openClip(c.id, true);
    return c.id;
  }
  createClipAtPlayhead() {
    const t = this.store.selectedTrack;
    if (!t) return;
    const bar = barLength(this.store.project.timeSig);
    this.createClip(t.id, Math.floor(this.engine.currentBeat() / bar + 1e-6) * bar);
  }
  renameClip(id) {
    const f = findClip(this.store.project, id);
    if (!f) return;
    promptDialog({ title: 'クリップ名', value: f.clip.name, ok: '変更', maxLength: 40 }).then((v) => {
      if (v) this.store.change('クリップ名', () => (findClip(this.store.project, id).clip.name = v), 'clips');
    });
  }
  setClipLength(id, len) {
    this.store.change('クリップの長さ', () => {
      const f = findClip(this.store.project, id);
      if (f) f.clip.length = Math.max(0.25, len);
    }, 'clips');
  }
  deleteClips(ids = [...this.store.ui.selClips]) {
    if (!ids.length) return;
    const set = new Set(ids);
    this.store.change('クリップを削除', (p) => {
      for (const t of p.tracks) t.clips = t.clips.filter((c) => !set.has(c.id));
    }, 'clips');
    this.store.fixSelection();
    toast(ids.length > 1 ? `${ids.length} 個のクリップを削除しました` : 'クリップを削除しました', { action: () => this.undo() });
  }
  duplicateClips() {
    const p = this.store.project;
    const sel = [...this.store.ui.selClips].map((id) => findClip(p, id)).filter(Boolean);
    if (!sel.length) return false;
    const s0 = Math.min(...sel.map((f) => f.clip.start));
    const e0 = Math.max(...sel.map((f) => f.clip.start + clipLen(f.clip, p.bpm)));
    const span = e0 - s0;
    const made = [];
    this.store.change('クリップを複製', () => {
      for (const f of sel) {
        const c = cloneClip(f.clip);
        c.start = f.clip.start + span;
        f.track.clips.push(c);
        made.push(c.id);
      }
    }, 'clips');
    this.store.ui.selClips = new Set(made);
    if (made.length === 1 && this.store.ui.editClip) this.openClip(made[0]);
    else this.select();
    return true;
  }
  splitClips() {
    const p = this.store.project;
    const b = this.snapBeat(this.engine.currentBeat(), 'round', 'editor');
    let targets = [...this.store.ui.selClips].map((id) => findClip(p, id)).filter(Boolean);
    if (!targets.length) {
      const t = this.store.selectedTrack;
      if (t) targets = t.clips.map((clip) => ({ track: t, clip }));
    }
    targets = targets.filter((f) => b > f.clip.start + 1e-6 && b < f.clip.start + clipLen(f.clip, p.bpm) - 1e-6);
    if (!targets.length) {
      toast('再生位置にクリップがありません（分割したいクリップの上に再生位置を置いてください）');
      return;
    }
    const spb = 60 / p.bpm;
    const made = [];
    this.store.change('クリップを分割', () => {
      for (const { track, clip } of targets) {
        const d = b - clip.start;
        const right = cloneClip(clip);
        right.start = b;
        if (isAudioClip(clip)) {
          right.offsetSec = clip.offsetSec + d * spb;
          right.durSec = clip.durSec - d * spb;
          clip.durSec = d * spb;
        } else {
          right.offset = clip.offset + d;
          right.length = clip.length - d;
          clip.length = d;
        }
        track.clips.push(right);
        made.push(right.id);
      }
    }, 'clips');
    this.store.ui.selClips = new Set(made);
    this.select();
  }

  // ------------------------------------------------------------ 編集コマンド（フォーカスで切り替え）
  get noteFocus() {
    return this.focus === 'editor' && this.store.ui.tab === 'editor' && this.editor.mode === 'pr';
  }
  copy() {
    if (this.noteFocus) {
      if (this.editor.pr.copy()) toast('ノートをコピーしました');
      return;
    }
    const p = this.store.project;
    const sel = [...this.store.ui.selClips].map((id) => findClip(p, id)).filter(Boolean);
    if (!sel.length) return;
    const s0 = Math.min(...sel.map((f) => f.clip.start));
    this.store.ui.clipboard = { kind: 'clips', items: sel.map((f) => ({ ti: p.tracks.indexOf(f.track), type: f.track.type, clip: deepClone(f.clip), rel: f.clip.start - s0 })) };
    toast(sel.length > 1 ? `${sel.length} 個のクリップをコピーしました` : 'クリップをコピーしました');
  }
  cut() {
    if (this.noteFocus) {
      if (this.editor.pr.copy()) this.editor.pr.deleteNotes();
      return;
    }
    if (!this.store.ui.selClips.size) return;
    this.copy();
    this.deleteClips();
  }
  paste(at) {
    const cb = this.store.ui.clipboard;
    if (!cb) return;
    if (cb.kind === 'notes') {
      if (this.editor.mode === 'pr') this.editor.pr.paste();
      return;
    }
    const p = this.store.project;
    const beat = at ?? this.snapBeat(this.engine.currentBeat(), 'floor');
    const selT = this.store.selectedTrack;
    const single = new Set(cb.items.map((it) => it.ti)).size === 1;
    const made = [];
    this.store.change('貼り付け', () => {
      for (const it of cb.items) {
        let t = single && selT && (selT.type === 'audio') === (it.type === 'audio') ? selT : p.tracks[it.ti];
        if (!t || (t.type === 'audio') !== (it.type === 'audio')) t = p.tracks.find((x) => (x.type === 'audio') === (it.type === 'audio'));
        if (!t) continue;
        const c = cloneClip(it.clip);
        c.start = beat + it.rel;
        t.clips.push(c);
        made.push(c.id);
      }
    }, 'clips');
    this.store.ui.selClips = new Set(made);
    this.select();
  }
  duplicate() {
    if (this.noteFocus) this.editor.pr.duplicate();
    else this.duplicateClips();
  }
  selectAll(area) {
    if ((area || (this.noteFocus ? 'editor' : 'arrange')) === 'editor') {
      this.editor.pr.selectAll();
      return;
    }
    const ids = [];
    for (const t of this.store.project.tracks) for (const c of t.clips) ids.push(c.id);
    this.store.ui.selClips = new Set(ids);
    this.select();
  }
  deleteSelection() {
    // ピアノロールを触っている間はノートだけを消す（何も選んでいなければ何もしない）
    if (this.noteFocus) {
      if (this.store.ui.selNotes.size) this.editor.pr.deleteNotes();
    } else if (this.store.ui.selClips.size) this.deleteClips();
  }
  undo() {
    if (this.recording) return;
    const label = this.store.undo();
    if (label) toast(`元に戻しました：${label}`, { ms: 1400, key: 'history' });
  }
  redo() {
    const label = this.store.redo();
    if (label) toast(`やり直しました：${label}`, { ms: 1400, key: 'history' });
  }

  // ------------------------------------------------------------ ファイル
  pickFiles(kind = 'any', opts = {}) {
    const accept = {
      audio: 'audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aif,.aiff',
      midi: '.mid,.midi,audio/midi,audio/x-midi',
      project: '.json,application/json',
      any: 'audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aif,.aiff,.mid,.midi,.json',
    }[kind];
    const inp = h('input', { type: 'file', accept, multiple: kind !== 'project', style: { display: 'none' } });
    inp.addEventListener('change', () => {
      const files = [...inp.files];
      inp.remove();
      if (files.length) this.importFiles(files, opts);
    });
    document.body.append(inp);
    inp.click();
  }

  async importFiles(files, opts = {}) {
    for (const f of files) {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      try {
        if (ext === 'json') await this.openProjectFile(f);
        else if (ext === 'mid' || ext === 'midi' || ext === 'smf') await this.importMidiFile(f, opts);
        else if (AUDIO_EXT.includes(ext) || f.type.startsWith('audio/')) await this.importAudioFile(f, opts);
        else toast(`「${f.name}」は読み込めない形式です（音声・MIDI・プロジェクトファイルに対応）`, { error: true });
      } catch (err) {
        console.error(err);
        toast(err?.message || `「${f.name}」を読み込めませんでした`, { error: true });
      }
    }
  }

  async importAudioFile(f, { beat, trackIndex } = {}) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let asset;
    try {
      asset = await decodeAsset(bytes, f.name.replace(/\.[^.]+$/, '').slice(0, 40), f.type || 'audio/wav');
    } catch {
      throw new Error(`「${f.name}」を音声として読めませんでした（WAV・MP3・OGG・FLAC などに対応）`);
    }
    this.store.assets.set(asset.id, asset);
    const p = this.store.project;
    let tid = null;
    let clipId = null;
    const at = beat ?? this.snapBeat(this.engine.currentBeat(), 'floor');
    this.store.change('音声を読み込み', () => {
      let t = p.tracks[trackIndex];
      if (!t || t.type !== 'audio') t = this.store.selectedTrack?.type === 'audio' && trackIndex === undefined ? this.store.selectedTrack : null;
      if (!t) {
        t = newTrack('audio', p, { name: asset.name });
        p.tracks.push(t);
      }
      const c = newAudioClip(Math.max(0, at), asset, p.bpm);
      t.clips.push(c);
      tid = t.id;
      clipId = c.id;
    }, 'tracks');
    this.store.ui.selTrack = tid;
    this.store.ui.selClips = new Set([clipId]);
    this.select();
    toast(`「${asset.name}」（${fmtTime(asset.duration)}）を読み込みました`);
  }

  async importMidiFile(f, { beat } = {}) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let res;
    this.store.change('MIDI を読み込み', (p) => {
      res = importMidi(bytes, p, { at: beat ?? 0, name: f.name.replace(/\.[^.]+$/, '') });
    }, 'all');
    if (!res?.ids.length) {
      toast('MIDI ファイルにノートがありませんでした', { error: true });
      return;
    }
    this.selectTrack(res.ids[0]);
    toast(`MIDI から ${res.ids.length} トラックを読み込みました`);
  }

  async openProjectFile(f) {
    if (this.store.dirty && this.store.project.tracks.length) {
      const ok = await confirmDialog({ title: 'プロジェクトを開きますか？', message: '今の曲は自動保存されていますが、別のプロジェクトを開くと置き換わります。必要なら先に「プロジェクトを保存」してください。', ok: '開く' });
      if (!ok) return;
    }
    const text = await f.text();
    const { project, assets, missing } = await parseProject(text);
    this.loadProject(project, assets);
    toast(missing ? `「${project.name}」を開きました（音声 ${missing} 個を読めませんでした）` : `「${project.name}」を開きました`);
  }

  loadProject(project, assets, view) {
    if (this.recording) this.finishRecording();
    this.store.load(project, assets || new Map());
    this.devices.target = 'track';
    if (view) this.restoreView(view);
    else {
      const first = project.tracks.find((t) => t.clips.length && t.type !== 'audio');
      if (first) this.openClip(first.clips[0].id);
      this.arrange.scroller.scrollLeft = 0;
      this.arrange.scroller.scrollTop = 0;
    }
    this.renderAll();
  }

  viewState() {
    const ui = this.store.ui;
    return { ppb: this.ppb, editClip: ui.editClip, selTrack: ui.selTrack, tab: ui.tab, snap: ui.snap, stepView: ui.stepView };
  }
  restoreView(v) {
    const ui = this.store.ui;
    if (v.ppb) this.ppb = clamp(v.ppb, 3, 240);
    if (v.snap !== undefined) ui.snap = v.snap;
    if (v.stepView !== undefined) ui.stepView = v.stepView;
    if (v.selTrack && this.track(v.selTrack)) ui.selTrack = v.selTrack;
    if (v.editClip && findClip(this.store.project, v.editClip)) this.openClip(v.editClip);
    if (v.tab) this.setTab(v.tab);
  }

  async saveProject() {
    try {
      const text = serializeProject(this.store);
      const res = await saveFile(safeName(this.store.project.name) + '.json', text);
      if (res.status === 'saved') {
        this.store.dirty = false;
        toast(`「${res.name}」を保存しました`);
      } else toast('保存をキャンセルしました');
    } catch (err) {
      toast(err?.message || '保存できませんでした', { error: true });
    }
  }

  async newProject() {
    if (this.store.project.tracks.length) {
      const ok = await confirmDialog({ title: '新しいプロジェクトを作りますか？', message: '今の曲は置き換わります。残したい場合は先に「プロジェクトを保存」してください。', ok: '新規作成' });
      if (!ok) return;
    }
    const p = newProject();
    p.tracks.push(newTrack('drum', p, { name: 'ドラム' }));
    p.tracks.push(newTrack('synth', p, { name: 'シンセ', preset: 'pluck' }));
    this.loadProject(p, new Map());
    this.setTab('editor');
  }

  async openDemo(skipConfirm = false) {
    if (!skipConfirm && this.store.project.tracks.length) {
      const ok = await confirmDialog({ title: 'デモ曲を開きますか？', message: '今の曲は置き換わります。残したい場合は先に「プロジェクトを保存」してください。', ok: 'デモ曲を開く' });
      if (!ok) return;
    }
    const riser = generatedAsset('gen:riser:' + DEMO_RISER_SECONDS.toFixed(4), DEMO_RISER_SECONDS);
    const assets = new Map(riser ? [[riser.id, riser]] : []);
    const p = buildDemo(riser);
    this.loadProject(p, assets);
    const mel = p.tracks.find((t) => t.name === 'メロディ');
    if (mel) this.openClip(mel.clips[0].id);
    this.setTab('editor');
  }

  exportDialog() {
    if (this.recording) this.stop();
    exportDialog(this);
  }

  async installApp() {
    const ins = platform.desktop?.install;
    if (!ins) return;
    try {
      const r = this.installState === 'installed' && ins.open ? await ins.open() : await ins.request();
      if (r === 'installed') this.installState = 'installed';
      if (r === 'failed' || r === 'unavailable') toast('インストールできませんでした', { error: true });
    } catch {
      toast('インストールできませんでした', { error: true });
    }
  }

  // ------------------------------------------------------------ 説明
  helpDialog() {
    const rows = [
      ['Space', '再生 / 停止'],
      ['Home', '先頭へ'],
      ['R', '録音（録音待機のトラックへ）'],
      ['L', 'ループのオン / オフ'],
      ['C', 'メトロノーム'],
      ['M', 'パソコンのキーボードで演奏（A〜\' が鍵盤、Z / X でオクターブ）'],
      ['F', '再生位置に追従'],
      [`${MOD}Z / ${MOD}Shift+Z`, '元に戻す / やり直し'],
      [`${MOD}C / X / V`, 'コピー / カット / 貼り付け'],
      [`${MOD}D`, '複製'],
      [`${MOD}E`, '再生位置でクリップを分割'],
      [`${MOD}S`, 'プロジェクトを保存'],
      ['Delete', '選んだクリップ・ノートを削除'],
      ['Q', 'ノートをクオンタイズ'],
      ['↑ ↓（エディタ）', '移調（Shift で 1 オクターブ）'],
      ['＋ / −', 'ズーム（Ctrl＋ホイールでも）'],
      ['1 / 2 / 3', 'エディタ / 音源・エフェクト / ミキサー'],
      ['Alt＋ドラッグ', 'クリップやノートをコピーしながら移動'],
      ['Shift＋ドラッグ', 'グリッドに吸着しないで動かす'],
    ];
    const table = h('table', null, h('tbody', null, rows.map(([k, v]) => h('tr', null, h('td', null, h('kbd', { text: k })), h('td', { text: v })))));
    const steps = h('ol', { style: { margin: '0 0 12px', paddingLeft: '20px', color: 'var(--ink2)', lineHeight: '1.7' } },
      h('li', { text: 'トラックの空いた所をダブルクリックしてクリップを作る' }),
      h('li', { text: '下のエディタでノートを描く（ドラムはマス目をクリック）' }),
      h('li', { text: 'スペースキーで再生。ものさしの上の帯をドラッグするとループ範囲' }),
      h('li', { text: '「音源・エフェクト」で音色を、「ミキサー」で音量を整える' }),
      h('li', { text: '「書き出し」で WAV や MIDI に。「プロジェクトを保存」で続きから作業できる' }));
    modal({ title: '使い方とショートカット', body: h('div', null, steps, table) });
  }

  aboutDialog() {
    const lic = typeof __LICENSES__ !== 'undefined' ? __LICENSES__ : [];
    const body = h('div', null,
      h('p', { text: 'KANADE（奏）は、ブラウザだけで動く作曲ソフト（DAW）です。オープンソースの音声ライブラリを土台に、日本語の画面・独自の再生スケジューラ・シンセ・ドラム音源・エフェクト・書き出し機能を組み合わせて作りました。' }),
      h('table', null, h('tbody', null,
        h('tr', null, h('td', { text: 'Tone.js 15.1.22' }), h('td', null, '音の再生・エフェクトの土台（MIT ライセンス） ', h('a', { href: 'https://github.com/Tonejs/Tone.js', target: '_blank', rel: 'noopener', text: 'GitHub' }))),
        h('tr', null, h('td', { text: '@tonejs/midi 2.0.28' }), h('td', null, 'MIDI ファイルの読み書き（MIT ライセンス） ', h('a', { href: 'https://github.com/Tonejs/Midi', target: '_blank', rel: 'noopener', text: 'GitHub' }))),
        h('tr', null, h('td', { text: 'midi-file' }), h('td', { text: '@tonejs/midi が使う MIDI 解析（MIT ライセンス）' })))),
      lic.length ? h('details', { style: { marginTop: '12px' } }, h('summary', { text: 'ライセンス全文' }), ...lic.map((l) => h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '13px', color: 'var(--ink2)', userSelect: 'text' }, text: `■ ${l.name}\n${l.text}` }))) : null,
      h('p', { class: 'note', style: { marginTop: '12px' }, text: '作業中の曲はこのブラウザに自動保存されます。別の端末で続けるときは「プロジェクトを保存」したファイルを開いてください。' }));
    const actions = [{ label: '閉じる', primary: true }];
    if (platform.inArtifact) {
      actions.unshift({
        label: '単体版（HTML）を保存',
        ghost: true,
        onClick: async () => {
          try {
            const res = await fetch('kanade-daw.html');
            if (!res.ok) throw new Error();
            const text = await res.text();
            const r = await saveFile('kanade-daw.html', text);
            if (r.status === 'saved') toast('単体版を保存しました。ブラウザで開くとマイク録音も使えます');
          } catch (err) {
            toast(err?.message && err.code ? err.message : '単体版を保存できませんでした', { error: true });
          }
          return false;
        },
      });
    }
    modal({ title: 'このソフトについて', body, actions });
  }
}

// ------------------------------------------------------------ 起動
async function boot() {
  fillIcons();
  const app = new App();
  window.kanade = app;
  initPlatform();
  app.setTab('editor');
  let restored = null;
  try {
    restored = await app.autosave.load();
  } catch {
    restored = null;
  }
  if (restored && restored.project.tracks.length) {
    app.loadProject(restored.project, restored.assets, restored.view);
    app.store.dirty = false;
  } else {
    await app.openDemo(true);
    app.store.dirty = false;
  }
  $('#boot')?.remove();
  app.renderAll();
  app.updateLcd();
  setupDesktop(app);
}

boot().catch((err) => {
  console.error(err);
  const b = document.getElementById('boot');
  if (b) b.textContent = '起動できませんでした：' + (err?.message || err);
});

