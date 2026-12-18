// プロジェクトのデータ構造（JSON にそのまま保存できる形）
//
// project = {
//   version, name, bpm, timeSig:[4,4], loop:{enabled,start,end}, metronome,
//   master:{ volume, effects:[] },
//   tracks:[{ id, name, type:'synth'|'drum'|'audio', color, volume, pan, mute, solo, arm,
//             instrument, effects:[{id,type,on,p}], clips:[...] }]
// }
// MIDI/ドラムのクリップ: { id, name, start, length, offset, notes:[{id,pitch,start,dur,vel}] }
// オーディオのクリップ:  { id, name, start, offsetSec, durSec, assetId, gain }
// 位置はすべて「拍（四分音符）」単位。ノートの start はクリップ内容の先頭からの拍。
import { uid, deepClone } from './util.js';
import { synthInstrument, drumInstrument } from '../audio/instruments.js';
import { fxDefaults } from '../audio/effects.js';

export const PROJECT_VERSION = 1;

// 伝統色から取ったトラック色（朱・山吹・萌黄・若竹・浅葱・群青・藤・桜）
export const TRACK_COLORS = ['#e8603c', '#f0b429', '#a6c84c', '#4fb88a', '#2fa7b8', '#5b7bd5', '#9b7fd4', '#e989a8'];

export const TYPE_LABEL = { synth: 'シンセ', drum: 'ドラム', audio: 'オーディオ' };

export function newProject() {
  return {
    version: PROJECT_VERSION,
    name: '新しい曲',
    bpm: 120,
    timeSig: [4, 4],
    loop: { enabled: true, start: 0, end: 16 },
    metronome: false,
    master: { volume: 0, effects: [] },
    tracks: [],
  };
}

export function newTrack(type, project, opts = {}) {
  const n = project.tracks.length;
  const t = {
    id: uid('t'),
    name: opts.name || TYPE_LABEL[type] + ' ' + (project.tracks.filter((x) => x.type === type).length + 1),
    type,
    color: opts.color || TRACK_COLORS[n % TRACK_COLORS.length],
    volume: opts.volume ?? -4,
    pan: opts.pan ?? 0,
    mute: false,
    solo: false,
    arm: false,
    instrument: null,
    effects: [],
    clips: [],
  };
  if (type === 'synth') t.instrument = synthInstrument(opts.preset || 'pluck');
  if (type === 'drum') t.instrument = drumInstrument(opts.kit || 'standard');
  return t;
}

export function newFx(type, p = {}) {
  return { id: uid('f'), type, on: true, p: { ...fxDefaults(type), ...p } };
}

export function newMidiClip(start, length, name = 'クリップ', notes = []) {
  return { id: uid('c'), name, start, length, offset: 0, notes };
}

export function newNote(pitch, start, dur, vel = 0.8) {
  return { id: uid('n'), pitch, start, dur, vel };
}

export function newAudioClip(start, asset, bpm, name) {
  return {
    id: uid('c'),
    name: name || asset.name || 'オーディオ',
    start,
    offsetSec: 0,
    durSec: asset.duration,
    assetId: asset.id,
    gain: 0,
  };
}

export const isAudioClip = (c) => c.assetId !== undefined;

/** 新しい id を振ったクリップの複製 */
export function cloneClip(c) {
  const o = deepClone(c);
  o.id = uid('c');
  if (o.notes) o.notes = o.notes.map((n) => ({ ...n, id: uid('n') }));
  return o;
}

/** 新しい id を振ったトラックの複製 */
export function cloneTrack(t) {
  const o = deepClone(t);
  o.id = uid('t');
  o.clips = o.clips.map(cloneClip);
  o.effects = o.effects.map((f) => ({ ...f, id: uid('f') }));
  o.solo = false;
  o.arm = false;
  return o;
}

/** クリップの長さ（拍） */
export const clipLen = (c, bpm) => (isAudioClip(c) ? (c.durSec * bpm) / 60 : c.length);
export const clipEnd = (c, bpm) => c.start + clipLen(c, bpm);

/** 曲の終わり（最後のクリップの終端・拍） */
export function songEnd(project) {
  let e = 0;
  for (const t of project.tracks) for (const c of t.clips) e = Math.max(e, clipEnd(c, project.bpm));
  return e;
}

export function findTrack(project, id) {
  return project.tracks.find((t) => t.id === id) || null;
}

export function findClip(project, clipId) {
  for (const t of project.tracks) {
    const c = t.clips.find((x) => x.id === clipId);
    if (c) return { track: t, clip: c };
  }
  return null;
}

/** 古いデータや外部ファイルを読み込むときに欠けている値を補う */
export function normalizeProject(p) {
  const d = newProject();
  const out = { ...d, ...p };
  out.timeSig = Array.isArray(p.timeSig) && p.timeSig.length === 2 ? p.timeSig : [4, 4];
  out.loop = { ...d.loop, ...(p.loop || {}) };
  out.master = { ...d.master, ...(p.master || {}) };
  out.master.effects = (out.master.effects || []).map(normFx).filter(Boolean);
  out.tracks = (p.tracks || []).map((t) => {
    const nt = { ...newTrack(t.type || 'synth', { tracks: [] }), ...t };
    nt.effects = (t.effects || []).map(normFx).filter(Boolean);
    nt.clips = (t.clips || []).map((c) => {
      if (isAudioClip(c)) return { gain: 0, offsetSec: 0, ...c };
      return { offset: 0, name: 'クリップ', ...c, notes: (c.notes || []).map((n) => ({ id: n.id || uid('n'), vel: 0.8, ...n })) };
    });
    if (nt.type === 'synth' && (!nt.instrument || nt.instrument.kind !== 'synth')) nt.instrument = synthInstrument('pluck');
    if (nt.type === 'drum' && (!nt.instrument || nt.instrument.kind !== 'drum')) nt.instrument = drumInstrument();
    if (nt.type === 'drum') {
      const def = drumInstrument().voices;
      nt.instrument.voices = { ...def, ...(nt.instrument.voices || {}) };
    }
    return nt;
  });
  return out;
}

function normFx(f) {
  if (!f || !f.type) return null;
  try {
    return { id: f.id || uid('f'), type: f.type, on: f.on !== false, p: { ...fxDefaults(f.type), ...(f.p || {}) } };
  } catch {
    return null;
  }
}
