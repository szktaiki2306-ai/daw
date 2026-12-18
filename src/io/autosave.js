// 自動保存：このブラウザの IndexedDB に作業中のプロジェクトを残す（使えない環境では何もしない）
import { debounce } from '../core/util.js';
import { normalizeProject } from '../core/model.js';
import { usedAssetIds, loadAsset } from './projectfile.js';

const DB_NAME = 'kanade-daw';
const STORE = 'kv';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const st = tx.objectStore(STORE);
    const out = fn(st);
    tx.oncomplete = () => resolve(typeof IDBRequest !== 'undefined' && out instanceof IDBRequest ? out.result : out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export class AutoSave {
  constructor(app) {
    this.app = app;
    this.db = null;
    this.ok = typeof indexedDB !== 'undefined';
    this.saved = new Set();
    this.schedule = debounce(() => this.flush(), 1200);
  }

  async _db() {
    if (!this.ok) return null;
    if (this.db) return this.db;
    try {
      this.db = await openDb();
    } catch {
      this.ok = false;
      this.db = null;
    }
    return this.db;
  }

  async load() {
    const db = await this._db();
    if (!db) return null;
    try {
      const rec = await run(db, 'readonly', (st) => st.get('project'));
      if (!rec?.project) return null;
      const project = normalizeProject(JSON.parse(rec.project));
      const assets = new Map();
      for (const id of usedAssetIds(project)) {
        try {
          const a = id.startsWith('gen:') ? { id, generated: true } : await run(db, 'readonly', (st) => st.get('asset:' + id));
          if (!a) continue;
          const asset = await loadAsset(a);
          if (asset) {
            assets.set(id, asset);
            this.saved.add(id);
          }
        } catch (err) {
          console.warn('autosave asset', id, err);
        }
      }
      return { project, assets, view: rec.view || null, savedAt: rec.savedAt };
    } catch (err) {
      console.warn('autosave load', err);
      return null;
    }
  }

  async flush() {
    const db = await this._db();
    if (!db) return;
    const { store } = this.app;
    try {
      const used = usedAssetIds(store.project);
      for (const id of used) {
        if (this.saved.has(id) || id.startsWith('gen:')) continue;
        const a = store.assets.get(id);
        if (!a?.bytes) continue;
        await run(db, 'readwrite', (st) => st.put({ id, name: a.name, mime: a.mime, bytes: a.bytes }, 'asset:' + id));
        this.saved.add(id);
      }
      await run(db, 'readwrite', (st) => st.put({ project: JSON.stringify(store.project), view: this.app.viewState(), savedAt: Date.now() }, 'project'));
      // 使われなくなった素材を片付ける
      const keys = await run(db, 'readonly', (st) => st.getAllKeys());
      const stale = (keys || []).filter((k) => typeof k === 'string' && k.startsWith('asset:') && !used.has(k.slice(6)));
      if (stale.length) {
        await run(db, 'readwrite', (st) => stale.forEach((k) => st.delete(k)));
        for (const k of stale) this.saved.delete(k.slice(6));
      }
    } catch (err) {
      console.warn('autosave', err);
    }
  }
}
