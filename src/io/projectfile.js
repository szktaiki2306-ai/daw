// プロジェクトの保存形式（JSON）。音声素材は Base64 で同じファイルに入れる
import { normalizeProject, isAudioClip } from '../core/model.js';
import { bytesToBase64, base64ToBytes } from '../core/util.js';
import { decodeAsset, generatedAsset } from '../audio/assets.js';

export const FORMAT = 'kanade-daw-project';

/** プロジェクトで使っている素材の id */
export function usedAssetIds(project) {
  const ids = new Set();
  for (const t of project.tracks) for (const c of t.clips) if (isAudioClip(c)) ids.add(c.assetId);
  return ids;
}

export function serializeProject(store) {
  const assets = [];
  for (const id of usedAssetIds(store.project)) {
    const a = store.assets.get(id);
    if (!a) continue;
    if (id.startsWith('gen:')) assets.push({ id, name: a.name, generated: true });
    else assets.push({ id, name: a.name, mime: a.mime, data: bytesToBase64(a.bytes) });
  }
  return JSON.stringify({ format: FORMAT, version: 1, app: 'KANADE DAW', savedAt: new Date().toISOString(), project: store.project, assets });
}

/** 素材を読み込む（生成系は作り直す） */
export async function loadAsset(a) {
  if (a.generated || a.id.startsWith('gen:')) return generatedAsset(a.id);
  const bytes = a.bytes || base64ToBytes(a.data);
  return decodeAsset(bytes, a.name, a.mime, a.id);
}

export async function parseProject(text) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error('プロジェクトファイルを読めませんでした（JSON 形式ではありません）。');
  }
  if (!o || o.format !== FORMAT || !o.project) throw new Error('KANADE のプロジェクトファイルではありません。');
  const project = normalizeProject(o.project);
  const assets = new Map();
  let missing = 0;
  for (const a of o.assets || []) {
    try {
      const asset = await loadAsset(a);
      if (asset) assets.set(a.id, asset);
      else missing++;
    } catch (err) {
      console.warn('asset', a.id, err);
      missing++;
    }
  }
  return { project, assets, missing };
}
