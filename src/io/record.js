// マイク録音（ブラウザで単体の HTML として開いたときに使える）
import * as Tone from 'tone';

export class MicRecorder {
  async start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('unsupported');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    const started = new Promise((r) => (this.rec.onstart = r));
    this.rec.start();
    await started;
    this.t0 = performance.now();
  }
  /** 録音を止めて AudioBuffer を返す */
  async stop() {
    if (!this.rec) return null;
    const done = new Promise((r) => (this.rec.onstop = r));
    if (this.rec.state !== 'inactive') this.rec.stop();
    await done;
    for (const t of this.stream.getTracks()) t.stop();
    const blob = new Blob(this.chunks, { type: this.rec.mimeType || 'audio/webm' });
    if (!blob.size) return null;
    const ab = await blob.arrayBuffer();
    return Tone.getContext().decodeAudioData(ab);
  }
}
