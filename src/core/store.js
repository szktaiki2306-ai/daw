// アプリの状態（プロジェクト・素材・選択状態）と、元に戻す/やり直しの管理
import { newProject, findClip, findTrack } from './model.js';

const MAX_UNDO = 200;

export class Store {
  constructor() {
    this.project = newProject();
    /** @type {Map<string, any>} 音声素材 id → { id, name, mime, bytes, buffer, tbuf, peaks, duration } */
    this.assets = new Map();
    this.undoStack = [];
    this.redoStack = [];
    this.pending = null;
    this.dirty = false;
    this._ls = new Map();
    this.ui = {
      selTrack: null,
      selClips: new Set(),
      editClip: null,
      selNotes: new Set(),
      snap: 0.25,
      tab: 'editor',
      follow: true,
      keyboard: false,
      octave: 4,
      focus: 'arrange',
      clipboard: null,
      stepView: true,
    };
  }

  on(evt, fn) {
    if (!this._ls.has(evt)) this._ls.set(evt, new Set());
    this._ls.get(evt).add(fn);
    return () => this._ls.get(evt).delete(fn);
  }
  emit(evt, detail) {
    const set = this._ls.get(evt);
    if (set) for (const fn of [...set]) fn(detail);
  }

  snapshot() {
    return JSON.stringify(this.project);
  }

  /** 1 回で終わる変更（元に戻せる） */
  change(label, fn, kind = 'all') {
    const before = this.pending ?? this.snapshot();
    const wasPending = this.pending !== null;
    fn(this.project);
    if (!wasPending) this._pushUndo(before, label);
    this.emit('change', kind);
    if (!wasPending) this.emit('commit', label);
  }

  /** ドラッグなど連続した操作の開始 */
  begin() {
    if (this.pending === null) this.pending = this.snapshot();
  }
  /** 連続操作の途中経過を通知（履歴には積まない） */
  live(kind = 'all') {
    this.emit('change', kind);
  }
  /** 連続操作の確定 */
  commit(label = '編集') {
    if (this.pending === null) return;
    const before = this.pending;
    this.pending = null;
    if (before !== this.snapshot()) {
      this._pushUndo(before, label);
      this.emit('commit', label);
    }
  }
  /** 連続操作の取り消し */
  cancel() {
    if (this.pending === null) return;
    this.project = JSON.parse(this.pending);
    this.pending = null;
    this.emit('change', 'all');
  }

  _pushUndo(before, label) {
    this.undoStack.push({ s: before, label });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
    this.emit('history');
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    if (this.pending !== null) this.commit();
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push({ s: this.snapshot(), label: e.label });
    this.project = JSON.parse(e.s);
    this._afterRestore();
    return e.label;
  }
  redo() {
    if (this.pending !== null) this.commit();
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push({ s: this.snapshot(), label: e.label });
    this.project = JSON.parse(e.s);
    this._afterRestore();
    return e.label;
  }
  _afterRestore() {
    this.dirty = true;
    this.fixSelection();
    this.emit('change', 'all');
    this.emit('history');
    this.emit('commit', 'undo');
  }

  /** プロジェクトごと入れ替える */
  load(project, assets) {
    this.project = project;
    if (assets) this.assets = assets;
    this.undoStack = [];
    this.redoStack = [];
    this.pending = null;
    this.dirty = false;
    this.ui.selClips.clear();
    this.ui.selNotes.clear();
    this.ui.editClip = null;
    this.ui.selTrack = project.tracks[0]?.id || null;
    this.emit('load');
    this.emit('change', 'all');
    this.emit('history');
  }

  /** 削除済みのものを選択から外す */
  fixSelection() {
    const p = this.project;
    const ui = this.ui;
    if (ui.selTrack && !findTrack(p, ui.selTrack)) ui.selTrack = p.tracks[0]?.id || null;
    for (const id of [...ui.selClips]) if (!findClip(p, id)) ui.selClips.delete(id);
    if (ui.editClip && !findClip(p, ui.editClip)) ui.editClip = null;
    const ec = ui.editClip ? findClip(p, ui.editClip) : null;
    if (!ec) ui.selNotes.clear();
    else {
      const ids = new Set(ec.clip.notes?.map((n) => n.id) || []);
      for (const id of [...ui.selNotes]) if (!ids.has(id)) ui.selNotes.delete(id);
    }
  }

  get selectedTrack() {
    return findTrack(this.project, this.ui.selTrack);
  }
  get editing() {
    return this.ui.editClip ? findClip(this.project, this.ui.editClip) : null;
  }
  select(kind) {
    this.emit('change', kind || 'selection');
  }
}
