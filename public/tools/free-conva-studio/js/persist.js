/**
 * Session persistence — so leaving the page and coming back does not lose the
 * document.
 *
 * The editor already knows how to snapshot itself: `Editor.serializeDoc()` and
 * `restoreDoc()` are what undo/redo run on. The one thing that does not
 * survive a reload is image data. Fabric serialises an image layer's `src` as
 * whatever URL it was given, and those are `blob:` URLs owned by a document
 * that no longer exists — restore a snapshot verbatim and every image layer
 * comes back broken.
 *
 * So the blobs travel with the snapshot. Each `blob:` URL is fetched back to
 * its Blob, stored in IndexedDB, and swapped for an `idb:<id>` marker; on load
 * the blobs come out, get fresh object URLs, and the markers are rewritten.
 *
 * IndexedDB rather than localStorage because that is the whole point: a single
 * 1800 × 2700 cover is around 19 MB as raw pixels and localStorage caps out
 * near 5 MB for the entire origin.
 */
(function () {
  'use strict';

  const DB_NAME = 'conva-studio';
  const DB_VERSION = 1;
  const STATE_STORE = 'state';
  const BLOB_STORE = 'blobs';
  const STATE_KEY = 'session';
  const MARKER = 'idb:';

  /** Past this, a save is more likely to blow the quota than to help. */
  const MAX_BYTES = 400 * 1024 * 1024;

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err); // private mode in some browsers refuses to open at all
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STATE_STORE)) db.createObjectStore(STATE_STORE);
        if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Storage is locked by another tab.'));
    }).catch((err) => {
      dbPromise = null; // let a later attempt retry rather than wedge
      throw err;
    });
    return dbPromise;
  }

  /**
   * Run a transaction and resolve to whatever `fn` returned, once it commits.
   *
   * `fn` must issue every request synchronously: an IndexedDB transaction
   * auto-closes as soon as control returns to the event loop with no pending
   * request, so an `await` inside would silently abort it. Requests are queued
   * here and their promises unwrapped after the commit instead.
   */
  function tx(db, stores, mode, fn) {
    const t = db.transaction(stores, mode);
    const result = fn(t);
    return new Promise((resolve, reject) => {
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Storage transaction aborted.'));
    });
  }

  const asPromise = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  /* ---------------------------- blob plumbing ---------------------------- */

  /**
   * Walk the snapshot for every string that looks like an image source and
   * hand it to `fn`, which returns the replacement.
   *
   * Deliberately generic rather than reaching for `pages[].doc.objects[]`:
   * sources also hide inside groups, patterns and background images, and a
   * missed one is a silently broken layer rather than an error.
   */
  function rewriteSources(node, fn) {
    if (Array.isArray(node)) return node.map((n) => rewriteSources(n, fn));
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'src' && typeof value === 'string') out[key] = fn(value);
      else out[key] = rewriteSources(value, fn);
    }
    return out;
  }

  function collectSources(node, found = new Set()) {
    if (Array.isArray(node)) {
      node.forEach((n) => collectSources(n, found));
      return found;
    }
    if (!node || typeof node !== 'object') return found;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'src' && typeof value === 'string' && value.startsWith('blob:')) found.add(value);
      else collectSources(value, found);
    }
    return found;
  }

  /* -------------------------------- API ---------------------------------- */

  /**
   * Persist a snapshot plus its image data.
   *
   * @param {object} snap  the output of Editor.serializeDoc()
   * @param {object} meta  anything else worth restoring (name, zoom)
   */
  async function save(snap, meta = {}) {
    const db = await openDb();

    // Detach first: the snapshot shares object references with the live canvas,
    // and rewriting in place would corrupt the document we are trying to save.
    const detached = JSON.parse(JSON.stringify(snap));

    const urls = [...collectSources(detached)];
    const idByUrl = new Map();
    const records = [];
    let bytes = 0;

    for (const url of urls) {
      let blob;
      try {
        blob = await (await fetch(url)).blob();
      } catch {
        continue; // already revoked; the layer is gone anyway
      }
      bytes += blob.size;
      if (bytes > MAX_BYTES) throw new Error('This document is too large to save.');
      const id = `${Date.now().toString(36)}-${records.length}`;
      idByUrl.set(url, id);
      records.push({ id, blob });
    }

    const doc = rewriteSources(detached, (src) => (
      idByUrl.has(src) ? `${MARKER}${idByUrl.get(src)}` : src
    ));

    await tx(db, [STATE_STORE, BLOB_STORE], 'readwrite', (t) => {
      // Old blobs go with the old snapshot — nothing else references them.
      t.objectStore(BLOB_STORE).clear();
      for (const r of records) t.objectStore(BLOB_STORE).put(r.blob, r.id);
      t.objectStore(STATE_STORE).put({ doc, meta, savedAt: Date.now() }, STATE_KEY);
    });

    return { bytes, images: records.length };
  }

  /**
   * @returns {Promise<{snap: object, meta: object, savedAt: number,
   *                    urls: string[]}|null>}
   *   `urls` are freshly minted object URLs the caller must take ownership of.
   */
  async function load() {
    const db = await openDb();
    const record = await tx(db, [STATE_STORE], 'readonly', (t) => (
      asPromise(t.objectStore(STATE_STORE).get(STATE_KEY))
    ));
    if (!record || !record.doc) return null;

    const [keys, values] = await tx(db, [BLOB_STORE], 'readonly', (t) => {
      const store = t.objectStore(BLOB_STORE);
      return Promise.all([asPromise(store.getAllKeys()), asPromise(store.getAll())]);
    });

    const urlById = new Map();
    keys.forEach((id, i) => urlById.set(String(id), URL.createObjectURL(values[i])));

    const snap = rewriteSources(record.doc, (src) => (
      src.startsWith(MARKER) ? urlById.get(src.slice(MARKER.length)) || src : src
    ));

    return {
      snap,
      meta: record.meta || {},
      savedAt: record.savedAt || 0,
      urls: [...urlById.values()],
    };
  }

  async function clear() {
    const db = await openDb();
    await tx(db, [STATE_STORE, BLOB_STORE], 'readwrite', (t) => {
      t.objectStore(STATE_STORE).clear();
      t.objectStore(BLOB_STORE).clear();
    });
  }

  window.Persist = { save, load, clear };
})();
