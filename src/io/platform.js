// 動いている場所（claude.ai のアーティファクト／単体の HTML ファイル／デスクトップアプリ）ごとの違いを吸収する
import { makeZip } from '../audio/wav.js';

const ALLOWED = new Set('gif png jpg jpeg webp mp4 webm mov txt json md docx pptx epub csv ttf html svg pdf xlsx zip fig ics mp3 m4a tif tiff otf woff2 psd ai sketch'.split(' '));

export const platform = {
  get inArtifact() {
    return typeof window.claude?.use === 'function';
  },
  downloads: null,
  desktop: null,
  ready: Promise.resolve(),
};

export function initPlatform() {
  if (!platform.inArtifact) return platform.ready;
  const use = (name) => Promise.resolve().then(() => window.claude.use(name)).catch(() => null);
  platform.ready = Promise.allSettled([
    use('downloads').then((d) => (platform.downloads = d)),
    use('desktop').then((d) => (platform.desktop = d)),
  ]);
  return platform.ready;
}

const toBytes = (data) => (typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data));

/**
 * ファイルを保存する。結果は { status: 'saved'|'declined', name, zipped }。
 * アーティファクト内では保存できる拡張子が決まっているため、WAV や MIDI は ZIP に包む。
 */
export async function saveFile(filename, data) {
  if (platform.inArtifact) {
    let dl = platform.downloads;
    if (!dl) {
      dl = await Promise.race([
        Promise.resolve().then(() => window.claude.use('downloads')).catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 5000)),
      ]);
      platform.downloads = dl;
    }
    if (!dl) throw Object.assign(new Error('この画面ではファイルを保存できません。'), { code: 'unavailable' });
    const ext = (filename.split('.').pop() || '').toLowerCase();
    let name = filename;
    let payload = data;
    let zipped = false;
    if (!ALLOWED.has(ext)) {
      payload = makeZip([{ name: filename, data: toBytes(data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data) }]);
      name = filename + '.zip';
      zipped = true;
    }
    try {
      await dl.save({ filename: name, data: payload });
      return { status: 'saved', name, zipped };
    } catch (err) {
      const code = err?.code || 'unavailable';
      if (code === 'declined') return { status: 'declined', name, zipped };
      const msg = {
        rate_limited: '保存の確認が開いています。少し待ってからもう一度お試しください。',
        too_large: 'ファイルが大きすぎて保存できません。範囲を短くしてお試しください。',
        host_unavailable: 'このアプリでは保存できません。ブラウザかパソコンで開いてください。',
      }[code] || 'ファイルを保存できませんでした。';
      throw Object.assign(new Error(msg), { code });
    }
  }
  const blob = data instanceof Blob ? data : new Blob([data]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { status: 'saved', name: filename, zipped: false };
}

/** デスクトップアプリとしての設定（アイコン・メニュー）とインストール状態 */
export async function setupDesktop(app) {
  await platform.ready;
  const d = platform.desktop;
  if (!d) return;
  try {
    app.installState = (await d.install?.state?.()) || null;
  } catch {
    app.installState = null;
  }
  if (d.app?.dock) {
    drawAppIcon().then((png) => d.app.dock.setIcon(png)).catch(() => {});
  }
  if (d.Menu?.setApplicationMenu) {
    const typing = () => {
      const el = document.activeElement;
      return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    d.Menu.setApplicationMenu([
      {
        label: 'ファイル',
        submenu: [
          { label: '新規プロジェクト', accelerator: 'CmdOrCtrl+N', click: () => app.newProject() },
          { label: 'プロジェクトを開く…', accelerator: 'CmdOrCtrl+O', click: () => app.pickFiles('project') },
          { label: 'プロジェクトを保存', accelerator: 'CmdOrCtrl+S', click: () => app.saveProject() },
          { type: 'separator' },
          { label: '音声・MIDIを読み込む…', click: () => app.pickFiles('any') },
          { label: '書き出し…', accelerator: 'CmdOrCtrl+Shift+E', click: () => app.exportDialog() },
        ],
      },
      {
        label: '編集',
        submenu: [
          { label: '元に戻す', accelerator: 'CmdOrCtrl+Z', click: () => (typing() ? document.execCommand('undo') : app.undo()) },
          { label: 'やり直し', accelerator: 'Shift+CmdOrCtrl+Z', click: () => (typing() ? document.execCommand('redo') : app.redo()) },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { label: '複製', accelerator: 'CmdOrCtrl+D', click: () => app.duplicate() },
          { label: 'すべて選択', accelerator: 'CmdOrCtrl+A', click: () => (typing() ? document.execCommand('selectAll') : app.selectAll()) },
        ],
      },
      {
        label: '再生',
        submenu: [
          { label: '再生 / 停止', click: () => app.togglePlay() },
          { label: '先頭へ', click: () => app.goHome() },
          { label: '録音', click: () => app.toggleRecord() },
          { type: 'separator' },
          { label: 'ループ', click: () => app.toggleLoop() },
          { label: 'メトロノーム', click: () => app.toggleMetronome() },
        ],
      },
    ]).catch(() => {});
  }
}

/** 朱色の角印に「奏」を描いたアプリアイコン（PNG の data URL） */
export async function drawAppIcon(size = 256) {
  try {
    await document.fonts.load(`800 ${Math.round(size * 0.6)}px "Shippori Mincho B1"`, '奏');
  } catch { /* フォントが無くても描ける */ }
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size * 0.2;
  const m = size * 0.06;
  g.beginPath();
  g.roundRect(m, m, size - m * 2, size - m * 2, r);
  const grad = g.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#f05a3c');
  grad.addColorStop(1, '#c9351f');
  g.fillStyle = grad;
  g.fill();
  g.lineWidth = size * 0.025;
  g.strokeStyle = 'rgba(255,240,225,0.5)';
  g.beginPath();
  g.roundRect(m * 2.2, m * 2.2, size - m * 4.4, size - m * 4.4, r * 0.7);
  g.stroke();
  g.fillStyle = '#fff6ec';
  g.font = `800 ${Math.round(size * 0.56)}px "Shippori Mincho B1", "Hiragino Mincho ProN", "Yu Mincho", serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('奏', size / 2, size * 0.53);
  return c.toDataURL('image/png');
}
