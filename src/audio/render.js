// 書き出し：Tone.Offline で曲全体を（実時間より速く）レンダリングする
import * as Tone from 'tone';
import { TrackNode, MasterNode } from './engine.js';
import { clipLen, isAudioClip } from '../core/model.js';
import { dbToGain } from '../core/util.js';

/**
 * @param {import('../core/store.js').Store} store
 * @param {{start:number,end:number,tail?:number,sampleRate?:number,onProgress?:(f:number)=>void}} opt
 * @returns {Promise<AudioBuffer>}
 */
export async function renderOffline(store, { start, end, tail = 2.5, sampleRate = 44100, onProgress } = {}) {
  const p = JSON.parse(JSON.stringify(store.project));
  const spb = 60 / p.bpm;
  const duration = Math.max(0.5, (end - start) * spb + tail);
  let ctxRef = null;
  const timer = onProgress
    ? setInterval(() => {
        if (ctxRef) onProgress(Math.min(0.97, ctxRef.currentTime / duration));
      }, 120)
    : 0;
  try {
    const out = await Tone.Offline(async (ctx) => {
      ctxRef = ctx;
      const master = new MasterNode({ offline: true });
      master.update(p.master, p.bpm);
      const nodes = new Map();
      for (const t of p.tracks) nodes.set(t.id, new TrackNode(t, master.input, { offline: true, bpm: p.bpm }));
      await Promise.all([master.chain.ready(), ...[...nodes.values()].map((n) => n.chain.ready())]);

      for (const tr of p.tracks) {
        const node = nodes.get(tr.id);
        const evs = [];
        for (const c of tr.clips) {
          const len = clipLen(c, p.bpm);
          const cs = c.start;
          const ce = cs + len;
          if (ce <= start || cs >= end) continue;
          if (isAudioClip(c)) {
            const a = store.assets.get(c.assetId);
            if (!a) continue;
            const intoB = Math.max(0, start - cs);
            const t = Math.max(0, cs - start) * spb;
            const playable = Math.min(c.durSec - intoB * spb, (end - Math.max(cs, start)) * spb);
            if (playable <= 0.005) continue;
            const src = new Tone.ToneBufferSource({ url: a.tbuf, fadeIn: 0.002, fadeOut: 0.008 });
            src.connect(node.input);
            src.start(t, c.offsetSec + intoB * spb, playable, dbToGain(c.gain || 0));
            continue;
          }
          if (!node.inst) continue;
          for (const n of c.notes) {
            const rel = n.start - c.offset;
            if (rel < 0 || rel >= len) continue;
            const nb = cs + rel;
            if (nb < start || nb >= end) continue;
            const durB = Math.min(n.dur, len - rel, end - nb);
            evs.push([(nb - start) * spb, n.pitch, Math.max(0.02, durB * spb), n.vel]);
          }
        }
        evs.sort((a, b) => a[0] - b[0]);
        for (const e of evs) {
          try {
            node.inst.play(e[1], e[0] + 0.001, e[2], e[3]);
          } catch (err) {
            console.warn('render note', err);
          }
        }
      }
    }, duration, 2, sampleRate);
    onProgress?.(1);
    return out.get();
  } finally {
    clearInterval(timer);
  }
}
