// MIDI ファイルの読み書き（@tonejs/midi を利用）
import { Midi } from '@tonejs/midi';
import { presetById } from '../audio/instruments.js';
import { newTrack, newMidiClip, newNote } from '../core/model.js';
import { barLength } from '../core/util.js';

/** プロジェクト → 標準 MIDI ファイル（Uint8Array） */
export function exportMidi(project, { start = 0, end = Infinity } = {}) {
  const midi = new Midi();
  const ppq = midi.header.ppq;
  midi.header.name = project.name;
  midi.header.setTempo(project.bpm);
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: [...project.timeSig] });
  midi.header.update();
  let ch = 0;
  for (const t of project.tracks) {
    if (t.type === 'audio') continue;
    const tr = midi.addTrack();
    tr.name = t.name;
    if (t.type === 'drum') tr.channel = 9;
    else {
      if (ch === 9) ch++;
      tr.channel = ch % 16;
      ch++;
      tr.instrument.number = presetById(t.instrument.preset).gm;
    }
    for (const c of t.clips) {
      for (const n of c.notes) {
        const rel = n.start - c.offset;
        if (rel < 0 || rel >= c.length) continue;
        const s = c.start + rel;
        if (s < start || s >= end) continue;
        const d = Math.min(n.dur, c.length - rel, end - s);
        tr.addNote({ midi: n.pitch, ticks: Math.round((s - start) * ppq), durationTicks: Math.max(1, Math.round(d * ppq)), velocity: Math.max(0.01, Math.min(1, n.vel)) });
      }
    }
  }
  return midi.toArray();
}

/** GM の音色番号 → 近いプリセット */
function presetForProgram(n) {
  if (n <= 7) return 'epiano';
  if (n === 12 || n === 13) return 'marimba';
  if (n <= 15) return 'bell';
  if (n <= 23) return 'organ';
  if (n <= 31) return 'pluck';
  if (n === 38 || n === 39) return 'bass';
  if (n <= 39) return 'subbass';
  if (n <= 55) return 'strings';
  if (n <= 63) return 'brass';
  if (n <= 79) return 'lead';
  if (n === 80) return 'chip';
  if (n === 81) return 'supersaw';
  if (n <= 87) return 'lead';
  if (n <= 103) return 'pad';
  if (n <= 111) return 'pluck';
  if (n <= 119) return 'marimba';
  return 'pluck';
}

/**
 * MIDI ファイルを読み込み、トラックとクリップを project に追加する。
 * 戻り値：{ added: 追加したトラック数, tempo, timeSig }
 */
export function importMidi(bytes, project, { at = 0, name = 'MIDI' } = {}) {
  const midi = new Midi(bytes);
  const ppq = midi.header.ppq;
  const empty = project.tracks.length === 0;
  const tempo = midi.header.tempos[0]?.bpm;
  const ts = midi.header.timeSignatures[0]?.timeSignature;
  if (empty) {
    if (tempo) project.bpm = Math.round(Math.min(300, Math.max(30, tempo)) * 100) / 100;
    if (ts && ts.length === 2) project.timeSig = [ts[0], ts[1]];
  }
  const bar = barLength(project.timeSig);
  const ids = [];
  for (const tr of midi.tracks) {
    if (!tr.notes.length) continue;
    const drum = tr.channel === 9 || tr.instrument.percussion;
    const label = (tr.name || '').trim() || (drum ? 'ドラム' : tr.instrument.name || name);
    const t = newTrack(drum ? 'drum' : 'synth', project, { name: label.slice(0, 40), preset: drum ? undefined : presetForProgram(tr.instrument.number) });
    let lo = Infinity, hi = 0;
    for (const n of tr.notes) {
      const s = n.ticks / ppq;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s + n.durationTicks / ppq);
    }
    const cs = Math.floor(lo / bar) * bar;
    const ce = Math.max(cs + bar, Math.ceil(hi / bar - 1e-6) * bar);
    const clip = newMidiClip(at + cs, ce - cs, label.slice(0, 40));
    for (const n of tr.notes) {
      clip.notes.push(newNote(n.midi, n.ticks / ppq - cs, Math.max(0.03, n.durationTicks / ppq), Math.round(Math.max(0.05, n.velocity) * 100) / 100));
    }
    t.clips.push(clip);
    project.tracks.push(t);
    ids.push(t.id);
  }
  return { ids, tempo, timeSig: ts };
}
