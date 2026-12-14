/* Klimaten Foto-Upload – Offline-Warteschlange + Upload-Engine
 * Runs in the page AND in the service worker (classic script, no modules).
 * Photos are stored in IndexedDB on the phone first and uploaded in 4 MB chunks
 * to the Apps Script backend. Interrupted uploads resume where they stopped. */
(function (root) {
  'use strict';
  const CFG = root.KLIMATEN_CONFIG || {};
  const CHUNK = 4 * 1024 * 1024;              // multiple of 256 KB (Drive requirement)
  const BATCH_IDLE_CLOSE_MS = 15 * 60 * 1000; // a batch auto-closes 15 min after the last photo
  const KEEP_FINISHED_MS = 3 * 24 * 3600 * 1000;
  const MAX_ATTEMPTS = 8;

  /* ---------- IndexedDB ---------- */
  let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise(function (res, rej) {
      const r = indexedDB.open('klimaten-foto', 1);
      r.onupgradeneeded = function () {
        const d = r.result;
        d.createObjectStore('items', { keyPath: 'id' });
        d.createObjectStore('blobs');
        d.createObjectStore('batches', { keyPath: 'id' });
        d.createObjectStore('kv');
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { dbP = null; rej(r.error); };
    });
    return dbP;
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  function done(t) { return new Promise(function (res, rej) { t.oncomplete = function () { res(); }; t.onerror = t.onabort = function () { rej(t.error); }; }); }
  async function get(store, key) { const d = await db(); return req(d.transaction(store).objectStore(store).get(key)); }
  async function getAll(store) { const d = await db(); return req(d.transaction(store).objectStore(store).getAll()); }
  async function put(store, val, key) { const d = await db(); const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); return done(t); }
  async function del(store, key) { const d = await db(); const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(key); return done(t); }

  function uid() {
    const a = new Uint8Array(8); (root.crypto || root.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  /* ---------- change notifications (page ⇄ service worker) ---------- */
  const bc = 'BroadcastChannel' in root ? new BroadcastChannel('klimaten-upload') : null;
  const listeners = [];
  function emit() { listeners.forEach(function (f) { try { f(); } catch (e) {} }); if (bc) bc.postMessage('changed'); }
  if (bc) bc.onmessage = function () { listeners.forEach(function (f) { try { f(); } catch (e) {} }); };

  /* ---------- backend API ---------- */
  async function api(action, body, timeoutMs) {
    if (!CFG.API_URL || /HIER_DEPLOYMENT/.test(CFG.API_URL)) {
      throw Object.assign(new Error('config.js: API_URL ist nicht eingetragen.'), { code: 'CONFIG' });
    }
    const ctl = 'AbortController' in root ? new AbortController() : null;
    const timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 120000) : null;
    let res;
    try {
      res = await fetch(CFG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // "simple" request → no CORS preflight
        body: JSON.stringify(Object.assign({ action: action }, body)),
        redirect: 'follow', cache: 'no-store', signal: ctl ? ctl.signal : undefined,
      });
    } catch (e) {
      const online = !(root.navigator && navigator.onLine === false);
      throw Object.assign(new Error(online
        ? 'Server nicht erreichbar. Bitte API_URL in config.js und die Freigabe der Apps-Script-Bereitstellung („Jeder“) prüfen.'
        : 'Keine Verbindung'), { offline: true });
    } finally { if (timer) clearTimeout(timer); }
    let j;
    try { j = await res.json(); } catch (e) {
      throw Object.assign(new Error('Unerwartete Antwort vom Server (HTTP ' + res.status + '). Ist die Apps-Script-Bereitstellung auf „Jeder“ freigegeben?'), { offline: true });
    }
    if (!j.ok) throw Object.assign(new Error(j.error || 'Fehler'), { code: j.code });
    return j;
  }

  function b64(buf) {
    const bytes = new Uint8Array(buf); let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /* ---------- public: profile + project cache ---------- */
  async function getProfile() { return (await get('kv', 'profile')) || { name: '', company: '' }; }
  async function saveProfile(p) { return put('kv', { name: p.name || '', company: p.company || '' }, 'profile'); }
  async function getProject(key) { return get('kv', 'project|' + key); }
  async function saveProject(key, data) { return put('kv', Object.assign({ savedAt: Date.now() }, data), 'project|' + key); }
  async function listProjects() {
    const d = await db();
    const keys = await req(d.transaction('kv').objectStore('kv').getAllKeys());
    const out = [];
    for (const k of keys) if (String(k).indexOf('project|') === 0) out.push(await get('kv', k));
    return out.sort(function (a, b) { return b.savedAt - a.savedAt; });
  }

  /* ---------- public: queue ---------- */
  /** Stores files on the device and adds them to the open batch for this project/work type/house. */
  async function enqueue(meta, files, opts) {
    const draft = !!(opts && opts.draft);
    if (root.navigator && navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) {} }
    const batches = await getAll('batches');
    let batch = batches.filter(function (b) {
      return !b.finished && !b.closed && b.p === meta.p && b.g === meta.g && (b.houseId || '') === (meta.houseId || '');
    })[0];
    const now = Date.now();
    if (!batch) batch = { id: uid(), p: meta.p, g: meta.g, k: meta.k, project: meta.project, houseId: meta.houseId || '', houseName: meta.houseName || '', createdAt: now };
    Object.assign(batch, { name: meta.name, company: meta.company, comment: meta.comment || batch.comment || '', lastAddedAt: now });

    const d = await db();
    const t = d.transaction(['items', 'blobs', 'batches'], 'readwrite');
    let n = 0; const ids = [];
    Array.prototype.forEach.call(files, function (f, i) {
      if (!f || !f.size) return;
      const id = uid();
      t.objectStore('blobs').put(f, id);
      t.objectStore('items').put({
        id: id, batchId: batch.id, p: meta.p, g: meta.g, k: meta.k, houseId: meta.houseId || '', cat: meta.cat || '',
        fileName: f.name || ('foto-' + now + '-' + i + '.jpg'), type: f.type || 'application/octet-stream',
        size: f.size, takenAt: f.lastModified || now, createdAt: now + i,
        status: draft ? 'draft' : 'pending', offset: 0, session: null, attempts: 0, error: null,
      });
      ids.push(id); n++;
    });
    t.objectStore('batches').put(batch);
    await done(t);
    emit();
    return { batchId: batch.id, count: n, ids: ids };
  }

  /* Drafts = photos from the in-app camera: saved on the device at once (nothing is lost if the
     app is closed), uploaded only after "Fertig". */
  async function listDrafts(p, g) {
    return (await getAll('items')).filter(function (i) { return i.status === 'draft' && (!p || (i.p === p && i.g === g)); });
  }
  async function commitDrafts(ids) {
    for (const id of ids) { const it = await get('items', id); if (it && it.status === 'draft') { it.status = 'pending'; await put('items', it); } }
    emit();
  }
  async function discardDrafts(ids) {
    for (const id of ids) { await del('blobs', id); await del('items', id); }
    emit();
  }

  async function updateOpenBatch(p, g, houseId, patch) {
    const batches = await getAll('batches');
    for (const b of batches) {
      if (!b.finished && !b.closed && b.p === p && b.g === g && (b.houseId || '') === (houseId || '')) {
        Object.assign(b, patch); await put('batches', b);
      }
    }
  }

  /** "Fertig": closes open batches of this project link → Upload-Info.txt is written once everything is uploaded. */
  async function closeBatches(p, g) {
    const batches = await getAll('batches');
    for (const b of batches) if (!b.finished && !b.closed && b.p === p && b.g === g) { b.closed = true; await put('batches', b); }
    emit();
    return processAll();
  }

  async function retryFailed() {
    const items = await getAll('items');
    for (const it of items) if (it.status === 'failed') { it.status = 'pending'; it.attempts = 0; it.error = null; await put('items', it); }
    emit();
    return processAll();
  }

  async function removeFailed() {
    const items = await getAll('items');
    for (const it of items) if (it.status === 'failed') { await del('blobs', it.id); await del('items', it.id); }
    emit();
    return processAll();
  }

  /** Summary for the UI. */
  async function stats() {
    const items = await getAll('items'), batches = await getAll('batches');
    const s = { waiting: 0, waitingBytes: 0, uploaded: 0, failed: 0, totalBytes: 0, sentBytes: 0, current: null, batches: [], errors: [] };
    s.drafts = 0;
    items.forEach(function (it) {
      if (it.status === 'draft') { s.drafts++; return; }
      if (it.status === 'done') { s.uploaded++; return; }
      if (it.status === 'failed') { s.failed++; s.errors.push(it.fileName + ': ' + it.error); return; }
      s.waiting++; s.waitingBytes += it.size; s.totalBytes += it.size; s.sentBytes += it.offset || 0;
      if (it.status === 'uploading') s.current = it;
    });
    s.batches = batches.map(function (b) {
      const its = items.filter(function (i) { return i.batchId === b.id; });
      return Object.assign({}, b, {
        count: b.finished ? b.okCount : its.length,
        doneCount: b.finished ? b.okCount : its.filter(function (i) { return i.status === 'done'; }).length,
        failedCount: b.finished ? b.failedCount : its.filter(function (i) { return i.status === 'failed'; }).length,
      });
    }).sort(function (a, b) { return b.createdAt - a.createdAt; });
    return s;
  }

  /* ---------- upload loop ---------- */
  let running = null;
  function processAll() {
    if (running) return running;
    running = (async function () {
      try {
        const locks = root.navigator && navigator.locks;
        if (locks) await locks.request('klimaten-upload', { ifAvailable: true }, function (l) { return l ? run() : null; });
        else await run();
      } finally { running = null; }
    })();
    return running;
  }

  async function run() {
    if (root.navigator && navigator.onLine === false) return;
    const items = (await getAll('items'))
      .filter(function (i) { return i.status === 'pending' || i.status === 'uploading'; })
      .sort(function (a, b) { return a.createdAt - b.createdAt; });
    for (const it of items) {
      try {
        await uploadItem(it);
      } catch (e) {
        it.error = e.message;
        if (e.offline) { it.status = 'pending'; await put('items', it); emit(); return; } // no network: stop, retry later
        it.attempts = (it.attempts || 0) + 1;
        it.status = (e.code === 'INVALID_LINK' || it.attempts >= MAX_ATTEMPTS) ? 'failed' : 'pending';
        await put('items', it); emit();
      }
    }
    await finishBatches();
  }

  async function uploadItem(it) {
    const blob = await get('blobs', it.id);
    if (!blob) { it.status = 'failed'; it.error = 'Datei nicht mehr auf dem Gerät'; await put('items', it); return; }
    const auth = { p: it.p, g: it.g, k: it.k };
    const wasInterrupted = it.status === 'uploading' || !!it.error;
    it.status = 'uploading'; await put('items', it); emit();

    for (let round = 0; round < 2; round++) {
      try {
        if (!it.session) {
          const r = await api('start', Object.assign({ houseId: it.houseId, cat: it.cat || '', fileName: it.fileName, mimeType: it.type, size: it.size, takenAt: it.takenAt }, auth));
          it.session = r.session; it.driveName = r.fileName; it.offset = 0;
          await put('items', it);
        } else if (wasInterrupted || it.offset > 0) {
          const s = await api('status', Object.assign({ session: it.session, total: it.size }, auth), 60000);
          if (s.done) { it.offset = it.size; it.fileId = s.fileId; }
          else it.offset = s.offset;
        }
        while (it.offset < it.size) {
          const end = Math.min(it.offset + CHUNK, it.size);
          const data = b64(await new Response(blob.slice(it.offset, end)).arrayBuffer());
          const r = await api('chunk', Object.assign({ session: it.session, data: data, start: it.offset, total: it.size }, auth), 180000);
          if (r.done) { it.offset = it.size; it.fileId = r.fileId; break; }
          it.offset = typeof r.offset === 'number' ? r.offset : end;
          it.error = null;
          await put('items', it); emit();
        }
        break;
      } catch (e) {
        if (e.code === 'SESSION_GONE' && round === 0) { it.session = null; it.offset = 0; continue; } // start over once
        throw e;
      }
    }
    it.status = 'done'; it.error = null;
    await put('items', it);
    await del('blobs', it.id); // free space on the phone
    emit();
  }

  async function finishBatches() {
    const batches = await getAll('batches'), items = await getAll('items');
    const now = Date.now();
    for (const b of batches) {
      if (b.finished) {
        if (now - (b.finishedAt || 0) > KEEP_FINISHED_MS) await del('batches', b.id);
        continue;
      }
      const its = items.filter(function (i) { return i.batchId === b.id; });
      if (!its.length) { if (b.closed || now - (b.lastAddedAt || 0) > BATCH_IDLE_CLOSE_MS) await del('batches', b.id); continue; }
      if (its.some(function (i) { return i.status !== 'done' && i.status !== 'failed'; })) continue;
      if (!b.closed && now - (b.lastAddedAt || 0) < BATCH_IDLE_CLOSE_MS) continue;
      const ok = its.filter(function (i) { return i.status === 'done'; })
        .sort(function (a, b) { return a.createdAt - b.createdAt; });
      if (ok.length) {
        try {
          await api('finish', {
            p: b.p, g: b.g, k: b.k,
            batch: { id: b.id, houseId: b.houseId, name: b.name, company: b.company, comment: b.comment,
              createdAt: b.createdAt, files: ok.map(function (i) { return { name: i.driveName || i.fileName, cat: i.cat || '' }; }),
              failed: its.length - ok.length },
          });
        } catch (e) {
          if (e.offline) return;
          if (e.code !== 'INVALID_LINK') continue; // try again next run
        }
      }
      Object.assign(b, { finished: true, finishedAt: now, okCount: ok.length, failedCount: its.length - ok.length });
      await put('batches', b);
      for (const i of ok) await del('items', i.id);
      emit();
    }
  }

  root.KlimatenEngine = {
    api: api, enqueue: enqueue, listDrafts: listDrafts, commitDrafts: commitDrafts, discardDrafts: discardDrafts, processAll: processAll, stats: stats, closeBatches: closeBatches,
    updateOpenBatch: updateOpenBatch, retryFailed: retryFailed, removeFailed: removeFailed,
    getProfile: getProfile, saveProfile: saveProfile, getProject: getProject, saveProject: saveProject,
    listProjects: listProjects, onChange: function (f) { listeners.push(f); },
  };
})(typeof self !== 'undefined' ? self : this);
