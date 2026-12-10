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
  e.waitUntil(precache());
});

// When SHELL/ASSETS version names change, copy unchanged entries from the previous
// caches into the new ones before deleting the old caches. Without this, a one-byte
// asset change renamed ro-assets-* and forced a full ~270 MB re-download.
async function migrateVersionedCaches() {
  const keep = new Set([SHELL, ASSETS, FONTS]);
  const keys = await caches.keys();
  const oldShell = keys.filter((k) => k.startsWith('ro-shell-') && k !== SHELL);
  const oldAssets = keys.filter((k) => k.startsWith('ro-assets-') && k !== ASSETS);

  async function carryOver(targetName, oldNames) {
    if (!oldNames.length) return;
    const target = await openCache(targetName);
    if (!target) return;
    for (const name of oldNames) {
      const old = await openCache(name);
      if (!old) continue;
      for (const req of await old.keys()) {
        const existing = await cached(target, req, { ignoreSearch: true, ignoreVary: true });
        if (existing) continue;
        const res = await cached(old, req);
        if (res && res.status === 200) await target.put(req, res).catch(() => {});
      }
    }
  }

  await carryOver(SHELL, oldShell);
  await carryOver(ASSETS, oldAssets);
  await Promise.all(keys.filter((k) => k.startsWith('ro-') && !keep.has(k)).map((k) => caches.delete(k)));
}

self.addEventListener('activate', (e) => {
  e.waitUntil(migrateVersionedCaches().then(() => self.clients.claim()));
});

// precarga desde la plaza (prefetch.ts): la página manda los archivos de los mapas de sus stages y aquí se bajan y
// guardan de uno en uno, sin pasar por la página (en el iPhone, la memoria de la página es la que cierra Safari).
// 'warm-stop' (al salir de la plaza) la corta para dejar la red a la partida.
let warmGen = 0;
let warmAbort = null;
async function warm(gen, urls) {
  const cache = await openCache(ASSETS);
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
const cacheForPath = (path) => (path.startsWith('assets/') ? ASSETS : SHELL);

function safeListPath(path) {
  return typeof path === 'string' && path.length > 0 && !path.startsWith('/') && !/^[a-z]+:/i.test(path)
    && !path.split('/').some((part) => part === '..' || part === '.' || part === '');
}

// la lista, de la red (y se guarda); sin red, la última guardada
let offlineListCache = null;
async function offlineList() {
  const url = scopeUrl(OFFLINE_LIST);
  let data = null;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) {
      const copy = res.clone();
      data = await res.json();
      store(await openCache(SHELL), url, copy);
    }
  } catch {
    // sin red
  }
  if (!data) {
    const hit = await cached(await openCache(SHELL), url, { ignoreSearch: true, ignoreVary: true });
    if (hit) data = await hit.json().catch(() => null);
  }
  if (!data || !Array.isArray(data.files)) {
    if (offlineListCache) return offlineListCache;
    throw new Error('list');
  }
  offlineListCache = data.files
    .filter((entry) => Array.isArray(entry) && safeListPath(entry[0]) && Number.isFinite(entry[1]) && entry[1] >= 0)
    .map((entry) => [entry[0], entry[1], typeof entry[2] === 'string' && entry[2] ? entry[2] : null]);
  return offlineListCache;
}

function headerSize(res) {
  const length = res.headers.get('content-length');
  return length !== null && /^\d+$/.test(length) ? Number(length) : null;
}

const HASH_HEADER = 'x-ro-hash';

// lo guardado en SHELL y ASSETS, por ruta relativa: { size, hash } (hash null si la respuesta no lo tiene)
async function cachedEntries() {
  const entries = new Map();
  for (const name of [SHELL, ASSETS]) {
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
      if (previous === undefined || size > previous.size) entries.set(path, { size, hash: hash || null });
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
    return hit.size === size;
  }
  return hit.size === size;
};

function offlineSummary(files, entries) {
  let doneBytes = 0, doneFiles = 0, totalBytes = 0;
  for (const [path, size, hash] of files) {
    totalBytes += size;
    if (isCachedEntry(entries, path, size, hash)) {
      doneFiles++;
      doneBytes += size;
    }
  }
  return { doneBytes, totalBytes, doneFiles, totalFiles: files.length };
}

// Drop cached paths that are no longer published (keeps storage tidy after removals).
async function pruneRemovedOfflineFiles(files) {
  const keep = new Set(files.map(([path]) => path));
  for (const name of [SHELL, ASSETS]) {
    const cache = await openCache(name);
    if (!cache) continue;
    for (const req of await cache.keys()) {
      const path = relativePath(req.url);
      if (path === null || keep.has(path)) continue;
      // Keep the shell precache navigation document and anything outside the offline list's care.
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
    await pruneRemovedOfflineFiles(files);
    const summary = offlineSummary(files, await cachedEntries());
    const complete = summary.totalFiles > 0 && summary.doneFiles === summary.totalFiles;
    let state = 'idle';
    if (complete) state = 'done';
    else if (summary.doneFiles > 0 && summary.doneFiles < summary.totalFiles) state = 'update';
    else if (offlineState.state === 'cancelled' || offlineState.state === 'error') state = offlineState.state;
    offlineState = { ...offlineState, ...summary, state, error: state === 'error' ? offlineState.error : null };
  } catch {
    offlineState = { ...offlineState, state: 'error', error: 'list' };
  }
  return offlineState;
}

const isQuotaError = (err) => !!err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(String(err.message || '')));

async function downloadOne(job, path, size, hash) {
  const url = scopeUrl(path);
  const cache = await openCache(cacheForPath(path));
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
    const files = await offlineList();
    await pruneRemovedOfflineFiles(files);
    const entries = await cachedEntries();
    offlineState = { state: 'running', ...offlineSummary(files, entries), failed: 0, error: null };
    reportOffline(true);
    const pending = files.filter(([path, size, hash]) => !isCachedEntry(entries, path, size, hash));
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
    offlineState = { state, ...summary, failed: job.failed, error };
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
  for (const name of [ASSETS, SHELL]) {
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
  if (d === 'skip-waiting') self.skipWaiting();
  else if (d && d.t === 'release?') e.ports[0]?.postMessage({ t: 'release', release: RELEASE });
  else if (d && (d.t === 'offline-start' || d.t === 'offline-cancel' || d.t === 'offline-status?')) {
    const reply = async () => {
      let running = null;
      if (d.t === 'offline-start') running = startOfflineDownload();
      if (d.t === 'offline-cancel') cancelOfflineDownload();
      if (!offlineJob) await refreshOfflineStatus();
      const message = { t: 'offline-status', ...offlineStateForPage() };
      if (e.ports && e.ports[0]) e.ports[0].postMessage(message);
      else e.source?.postMessage(message);
      // mantiene vivo el worker mientras dura la descarga (hasta que el navegador lo pare)
      if (running) await running;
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
const cached = (cache, req, opts) => (cache ? cache.match(req, opts).catch(() => undefined) : undefined);
const store = (cache, req, res) => void cache?.put(req, res).catch(() => {});

async function cacheFirst(req, cacheName, version) {
  const cache = await openCache(cacheName);
  const hit = await cached(cache, req, { ignoreVary: true });
  if (hit) return hit;
  let net = req;
  if (version) {
    const u = new URL(req.url);
    u.searchParams.set('v', version);
    net = u.href;
  }
  const res = await fetch(net);
  if (res.ok && res.status === 200) store(cache, req, res.clone());
  return res;
}

// el índice de los assets va siempre a la red (la caché solo sin conexión): si se pidió mientras se subía un
// despliegue y se guardó uno viejo, con cacheFirst se quedaría atascado y el código nuevo no encontraría lo nuevo
async function networkFirst(req, cacheName) {
  const cache = await openCache(cacheName);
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
    e.respondWith(caches.match(INDEX, { cacheName: SHELL, ignoreVary: true }).catch(() => undefined).then((r) => r || fetch(req)));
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
  e.respondWith(caches.match(req, { cacheName: SHELL, ignoreSearch: true, ignoreVary: true }).catch(() => undefined).then((r) => r || fetch(req)));
});
