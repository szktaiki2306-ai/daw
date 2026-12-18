// 音声素材（読み込んだファイルや録音）の管理：デコード・波形の概形
import * as Tone from 'tone';
import { uid } from '../core/util.js';
import { encodeWav } from './wav.js';
import { synthRiser } from './drums.js';

const PEAK_BLOCK = 256;

/** 波形表示用に、ブロックごとの最小・最大を計算 */
export function computePeaks(buffer) {
  const n = Math.ceil(buffer.length / PEAK_BLOCK);
  const peaks = new Float32Array(n * 2);
  const chs = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chs.push(buffer.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let mn = 0, mx = 0;
    const s = i * PEAK_BLOCK, e = Math.min(buffer.length, s + PEAK_BLOCK);
    for (const d of chs) {
      for (let j = s; j < e; j++) {
        const v = d[j];
        if (v < mn) mn = v;
        else if (v > mx) mx = v;
      }
    }
    peaks[i * 2] = mn;
    peaks[i * 2 + 1] = mx;
  }
  return { data: peaks, block: PEAK_BLOCK, sampleRate: buffer.sampleRate };
}

function makeAsset({ id, name, mime, bytes, buffer }) {
  return {
    id: id || uid('a'),
    name,
    mime,
    bytes,
    buffer,
    tbuf: new Tone.ToneAudioBuffer(buffer),
    peaks: computePeaks(buffer),
    duration: buffer.duration,
  };
}

/** ファイルのバイト列をデコードして素材にする */
export async function decodeAsset(bytes, name, mime, id) {
  const ctx = Tone.getContext();
  const copy = bytes.slice(0).buffer;
  const buffer = await ctx.decodeAudioData(copy);
  return makeAsset({ id, name, mime: mime || 'audio/wav', bytes, buffer });
}

/** AudioBuffer から素材を作る（WAV にして保存できるようにする） */
export function assetFromBuffer(buffer, name, id) {
  const bytes = encodeWav(buffer, 16);
  return makeAsset({ id, name, mime: 'audio/wav', bytes, buffer });
}

/** 生成系の素材（デモのライザーなど）は保存データが無くても作り直せる */
export function generatedAsset(id, seconds) {
  if (!id.startsWith('gen:riser')) return null;
  seconds = seconds ?? (parseFloat(id.split(':')[2]) || 2);
  const ctx = Tone.getContext();
  const sr = ctx.sampleRate;
  const [l, r] = synthRiser(sr, seconds);
  const buffer = ctx.createBuffer(2, l.length, sr);
  buffer.copyToChannel(l, 0);
  buffer.copyToChannel(r, 1);
  return assetFromBuffer(buffer, 'ライザー', id);
}
