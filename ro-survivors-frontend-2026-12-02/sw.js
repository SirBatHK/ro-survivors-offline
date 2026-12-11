// generado por game/pwa-plugin.ts: no editar a mano
// SHELL, ASSETS, RELEASE y PRECACHE se rellenan al servir o publicar el juego (scripts/precache.py): no guardes aquí sus valores
const SHELL = 'ro-shell-__SHELL__';
const ASSETS = 'ro-assets-__ASSETS__';
const FONTS = 'ro-fonts';
// versión de release.json: la página solo avisa al jugador cuando cambia
const RELEASE = '__RELEASE__';
const PRECACHE = JSON.parse(atob('__PRECACHE__'));
const SCOPE = new URL(self.registration.scope);
const INDEX = new URL('index.html', SCOPE).href;

// Offline pack lives in whichever ro-shell* / ro-assets* already hold the
// download. Updates write into those same caches (in place) so we never copy
// ~9,500 files into new cache names. Fresh installs use SHELL / ASSETS.
let packShell = null;
let packAssets = null;

async function fullestCache(names, fallback) {
  let best = fallback, bestN = -1;
  for (const name of names) {
    const cache = await openCache(name);
    if (!cache) continue;
    const n = (await cache.keys()).length;
    if (n > bestN) { bestN = n; best = name; }
  }
  return best;
}

async function resolvePackCaches(force) {
  if (!force && packShell && packAssets) return { shell: packShell, assets: packAssets };
  const keys = await caches.keys();
  const shells = keys.filter((k) => k === SHELL || k === 'ro-shell' || k.startsWith('ro-shell-'));
  const assets = keys.filter((k) => k === ASSETS || k === 'ro-assets' || k.startsWith('ro-assets-'));
  packShell = await fullestCache(shells.length ? shells : [SHELL], SHELL);
  packAssets = await fullestCache(assets.length ? assets : [ASSETS], ASSETS);
  return { shell: packShell, assets: packAssets };
}

async function allPackCacheNames() {
  const keys = await caches.keys();
  return {
    shells: keys.filter((k) => k === SHELL || k === 'ro-shell' || k.startsWith('ro-shell-')),
    assets: keys.filter((k) => k === ASSETS || k === 'ro-assets' || k.startsWith('ro-assets-')),
  };
}

const TOTAL = PRECACHE.reduce((n, [, size]) => n + size, 0) || 1;

// lo que lleva bajado, a las páginas abiertas (como mucho cada 100 ms): la portada enseña «Actualizando… X%» (pwa.ts)
let loaded = 0;
let lastReport = 0;
async function report(force) {
  const now = Date.now();
  if (!force && now - lastReport < 100) return;
  lastReport = now;
  const p = Math.min(1, loaded / TOTAL);
  for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ t: 'sw-progress', p });
}

// cada archivo se cuenta mientras llega (leyendo una copia) y se guarda entero; si falla uno, falla la instalación
// (como addAll) y se queda la versión de antes
async function precache() {
  const cache = await caches.open(SHELL);
  await Promise.all(PRECACHE.map(async ([u]) => {
    // cache: 'reload' para no meter en la caché nueva una copia vieja de la caché HTTP
    const res = await fetch(new Request(u, { cache: 'reload' }));
    if (!res.ok) throw new Error(u + ': ' + res.status);
    const body = res.clone().body;
    if (body) {
      const reader = body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        loaded += value.length;
        void report(false);
      }
    }
    await cache.put(u, res);
  }));
  await report(true);
}

self.addEventListener('install', (e) => {
  // With an existing controller, stay waiting. Do not precache into new cache
  // names (that would change files before the player taps Update) and do not
  // skipWaiting (that would reload the page on open).
  // Snapshot the pack's offline-files.json into ro-meta BEFORE the still-active
  // worker overwrites it with the network list, so same-size edits stay visible.
  e.waitUntil((async () => {
    await snapshotBaselineIfNeeded();
    if (self.registration.active) return;
    await precache();
  })());
});

// Never bulk-migrate caches on activate: copying ~9,500 files exceeds Chrome's
// extendable-event budget, doubles storage, and leaves half-moved packs.
// Differential offline-start updates the existing pack caches in place instead.
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Drop empty ghost shell/asset caches created by a mistaken open() on the
    // new template names. Never delete a cache that still holds entries.
    try {
      for (const k of await caches.keys()) {
        if (!(k.startsWith('ro-shell') || k.startsWith('ro-assets'))) continue;
        const n = (await (await caches.open(k)).keys()).length;
        if (n === 0) await caches.delete(k);
      }
    } catch {}
    await self.clients.claim();
  })());
});

// precarga desde la plaza (prefetch.ts): la página manda los archivos de los mapas de sus stages y aquí se bajan y
// guardan de uno en uno, sin pasar por la página (en el iPhone, la memoria de la página es la que cierra Safari).
// 'warm-stop' (al salir de la plaza) la corta para dejar la red a la partida.
let warmGen = 0;
let warmAbort = null;
async function warm(gen, urls) {
  const pack = await resolvePackCaches();
  const cache = await openCache(pack.assets);
  if (!cache) return;
  const abort = (warmAbort = new AbortController());
  for (const u of urls) {
    if (gen !== warmGen) return;
    try {
      if (await cached(cache, u, { ignoreVary: true })) continue;
      const net = new URL(u);
      net.searchParams.set('v', ASSETS);
      const res = await fetch(net.href, { signal: abort.signal, priority: 'low' });
      if (res.ok && res.status === 200 && gen === warmGen) await cache.put(u, res).catch(() => {});
    } catch {
      // cortada o sin red: lo que falte se bajará al jugar
    }
  }
}

// «Descargar para jugar sin conexión» (standalone-offline-download.js): la página pide 'offline-start' y aquí se baja
// offline-files.json (la lista de todos los archivos publicados, generada al servir o publicar, como este worker) y se
// guardan los que falten en las cachés de siempre: assets/ en ASSETS y el resto en SHELL, donde los busca el fetch de
// abajo. Se hace aquí y no en la página porque en el iPhone la memoria de la página es la que cierra Safari, y sigue
// mientras el worker viva aunque se cierre la página. Al volver a pedirlo se saltan los archivos ya guardados (misma ruta y
// mismo hash de contenido), así que se puede reanudar tras cortar o cancelar, y un
// despliegue solo baja lo que cambió.
const OFFLINE_LIST = 'offline-files.json';
const OFFLINE_CONCURRENCY = 4;
let offlineJob = null;
let offlineState = { state: 'idle', doneBytes: 0, totalBytes: 0, doneFiles: 0, totalFiles: 0, failed: 0, error: null };

const scopeUrl = (path) => new URL(path, SCOPE).href;
const relativePath = (href) => {
  const url = new URL(href);
  return url.pathname.startsWith(SCOPE.pathname) ? decodeURIComponent(url.pathname.slice(SCOPE.pathname.length)) : null;
};
async function cacheForPath(path) {
  const pack = await resolvePackCaches();
  return path.startsWith('assets/') ? pack.assets : pack.shell;
}

function safeListPath(path) {
  return typeof path === 'string' && path.length > 0 && !path.startsWith('/') && !/^[a-z]+:/i.test(path)
    && !path.split('/').some((part) => part === '..' || part === '.' || part === '');
}

// la lista, de la red (y se guarda); sin red, la última guardada
let offlineListCache = null;
let offlineListDigest = null;
let offlinePrevHashes = null; // path → hash from the previously stored offline-files.json
let offlinePrevHashesOverride = null; // from page offline-start
const META = 'ro-meta';
const BASELINE = 'offline-files.baseline.json';
async function readBaselineList() {
  const cache = await openCache(META);
  if (!cache) return null;
  const hit = await cached(cache, scopeUrl(BASELINE), { ignoreSearch: true, ignoreVary: true });
  if (!hit) return null;
  return hit.json().catch(() => null);
}
async function writeBaselineList(data) {
  if (!data || !Array.isArray(data.files)) return;
  const cache = await openCache(META);
  if (!cache) return;
  const body = JSON.stringify(data);
  const headers = new Headers({ 'content-type': 'application/json', 'content-length': String(body.length) });
  await cache.put(scopeUrl(BASELINE), new Response(body, { status: 200, headers })).catch(() => {});
}
async function snapshotBaselineIfNeeded() {
  const existing = await readBaselineList();
  if (existing && Array.isArray(existing.files) && existing.files.length) return;
  const stored = await readStoredOfflineList();
  if (stored) await writeBaselineList(stored);
}
async function readStoredOfflineList() {
  const url = scopeUrl(OFFLINE_LIST);
  const pack = await resolvePackCaches();
  const names = (await allPackCacheNames()).shells;
  for (const name of [...new Set([pack.shell, ...names])]) {
    const hit = await cached(await openCache(name), url, { ignoreSearch: true, ignoreVary: true });
    if (!hit) continue;
    const data = await hit.json().catch(() => null);
    if (data && Array.isArray(data.files)) return data;
  }
  return null;
}
function parseOfflineFiles(data) {
  return data.files
    .filter((entry) => Array.isArray(entry) && safeListPath(entry[0]) && Number.isFinite(entry[1]) && entry[1] >= 0)
    .map((entry) => [entry[0], entry[1], typeof entry[2] === 'string' && entry[2] ? entry[2] : null]);
}
let offlineListRaw = null; // last network (or stored) JSON, committed to cache only after a successful update
async function offlineList() {
  const url = scopeUrl(OFFLINE_LIST);
  const stored = await readStoredOfflineList();
  const prevHashes = new Map();
  if (stored) {
    for (const entry of stored.files) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[2] === 'string' && entry[2]) {
        prevHashes.set(entry[0], entry[2]);
      }
    }
  }
  if (!(offlinePrevHashesOverride && offlinePrevHashesOverride.size)) {
    const baseline = await readBaselineList();
    if (baseline && Array.isArray(baseline.files)) {
      for (const entry of baseline.files) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[2] === 'string' && entry[2]) {
          prevHashes.set(entry[0], entry[2]);
        }
      }
    }
  }
  offlinePrevHashes = (offlinePrevHashesOverride && offlinePrevHashesOverride.size)
    ? offlinePrevHashesOverride
    : prevHashes;
  let data = null;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) data = await res.json();
  } catch {
    // sin red
  }
  if (!data) data = stored;
  if (!data || !Array.isArray(data.files)) {
    if (offlineListCache) return offlineListCache;
    throw new Error('list');
  }
  offlineListRaw = data;
  offlineListDigest = typeof data.digest === 'string' ? data.digest : null;
  offlineListCache = parseOfflineFiles(data);
  return offlineListCache;
}

async function commitOfflineList() {
  if (!offlineListRaw) return;
  const pack = await resolvePackCaches();
  const url = scopeUrl(OFFLINE_LIST);
  const body = JSON.stringify(offlineListRaw);
  const headers = new Headers({ 'content-type': 'application/json', 'content-length': String(body.length) });
  if (offlineListDigest) headers.set(HASH_HEADER, offlineListDigest);
  await openCache(pack.shell).then((c) => c && c.put(url, new Response(body, { status: 200, headers }))).catch(() => {});
  await writeBaselineList(offlineListRaw);
  offlinePrevHashesOverride = null;
}

// Prefer published-list hash changes (catches same-size edits) over size-only cache matches.
function needsOfflineFetch(entries, path, size, hash) {
  // If the pack already holds the published content hash, we are done — even
  // when the previous offline-files.json listed a different hash (that is how
  // we detect same-size edits before the download; afterwards the cache wins).
  if (hash) {
    const hit = entries.get(path);
    if (hit && hit.hash && hit.hash === hash) return false;
  }
  if (!isCachedEntry(entries, path, size, hash)) return true;
  if (!hash || !offlinePrevHashes) return false;
  const prev = offlinePrevHashes.get(path);
  if (!prev) return false;
  return prev !== hash;
}

function headerSize(res) {
  const length = res.headers.get('content-length');
  return length !== null && /^\d+$/.test(length) ? Number(length) : null;
}

const HASH_HEADER = 'x-ro-hash';

// lo guardado en SHELL y ASSETS, por ruta relativa: { size, hash } (hash null si la respuesta no lo tiene)
async function cachedEntries() {
  const entries = new Map();
  const { shells, assets } = await allPackCacheNames();
  const names = [...new Set([...shells, ...assets, SHELL, ASSETS])];
  for (const name of names) {
    const cache = await openCache(name);
    if (!cache) continue;
    for (const req of await cache.keys()) {
      const path = relativePath(req.url);
      if (path === null) continue;
      const res = await cache.match(req).catch(() => undefined);
      if (!res || res.status !== 200) continue;
      let size = headerSize(res);
      if (size === null) size = (await res.clone().blob()).size;
      const hash = res.headers.get(HASH_HEADER);
      const previous = entries.get(path);
      // Prefer an entry that already carries a content hash (newer writes).
      if (previous === undefined) entries.set(path, { size, hash: hash || null });
      else if (!previous.hash && hash) entries.set(path, { size, hash });
      else if (previous.hash && hash && previous.hash !== hash && size >= previous.size) entries.set(path, { size, hash });
    }
  }
  return entries;
}

// Prefer per-file content hash; fall back to byte size for entries saved before hashes existed.
const isCachedEntry = (entries, path, size, hash) => {
  const hit = entries.get(path);
  if (!hit) return false;
  if (hash) {
    if (hit.hash) return hit.hash === hash;
    // Legacy pack entries often lack x-ro-hash; size is a soft match only.
    // Same-size content edits are caught via previous offline-files.json hashes.
    return hit.size === size;
  }
  return hit.size === size;
};

function offlineSummary(files, entries) {
  let doneBytes = 0, doneFiles = 0, totalBytes = 0;
  for (const [path, size, hash] of files) {
    totalBytes += size;
    if (!needsOfflineFetch(entries, path, size, hash)) {
      doneFiles++;
      doneBytes += size;
    }
  }
  return { doneBytes, totalBytes, doneFiles, totalFiles: files.length };
}

// Drop cached paths that are no longer published (keeps storage tidy after removals).
async function pruneRemovedOfflineFiles(files) {
  const keep = new Set(files.map(([path]) => path));
  const { shells, assets } = await allPackCacheNames();
  for (const name of [...new Set([...shells, ...assets])]) {
    const cache = await openCache(name);
    if (!cache) continue;
    for (const req of await cache.keys()) {
      const path = relativePath(req.url);
      if (path === null || keep.has(path)) continue;
      if (path === 'index.html' || path === OFFLINE_LIST) continue;
      await cache.delete(req).catch(() => {});
    }
  }
}

async function broadcastOffline() {
  const message = { t: 'offline-status', ...offlineStateForPage() };
  for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage(message);
}

let offlineLastReport = 0;
function reportOffline(force) {
  const now = Date.now();
  if (!force && now - offlineLastReport < 250) return;
  offlineLastReport = now;
  void broadcastOffline();
}

async function refreshOfflineStatus() {
  if (offlineJob) return offlineState;
  try {
    const files = await offlineList();
    const summary = offlineSummary(files, await cachedEntries());
    const complete = summary.totalFiles > 0 && summary.doneFiles === summary.totalFiles;
    let state = 'idle';
    if (complete) state = 'done';
    else if (summary.doneFiles > 0 && summary.doneFiles < summary.totalFiles) state = 'update';
    else if (offlineState.state === 'cancelled' || offlineState.state === 'error') state = offlineState.state;
    offlineState = {
      ...offlineState,
      ...summary,
      state,
      digest: offlineListDigest,
      error: state === 'error' ? offlineState.error : null,
    };
  } catch {
    offlineState = { ...offlineState, state: 'error', error: 'list' };
  }
  return offlineState;
}

const isQuotaError = (err) => !!err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(String(err.message || '')));

async function downloadOne(job, path, size, hash) {
  const url = scopeUrl(path);
  const cache = await openCache(await cacheForPath(path));
  if (!cache) throw new Error('cache');
  let net = url;
  if (path.startsWith('assets/')) {
    const u = new URL(url);
    u.searchParams.set('v', ASSETS);
    net = u.href;
  }
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (job.cancelled) return 'cancelled';
    let counter = null;
    try {
      const res = await fetch(net, { cache: 'reload', signal: job.abort.signal });
      if (!res.ok || res.status !== 200) throw new Error(path + ': ' + res.status);
      // se cuenta mientras llega (leyendo una copia) y se guarda entero, con su largo y hash para reconocerlo luego
      const headers = new Headers(res.headers);
      if (hash) headers.set(HASH_HEADER, hash);
      // Cached Response bodies are uncompressed; a leftover Content-Encoding
      // would make Chrome reject the put or mis-serve the entry.
      headers.delete('content-encoding');
      headers.delete('Content-Encoding');
      let body = res.body;
      if (body && typeof body.tee === 'function') {
        const [counted, kept] = body.tee();
        body = kept;
        counter = (async () => {
          const reader = counted.getReader();
          let bytes = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (!job.cancelled) job.partial.set(path, Math.min(bytes, size || bytes));
            reportOffline(false);
          }
          return bytes;
        })();
        counter.catch(() => {});
      }
      let toStore = new Response(body, { status: 200, statusText: res.statusText, headers });
      if (!headers.has('content-length')) {
        // sin largo en la respuesta: se lee entero para guardarlo con su Content-Length
        const buffer = await toStore.arrayBuffer();
        headers.set('content-length', String(buffer.byteLength));
        toStore = new Response(buffer, { status: 200, statusText: res.statusText, headers });
      }
      try {
        await cache.put(url, toStore);
      } catch (err) {
        if (isQuotaError(err)) err.quota = true;
        throw err;
      }
      if (counter) await counter.catch(() => {});
      return 'saved';
    } catch (err) {
      if (job.cancelled) return 'cancelled';
      if (err && err.quota) throw err;
      lastError = err;
    } finally {
      job.partial.delete(path);
    }
  }
  throw lastError || new Error(path);
}

async function runOfflineDownload(job) {
  try {
    packShell = packAssets = null; // re-resolve so we write into the existing pack
    await resolvePackCaches(true);
    const files = await offlineList();
    await pruneRemovedOfflineFiles(files);
    const entries = await cachedEntries();
    offlineState = { state: 'running', ...offlineSummary(files, entries), digest: offlineListDigest, failed: 0, error: null };
    reportOffline(true);
    const pending = files.filter(([path, size, hash]) => needsOfflineFetch(entries, path, size, hash));
    let next = 0;
    const worker = async () => {
      for (;;) {
        if (job.cancelled || job.stopped) return;
        const index = next++;
        if (index >= pending.length) return;
        const [path, size, hash] = pending[index];
        try {
          const result = await downloadOne(job, path, size, hash);
          if (result === 'cancelled') return;
          offlineState.doneFiles++;
          offlineState.doneBytes += size;
        } catch (err) {
          if (isQuotaError(err)) {
            job.stopped = true;
            job.error = 'quota';
            return;
          }
          job.failed++;
        }
        reportOffline(false);
      }
    };
    await Promise.all(Array.from({ length: OFFLINE_CONCURRENCY }, worker));
    if (offlineJob !== job) return;
    const summary = offlineSummary(files, await cachedEntries());
    let state = 'done';
    let error = null;
    if (job.cancelled) state = 'cancelled';
    else if (job.error === 'quota') { state = 'error'; error = 'quota'; }
    else if (summary.doneFiles < summary.totalFiles) { state = 'error'; error = 'network'; }
    offlineState = { state, ...summary, digest: offlineListDigest, failed: job.failed, error };
    if (state === 'done') await commitOfflineList();
  } catch {
    offlineState = { ...offlineState, state: 'error', error: 'list' };
  } finally {
    if (offlineJob === job) offlineJob = null;
    reportOffline(true);
  }
}

function startOfflineDownload() {
  if (offlineJob) return offlineJob.promise;
  const job = { abort: new AbortController(), cancelled: false, stopped: false, failed: 0, error: null, partial: new Map() };
  offlineJob = job;
  offlineState = { ...offlineState, state: 'running', error: null };
  job.promise = runOfflineDownload(job);
  return job.promise;
}

function cancelOfflineDownload() {
  if (!offlineJob) return;
  offlineJob.cancelled = true;
  offlineJob.abort.abort();
}

// lo que lleva bajado de los archivos a medias, sumado a lo terminado, solo para enseñarlo
function offlineStateForPage() {
  let partial = 0;
  if (offlineJob) for (const bytes of offlineJob.partial.values()) partial += bytes;
  const doneBytes = offlineState.totalBytes ? Math.min(offlineState.totalBytes, offlineState.doneBytes + partial) : offlineState.doneBytes + partial;
  return { ...offlineState, doneBytes };
}

// peticiones por trozos (Range), como las de <audio> para la música: si está guardado el archivo entero, se sirve el
// trozo desde la caché (206); si no, a la red como antes
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (!(suffix > 0)) return { unsatisfiable: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Number(m[2]);
    if (start >= size) return { unsatisfiable: true };
    if (end >= size) end = size - 1;
    if (end < start) return null;
  }
  return { start, end };
}

async function cachedAnywhere(req) {
  const url = new URL(req.url);
  url.search = '';
  const { shells, assets } = await allPackCacheNames();
  for (const name of [...assets, ...shells, ASSETS, SHELL]) {
    const cache = await openCache(name);
    const hit = await cached(cache, url.href, { ignoreSearch: true, ignoreVary: true });
    if (hit && hit.status === 200) return hit;
  }
  return undefined;
}

async function rangeFromCache(req) {
  const header = req.headers.get('range');
  // varios trozos a la vez (multipart) o If-Range: a la red
  if (!header || header.includes(',') || req.headers.has('if-range')) return fetch(req);
  const hit = await cachedAnywhere(req);
  if (!hit) return fetch(req);
  const buffer = await hit.arrayBuffer();
  const size = buffer.byteLength;
  const range = parseRange(header, size);
  if (!range) return fetch(req);
  const headers = new Headers();
  const type = hit.headers.get('content-type');
  if (type) headers.set('Content-Type', type);
  headers.set('Accept-Ranges', 'bytes');
  if (range.unsatisfiable) {
    headers.set('Content-Range', 'bytes */' + size);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers });
  }
  const body = buffer.slice(range.start, range.end + 1);
  headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size);
  headers.set('Content-Length', String(body.byteLength));
  return new Response(body, { status: 206, statusText: 'Partial Content', headers });
}

// la página manda 'skip-waiting' cuando el jugador acepta la versión nueva
self.addEventListener('message', (e) => {
  const d = e.data;
  if (d === 'skip-waiting' || (d && d.t === 'skip-waiting')) self.skipWaiting();
  else if (d && d.t === 'release?') e.ports[0]?.postMessage({ t: 'release', release: RELEASE });
  else if (d && (d.t === 'offline-start' || d.t === 'offline-cancel' || d.t === 'offline-status?')) {
    const reply = async () => {
      if (d.t === 'offline-start') {
        if (d.prevHashes && typeof d.prevHashes === 'object') {
          offlinePrevHashesOverride = new Map(Object.entries(d.prevHashes).filter(([, h]) => typeof h === 'string' && h));
        }
        startOfflineDownload();
      }
      if (d.t === 'offline-cancel') cancelOfflineDownload();
      // Reply immediately. Do not await the whole download inside waitUntil —
      // Chrome kills long extendable events (~5 min) and that aborted mid-sync.
      if (!offlineJob || d.t === 'offline-status?') await refreshOfflineStatus();
      const message = { t: 'offline-status', ...offlineStateForPage() };
      if (e.ports && e.ports[0]) e.ports[0].postMessage(message);
      else e.source?.postMessage(message);
    };
    e.waitUntil(reply());
  }
  else if (d && (d.t === 'warm' || d.t === 'warm-stop')) {
    warmGen++;
    warmAbort?.abort();
    warmAbort = null;
    if (d.t !== 'warm' || !Array.isArray(d.urls)) return;
    const urls = d.urls.filter((u) => typeof u === 'string' && u.startsWith(SCOPE.origin + SCOPE.pathname + 'assets/'));
    e.waitUntil(warm(warmGen, urls));
  }
});

// ignoreVary: el servidor puede mandar "Vary: Origin" y los módulos JS/CSS se piden con cabecera Origin
// version: se añade a la URL al bajarlo (?v=) para que la CDN (Cloudflare) no devuelva la copia de antes del despliegue
// la caché puede fallar (borrados los datos del sitio con el worker aún vivo, almacenamiento lleno o bloqueado): entonces
// se va a la red como sin worker, en vez de dejar la página sin sus archivos
const openCache = (name) => caches.open(name).catch(() => null);
// Match/read must not create empty ro-shell-*/ro-assets-* for the new template
// names — that left ghost caches (0–1 entries) beside the real pack.
const openExistingCache = async (name) => {
  if (!name) return null;
  try {
    if (!(await caches.has(name))) return null;
  } catch { return null; }
  return openCache(name);
};
const cached = (cache, req, opts) => (cache ? cache.match(req, opts).catch(() => undefined) : undefined);
const store = (cache, req, res) => void cache?.put(req, res).catch(() => {});

async function matchInCaches(req, names, opts) {
  for (const name of names) {
    const hit = await cached(await openExistingCache(name), req, opts);
    if (hit) return hit;
  }
  return undefined;
}

async function cacheFirst(req, cacheName, version) {
  const { assets } = await allPackCacheNames();
  const hit = await matchInCaches(req, [...assets, cacheName], { ignoreVary: true });
  if (hit) return hit;
  let net = req;
  if (version) {
    const u = new URL(req.url);
    u.searchParams.set('v', version);
    net = u.href;
  }
  const res = await fetch(net);
  if (res.ok && res.status === 200) {
    const pack = await resolvePackCaches();
    // Always write into the existing pack cache, never a fresh empty template name.
    store(await openCache(pack.assets), req, res.clone());
  }
  return res;
}

// el índice de los assets va siempre a la red (la caché solo sin conexión): si se pidió mientras se subía un
// despliegue y se guardó uno viejo, con cacheFirst se quedaría atascado y el código nuevo no encontraría lo nuevo
async function networkFirst(req, cacheName) {
  const pack = await resolvePackCaches();
  const cache = await openCache(cacheName === ASSETS ? pack.assets : cacheName === SHELL ? pack.shell : cacheName);
  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (res.ok && res.status === 200) store(cache, req, res.clone());
    return res;
  } catch (err) {
    const hit = await cached(cache, req, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  }
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await openCache(cacheName);
  const hit = await cached(cache, req, { ignoreVary: true });
  const net = fetch(req).then((res) => {
    if (res.ok || res.type === 'opaque') store(cache, req, res.clone());
    return res;
  });
  return hit || net;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // la música va por <audio>, que pide trozos (Range): si el archivo entero está guardado se sirve el trozo desde la
  // caché (así suena sin conexión); si no, la sirve la red tal cual
  if (req.headers.has('range')) {
    if (url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname)) e.respondWith(rangeFromCache(req));
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(staleWhileRevalidate(req, FONTS));
    return;
  }
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;

  // solo la portada es el juego; otras páginas (legal.html) van a la red como cualquier web
  if (req.mode === 'navigate' && (url.pathname === SCOPE.pathname || url.pathname === SCOPE.pathname + 'index.html')) {
    e.respondWith((async () => {
      const { shells } = await allPackCacheNames();
      const hit = await matchInCaches(INDEX, [...shells, SHELL], { ignoreVary: true });
      return hit || fetch(req);
    })());
    return;
  }
  if (url.pathname === SCOPE.pathname + 'assets/manifest.json') {
    e.respondWith(networkFirst(req, ASSETS));
    return;
  }
  if (url.pathname.startsWith(SCOPE.pathname + 'assets/')) {
    e.respondWith(cacheFirst(req, ASSETS, ASSETS));
    return;
  }
  e.respondWith((async () => {
    const { shells } = await allPackCacheNames();
    const hit = await matchInCaches(req, [...shells, SHELL], { ignoreSearch: true, ignoreVary: true });
    return hit || fetch(req);
  })());
});
