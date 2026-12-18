// 起動時に開くデモ曲（8 小節のループ）
import { newProject, newTrack, newMidiClip, newNote, newAudioClip, newFx } from './model.js';

const BPM = 112;

function drumBar(notes, base, { clap = false, open = false, fill = false, crash = false, kick = [0, 2, 2.5] } = {}) {
  const add = (pitch, at, vel) => notes.push(newNote(pitch, base + at, 0.25, vel));
  for (const k of kick) add(36, k, k === 0 ? 0.95 : 0.85);
  for (const s of [1, 3]) {
    if (fill && s === 3) continue;
    add(38, s, 0.9);
    if (clap) add(39, s, 0.7);
  }
  for (let i = 0; i < 8; i++) {
    const at = i * 0.5;
    if (open && at === 3.5) continue;
    if (fill && at >= 3) continue;
    add(42, at, i % 2 ? 0.45 : 0.72);
  }
  if (open) add(46, 3.5, 0.6);
  if (crash) add(49, 0, 0.75);
  if (fill) {
    add(38, 3, 0.8);
    add(38, 3.25, 0.55);
    add(50, 3.5, 0.85);
    add(45, 3.75, 0.9);
  }
}

const PROG = [
  { root: 33, chord: [57, 60, 64, 67], pad: [64, 69, 72] }, // Am7
  { root: 29, chord: [57, 60, 64, 65], pad: [65, 69, 72] }, // Fmaj7
  { root: 36, chord: [55, 60, 64, 67], pad: [64, 67, 72] }, // C
  { root: 31, chord: [55, 59, 62, 67], pad: [62, 67, 71] }, // G
];

function bassBars(notes, bars) {
  for (let b = 0; b < bars; b++) {
    const r = PROG[b % 4].root;
    const base = b * 4;
    const pat = [[0, r, 0.95], [0.5, r + 12, 0.7], [1, r, 0.85], [1.5, r + 12, 0.7], [2, r, 0.9], [2.5, r + 12, 0.7], [3, r, 0.85], [3.5, r + 7, 0.75]];
    for (const [at, pitch, vel] of pat) notes.push(newNote(pitch, base + at, 0.42, vel));
  }
}

function chordBars(notes, bars) {
  for (let b = 0; b < bars; b++) {
    const ch = PROG[b % 4].chord;
    const base = b * 4;
    for (const [at, dur, vel] of [[0, 1.3, 0.72], [1.5, 0.45, 0.55], [2.5, 1.4, 0.66]]) {
      for (const p of ch) notes.push(newNote(p, base + at, dur, vel));
    }
  }
}

const MELODY = [
  // 5 小節目 Am
  [0, 76, 1], [1, 74, 0.5], [1.5, 72, 0.5], [2, 74, 0.75], [2.75, 76, 0.75], [3.5, 79, 0.5],
  // 6 小節目 F
  [4, 81, 1], [5, 79, 0.5], [5.5, 77, 0.5], [6, 76, 1], [7, 72, 0.5], [7.5, 74, 0.5],
  // 7 小節目 C
  [8, 76, 1.5], [9.5, 79, 0.5], [10, 76, 0.5], [10.5, 74, 0.5], [11, 72, 1],
  // 8 小節目 G
  [12, 74, 1], [13, 71, 0.5], [13.5, 67, 0.5], [14, 74, 1.5],
];

/** デモ曲を作る。riser はライザー効果音の素材（{id, duration}） */
export function buildDemo(riser) {
  const p = newProject();
  p.name = 'デモ曲「はじまりの坂道」';
  p.bpm = BPM;
  p.loop = { enabled: true, start: 0, end: 32 };
  p.master.effects = [newFx('comp', { threshold: -16, ratio: 2, attack: 0.02, release: 0.25, makeup: 1 })];

  const drums = newTrack('drum', p, { name: 'ドラム', volume: -5 });
  drums.effects = [newFx('comp', { threshold: -18, ratio: 3, attack: 0.008, release: 0.15, makeup: 2 })];
  const a = newMidiClip(0, 16, 'ビート A');
  for (let b = 0; b < 4; b++) drumBar(a.notes, b * 4, { open: b % 2 === 1, crash: b === 0, kick: b === 3 ? [0, 2, 2.75, 3.5] : [0, 2, 2.5] });
  const bb = newMidiClip(16, 16, 'ビート B');
  for (let b = 0; b < 4; b++) drumBar(bb.notes, b * 4, { clap: true, open: b % 2 === 1 && b !== 3, crash: b === 0, fill: b === 3 });
  drums.clips.push(a, bb);
  p.tracks.push(drums);

  const bass = newTrack('synth', p, { name: 'ベース', preset: 'bass', volume: -6 });
  const b1 = newMidiClip(0, 16, 'ベース');
  bassBars(b1.notes, 4);
  const b2 = newMidiClip(16, 16, 'ベース');
  bassBars(b2.notes, 4);
  bass.clips.push(b1, b2);
  p.tracks.push(bass);

  const keys = newTrack('synth', p, { name: 'エレピ', preset: 'epiano', volume: -11, pan: -0.15 });
  keys.effects = [newFx('chorus', { rate: 0.8, depth: 0.5, wet: 0.35 }), newFx('reverb', { decay: 2.2, wet: 0.25 })];
  const k1 = newMidiClip(0, 16, 'コード');
  chordBars(k1.notes, 4);
  const k2 = newMidiClip(16, 16, 'コード');
  chordBars(k2.notes, 4);
  keys.clips.push(k1, k2);
  p.tracks.push(keys);

  const pad = newTrack('synth', p, { name: 'パッド', preset: 'pad', volume: -7 });
  pad.effects = [newFx('reverb', { decay: 4, wet: 0.45 }), newFx('widener', { width: 0.75 })];
  const pc = newMidiClip(16, 16, 'パッド');
  for (let b = 0; b < 4; b++) for (const n of PROG[b].pad) pc.notes.push(newNote(n, b * 4, 4, 0.55));
  pad.clips.push(pc);
  p.tracks.push(pad);

  const lead = newTrack('synth', p, { name: 'メロディ', preset: 'pluck', volume: -5, pan: 0.1 });
  lead.effects = [newFx('delay', { div: 0.75, feedback: 0.32, mode: 'pingpong', wet: 0.24 }), newFx('reverb', { decay: 2.6, wet: 0.24 })];
  const mc = newMidiClip(16, 16, 'メロディ');
  for (const [at, pitch, dur] of MELODY) mc.notes.push(newNote(pitch, at, dur, 0.82));
  lead.clips.push(mc);
  p.tracks.push(lead);

  if (riser) {
    const fx = newTrack('audio', p, { name: '効果音', volume: -12 });
    fx.effects = [newFx('reverb', { decay: 3, wet: 0.3 })];
    fx.clips.push(newAudioClip(12, riser, BPM, 'ライザー'));
    p.tracks.push(fx);
  }
  return p;
}

export const DEMO_RISER_SECONDS = (4 * 60) / BPM;
