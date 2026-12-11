// «Download for offline»: guarda en el dispositivo todos los archivos del juego (offline-files.json, generado al servir
// o publicar) para jugar sin conexión, música incluida. La descarga la hace el service worker (sw.js), así que sigue
// aunque se cierre este panel y, mientras el worker viva, aunque se cierre la página. Aquí solo está el botón y el panel.
// Botones: en Opciones, junto a «Instalar» (#opt-install), y arriba en la portada (#sp-top).
(() => {
  "use strict";
  if (!("serviceWorker" in navigator) || !window.caches) return;

  const TEXT = {
    en: {
      button: "Download for offline",
      downloading: "Downloading… {pct}%",
      available: "Available offline",
      update: "Update offline files",
      updating: "Updating… {pct}%",
      updateNote: "A game update is available. Only new or changed files will be downloaded; files you already have are kept.",
      title: "Download for offline",
      intro: "Save the whole game (maps, characters, sounds and music) on this device so you can play without an internet connection.",
      size: "Total size: {total}",
      progress: "{done} / {total} · {pct}%",
      files: "{done} of {total} files",
      start: "Download",
      resume: "Resume download",
      cancel: "Cancel",
      close: "Close",
      running: "Downloading… You can close this window and keep playing.",
      done: "Available offline. Open the game from its Home Screen icon to play without a connection.",
      cancelled: "Download paused. Resume it whenever you like; files already saved are skipped.",
      quota: "There is not enough storage space on this device to save the whole game. Free up some space and try again.",
      network: "Some files could not be downloaded ({failed}). Check your connection and resume the download.",
      list: "The list of game files could not be loaded. Check your connection and try again.",
      noWorker: "The offline support is still starting. Try again in a few seconds.",
    },
    "zh-TW": {
      button: "下載離線版",
      downloading: "下載中… {pct}%",
      available: "可離線遊玩",
      update: "更新離線檔案",
      updating: "更新中… {pct}%",
      updateNote: "有遊戲更新。只會下載新增或變更的檔案，已儲存的檔案會保留。",
      title: "下載離線版",
      intro: "把整個遊戲（地圖、角色、音效和音樂）存到這部裝置，沒有網路也可以玩。",
      size: "總大小：{total}",
      progress: "{done} / {total} · {pct}%",
      files: "{done} / {total} 個檔案",
      start: "下載",
      resume: "繼續下載",
      cancel: "取消",
      close: "關閉",
      running: "下載中… 你可以關閉這個視窗繼續玩。",
      done: "可離線遊玩。請從主畫面的遊戲圖示開啟，沒有網路也能玩。",
      cancelled: "下載已暫停。隨時可以繼續，已儲存的檔案不會重新下載。",
      quota: "這部裝置的儲存空間不足，無法儲存整個遊戲。請清出一些空間後再試。",
      network: "有些檔案下載失敗（{failed} 個）。請檢查網路連線後繼續下載。",
      list: "無法載入遊戲檔案清單。請檢查網路連線後再試。",
      noWorker: "離線功能仍在啟動中，請稍後幾秒再試。",
    },
    es: {
      button: "Descargar sin conexión",
      downloading: "Descargando… {pct}%",
      available: "Disponible sin conexión",
      update: "Actualizar archivos sin conexión",
      updating: "Actualizando… {pct}%",
      updateNote: "Hay una actualización del juego. Solo se descargarán los archivos nuevos o cambiados; los que ya tienes se conservan.",
      title: "Descargar para jugar sin conexión",
      intro: "Guarda el juego completo (mapas, personajes, sonidos y música) en este dispositivo para jugar sin conexión a internet.",
      size: "Tamaño total: {total}",
      progress: "{done} / {total} · {pct}%",
      files: "{done} de {total} archivos",
      start: "Descargar",
      resume: "Reanudar descarga",
      cancel: "Cancelar",
      close: "Cerrar",
      running: "Descargando… Puedes cerrar esta ventana y seguir jugando.",
      done: "Disponible sin conexión. Abre el juego desde su icono de la pantalla de inicio para jugar sin conexión.",
      cancelled: "Descarga en pausa. Reanúdala cuando quieras; los archivos ya guardados no se vuelven a bajar.",
      quota: "No hay suficiente espacio de almacenamiento en este dispositivo para guardar el juego completo. Libera espacio e inténtalo de nuevo.",
      network: "No se pudieron descargar algunos archivos ({failed}). Comprueba tu conexión y reanuda la descarga.",
      list: "No se pudo cargar la lista de archivos del juego. Comprueba tu conexión e inténtalo de nuevo.",
      noWorker: "El soporte sin conexión aún se está iniciando. Inténtalo de nuevo en unos segundos.",
    },
    "pt-BR": {
      button: "Baixar para offline",
      downloading: "Baixando… {pct}%",
      available: "Disponível offline",
      update: "Atualizar arquivos offline",
      updating: "Atualizando… {pct}%",
      updateNote: "Há uma atualização do jogo. Só serão baixados arquivos novos ou alterados; os que você já tem são mantidos.",
      title: "Baixar para jogar offline",
      intro: "Salve o jogo inteiro (mapas, personagens, sons e música) neste dispositivo para jogar sem conexão com a internet.",
      size: "Tamanho total: {total}",
      progress: "{done} / {total} · {pct}%",
      files: "{done} de {total} arquivos",
      start: "Baixar",
      resume: "Retomar download",
      cancel: "Cancelar",
      close: "Fechar",
      running: "Baixando… Você pode fechar esta janela e continuar jogando.",
      done: "Disponível offline. Abra o jogo pelo ícone na tela de início para jogar sem conexão.",
      cancelled: "Download pausado. Retome quando quiser; os arquivos já salvos não são baixados de novo.",
      quota: "Não há espaço de armazenamento suficiente neste dispositivo para salvar o jogo inteiro. Libere espaço e tente de novo.",
      network: "Alguns arquivos não puderam ser baixados ({failed}). Verifique sua conexão e retome o download.",
      list: "Não foi possível carregar a lista de arquivos do jogo. Verifique sua conexão e tente de novo.",
      noWorker: "O suporte offline ainda está iniciando. Tente de novo em alguns segundos.",
    },
    ja: {
      button: "オフライン用に保存",
      downloading: "ダウンロード中… {pct}%",
      available: "オフラインで利用可能",
      update: "オフラインファイルを更新",
      updating: "更新中… {pct}%",
      updateNote: "ゲームの更新があります。新規または変更されたファイルだけをダウンロードし、保存済みのファイルはそのまま残します。",
      title: "オフライン用にダウンロード",
      intro: "ゲーム全体（マップ、キャラクター、効果音、音楽）をこの端末に保存して、インターネット接続なしで遊べます。",
      size: "合計サイズ：{total}",
      progress: "{done} / {total} · {pct}%",
      files: "{done} / {total} ファイル",
      start: "ダウンロード",
      resume: "ダウンロードを再開",
      cancel: "キャンセル",
      close: "閉じる",
      running: "ダウンロード中… このウィンドウを閉じてプレイを続けられます。",
      done: "オフラインで利用可能。ホーム画面のアイコンから開くと、接続なしで遊べます。",
      cancelled: "ダウンロードを一時停止しました。いつでも再開できます。保存済みのファイルは再取得しません。",
      quota: "この端末の空き容量が足りず、ゲーム全体を保存できません。空き容量を増やしてからもう一度お試しください。",
      network: "一部のファイルをダウンロードできませんでした（{failed}）。接続を確認して再開してください。",
      list: "ゲームファイルの一覧を読み込めませんでした。接続を確認してからもう一度お試しください。",
      noWorker: "オフライン機能を準備中です。数秒後にもう一度お試しください。",
    },
  };

  // el idioma del juego: lo guarda en localStorage («ro-survivors:settings») y lo pone en <html lang>
  function currentLang() {
    let lang = null;
    try {
      const saved = JSON.parse(localStorage.getItem("ro-survivors:settings") || "null");
      if (saved && typeof saved.lang === "string") lang = saved.lang;
    } catch {}
    lang = lang || document.documentElement.lang || "en";
    if (TEXT[lang]) return lang;
    const lower = lang.toLowerCase();
    if (lower.startsWith("zh")) return "zh-TW";
    if (lower.startsWith("pt")) return "pt-BR";
    if (lower.startsWith("es")) return "es";
    if (lower.startsWith("ja")) return "ja";
    return "en";
  }
  const t = (key, values) => {
    let text = TEXT[currentLang()][key] ?? TEXT.en[key] ?? key;
    for (const [name, value] of Object.entries(values || {})) text = text.split("{" + name + "}").join(String(value));
    return text;
  };

  const fmtBytes = (bytes) => {
    const mb = bytes / 1e6;
    if (mb >= 1000) return (mb / 1000).toFixed(2) + " GB";
    if (mb >= 10) return Math.round(mb) + " MB";
    return mb.toFixed(1) + " MB";
  };

  const READY_KEY = "ro-survivors.offline-ready";
  const APPLY_KEY = "ro-offline-apply";
  const PACK_KEY = "ro-survivors.offline-pack";
  const ACKED_KEY = "ro-survivors.offline-acked";
  let ackedHashes = null;
  let status = { state: "idle", doneBytes: 0, totalBytes: 0, doneFiles: 0, totalFiles: 0, failed: 0, error: null };
  let workerMissing = false;
  let waitingUpdate = false;
  let promptReady = false;
  let updateInFlight = false;
  try { promptReady = localStorage.getItem(READY_KEY) === "1"; } catch {}

  function loadAcked() {
    try {
      const raw = localStorage.getItem(ACKED_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") return null;
      if (data.hashes && typeof data.hashes === "object") ackedHashes = data.hashes;
      return data;
    } catch { return null; }
  }
  function saveAcked(digest, hashes) {
    try {
      localStorage.setItem(ACKED_KEY, JSON.stringify({ digest: digest || null, hashes: hashes || {} }));
      ackedHashes = hashes || {};
      if (digest) localStorage.setItem(PACK_KEY, String(digest));
    } catch {}
  }
  loadAcked();

  async function snapshotCachedList() {
    if (ackedHashes && Object.keys(ackedHashes).length) return;
    try {
      const url = new URL("offline-files.json", document.baseURI).href;
      for (const name of await caches.keys()) {
        if (!(name === "ro-shell" || name.startsWith("ro-shell-"))) continue;
        const hit = await caches.open(name).then((c) => c.match(url, { ignoreSearch: true }));
        if (!hit) continue;
        const data = await hit.json();
        if (!data || !Array.isArray(data.files)) continue;
        const hashes = {};
        for (const entry of data.files) {
          if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[2] === "string" && entry[2]) {
            hashes[entry[0]] = entry[2];
          }
        }
        if (Object.keys(hashes).length) {
          saveAcked(data.digest || null, hashes);
          return;
        }
      }
    } catch {}
  }

  async function refreshWaiting() {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      waitingUpdate = !!(registration && (registration.waiting || (registration.installing && navigator.serviceWorker.controller)));
    } catch { waitingUpdate = false; }
    render();
  }

  const percent = () => (status.totalBytes ? Math.min(100, Math.floor((status.doneBytes / status.totalBytes) * 100)) : 0);
  const isComplete = () => status.state === "done" || (status.totalFiles > 0 && status.doneFiles >= status.totalFiles);

  async function activeWorker() {
    const registration = await navigator.serviceWorker.getRegistration();
    return navigator.serviceWorker.controller || registration?.active || null;
  }

  function send(message) {
    return new Promise(async (resolve) => {
      const worker = await activeWorker();
      if (!worker) {
        workerMissing = true;
        render();
        resolve(null);
        return;
      }
      workerMissing = false;
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(null), 20000);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        if (event.data && event.data.t === "offline-status") applyStatus(event.data);
        resolve(event.data);
      };
      worker.postMessage(message, [channel.port2]);
    });
  }

  function applyStatus(data) {
    status = {
      state: data.state || "idle",
      doneBytes: Number(data.doneBytes) || 0,
      totalBytes: Number(data.totalBytes) || 0,
      doneFiles: Number(data.doneFiles) || 0,
      totalFiles: Number(data.totalFiles) || 0,
      failed: Number(data.failed) || 0,
      error: data.error || null,
    };
    if (status.state === "running") updateInFlight = true;
    const complete = status.state === "done";
    const packReady = complete || (status.totalFiles > 0 && status.doneFiles >= status.totalFiles && status.state !== "running");
    try {
      if (packReady) {
        localStorage.setItem(READY_KEY, "1");
        promptReady = true;
        if (data.digest) localStorage.setItem(PACK_KEY, String(data.digest));
      } else if (status.totalFiles > 0 && status.doneFiles === 0 && status.state !== "running") {
        localStorage.removeItem(READY_KEY); promptReady = false;
      }
    } catch {}
    render();
    // After a manual update finishes (state === done), reload once so the new
    // program files and version label from the stable caches are used. Do not
    // key off doneFiles alone — adoptLegacy runs after downloads with doneFiles
    // already at totalFiles while state is still running.
    if (complete && updateInFlight) {
      updateInFlight = false;
      // Persist acked hashes in the background; reload immediately so #sp-version
      // picks up the new main bundle written into the pack cache.
      void (async () => {
        try {
          const res = await fetch(new URL("offline-files.json", document.baseURI), { cache: "no-store" });
          if (res.ok) {
            const data = await res.json();
            const hashes = {};
            if (data && Array.isArray(data.files)) {
              for (const entry of data.files) {
                if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[2] === "string" && entry[2]) {
                  hashes[entry[0]] = entry[2];
                }
              }
            }
            saveAcked(data.digest || null, hashes);
          }
        } catch {}
      })();
      try {
        if (sessionStorage.getItem("ro-offline-reloaded") === "1") {
          sessionStorage.removeItem("ro-offline-reloaded");
        } else {
          sessionStorage.setItem("ro-offline-reloaded", "1");
          location.reload();
        }
      } catch { location.reload(); }
    }
  }

  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data && event.data.t === "offline-status") applyStatus(event.data);
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => void send({ t: "offline-status?" }));

  // ---------- interfaz ----------
  const style = document.createElement("style");
  style.textContent = [
    "#offline-dl{z-index:60}",
    "#offline-dl .offline-window{width:min(440px,calc((100vw - 32px) / var(--ui,1)))}",
    "#offline-dl .offline-intro{margin:0 0 10px;line-height:1.45}",
    "#offline-dl .offline-bar{position:relative;height:18px;overflow:hidden;background:linear-gradient(#3a3f4c,#555b6a);border:1px solid #2a2e38;border-radius:9px;box-shadow:inset 0 1px 2px #00000080;margin:6px 0}",
    "#offline-dl .offline-bar>div{height:100%;width:0;background:linear-gradient(90deg,#2465d6,#3ea2f2 70%,#8ee0ff);transition:width .2s ease-out}",
    "#offline-dl.done .offline-bar>div{background:linear-gradient(90deg,#2c9a52,#55c878)}",
    "#offline-dl .offline-bar>span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:var(--fs-xs,10px);font-weight:800;color:#fff;text-shadow:0 1px 1px #000,0 0 2px #000;font-variant-numeric:tabular-nums}",
    "#offline-dl .offline-files{display:block;color:var(--ro-muted,#6c7896);font-size:var(--fs-sm,11px);text-align:right}",
    "#offline-dl .offline-note{margin:10px 0 0;line-height:1.45}",
    "#offline-dl .offline-note.error{color:#b3261e;font-weight:800}",
    "#offline-dl .offline-note.ok{color:#1f7a3f;font-weight:800}",
    "#opt-offline.done,#sp-offline.done{color:#1f7a3f}",
  ].join("\n");
  document.head.append(style);

  const optInstall = document.getElementById("opt-install");
  const optButton = document.createElement("button");
  optButton.className = "ro-btn";
  optButton.id = "opt-offline";
  optButton.type = "button";
  if (optInstall) optInstall.after(optButton);
  else document.querySelector("#options .btn-row")?.prepend(optButton);

  const top = document.getElementById("sp-top");
  const topButton = document.createElement("button");
  topButton.className = "sp-news-btn";
  topButton.id = "sp-offline";
  topButton.type = "button";
  if (top) top.insertBefore(topButton, document.getElementById("sp-lang"));

  const overlay = document.createElement("div");
  overlay.id = "offline-dl";
  overlay.className = "overlay hidden";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "offline-dl-title");
  overlay.innerHTML = [
    '<div class="ro-window offline-window">',
    '  <div class="ro-title" id="offline-dl-title"></div>',
    '  <div class="ro-body">',
    '    <p class="offline-intro"></p>',
    '    <div class="offline-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div></div><span></span></div>',
    '    <small class="offline-files"></small>',
    '    <p class="offline-note" aria-live="polite"></p>',
    "  </div>",
    '  <div class="btn-row pad">',
    '    <button class="ro-btn primary" id="offline-dl-go" type="button"></button>',
    '    <button class="ro-btn hidden" id="offline-dl-cancel" type="button"></button>',
    '    <span class="spacer"></span>',
    '    <button class="ro-btn" id="offline-dl-close" type="button"></button>',
    "  </div>",
    "</div>",
  ].join("\n");
  document.body.append(overlay);

  const $ = (selector) => overlay.querySelector(selector);
  const goButton = $("#offline-dl-go");
  const cancelButton = $("#offline-dl-cancel");
  const closeButton = $("#offline-dl-close");

  function needsUpdate() {
    return waitingUpdate
      || status.state === "update"
      || (status.totalFiles > 0 && status.doneFiles > 0 && status.doneFiles < status.totalFiles
        && status.state !== "running" && status.state !== "done");
  }

  function buttonLabel() {
    if (status.state === "running") return t(status.doneFiles > 0 ? "updating" : "downloading", { pct: percent() });
    if (needsUpdate()) return t("update");
    if (isComplete() || (promptReady && status.state === "idle" && status.totalFiles === 0)) return "✓ " + t("available");
    return t("button");
  }

  function render() {
    const label = buttonLabel();
    for (const button of [optButton, topButton]) {
      button.textContent = label;
      button.classList.toggle("done", isComplete());
    }
    overlay.classList.toggle("done", isComplete());
    $("#offline-dl-title").textContent = t("title");
    $(".offline-intro").textContent = t("intro");
    const pct = percent();
    $(".offline-bar>div").style.width = pct + "%";
    $(".offline-bar").setAttribute("aria-valuenow", String(pct));
    $(".offline-bar>span").textContent = status.totalBytes
      ? t("progress", { done: fmtBytes(status.doneBytes), total: fmtBytes(status.totalBytes), pct })
      : "";
    $(".offline-files").textContent = status.totalFiles ? t("files", { done: status.doneFiles, total: status.totalFiles }) : "";

    const note = $(".offline-note");
    note.classList.remove("error", "ok");
    let message = "";
    if (workerMissing) message = t("noWorker");
    else if (status.state === "running") message = t("running");
    else if (isComplete()) { message = t("done"); note.classList.add("ok"); }
    else if (needsUpdate()) message = t("updateNote");
    else if (status.state === "cancelled") message = t("cancelled");
    else if (status.state === "error" && status.error === "quota") { message = t("quota"); note.classList.add("error"); }
    else if (status.state === "error" && status.error === "network") { message = t("network", { failed: status.failed }); note.classList.add("error"); }
    else if (status.state === "error" && status.error === "list") { message = t("list"); note.classList.add("error"); }
    else if (status.totalBytes) message = t("size", { total: fmtBytes(status.totalBytes) });
    note.textContent = message;

    const running = status.state === "running";
    goButton.classList.toggle("hidden", running || (isComplete() && !needsUpdate()));
    goButton.textContent = needsUpdate() ? t("update") : (status.doneBytes > 0 || status.state === "cancelled" || status.state === "error" ? t("resume") : t("start"));
    cancelButton.classList.toggle("hidden", !running);
    cancelButton.textContent = t("cancel");
    closeButton.textContent = t("close");
  }

  function openPanel() {
    overlay.classList.remove("hidden");
    render();
    void send({ t: "offline-status?" });
  }
  function closePanel() {
    overlay.classList.add("hidden");
  }

  optButton.addEventListener("click", openPanel);
  topButton.addEventListener("click", openPanel);
  closeButton.addEventListener("click", closePanel);
  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) closePanel();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !overlay.classList.contains("hidden")) {
      event.stopPropagation();
      closePanel();
    }
  }, true);

  async function applyWaitingWorker() {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return false;
    try { sessionStorage.setItem(APPLY_KEY, "1"); } catch {}
    const waiting = registration.waiting || registration.installing;
    if (waiting) waiting.postMessage({ t: "skip-waiting", apply: true });
    // Take over existing clients (needed when activate deferred claim for legacy packs).
    (registration.active || waiting)?.postMessage({ t: "claim-clients" });
    await new Promise((resolve) => {
      const done = () => { navigator.serviceWorker.removeEventListener("controllerchange", done); resolve(); };
      navigator.serviceWorker.addEventListener("controllerchange", done);
      setTimeout(resolve, 8000);
    });
    return true;
  }

  goButton.addEventListener("click", () => {
    // con el gesto del usuario: pide que el navegador no borre los datos guardados
    try {
      navigator.storage?.persist?.().catch(() => {});
    } catch {}
    status = { ...status, state: "running", error: null };
    updateInFlight = true;
    render();
    void (async () => {
      const swapped = needsUpdate() ? await applyWaitingWorker() : false;
      await send({ t: "offline-start", prevHashes: ackedHashes || undefined });
      // After activating a waiting worker, reload once the differential sync has
      // been kicked so the new program files from the offline list are used.
      if (swapped) {
        try { sessionStorage.setItem(APPLY_KEY, "1"); } catch {}
      }
    })();
  });
  cancelButton.addEventListener("click", () => void send({ t: "offline-cancel" }));

  window.addEventListener("ro-lang", render);
  window.addEventListener("storage", (event) => {
    if (event.key === "ro-survivors:settings") render();
  });

  async function quickPackCheck() {
    if (!promptReady) return;
    try {
      const res = await fetch(new URL("offline-files.json", document.baseURI), { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const dig = data && (data.digest || (String(data.count) + ":" + String(data.bytes)));
      if (!dig) return;
      let prev = null;
      try { prev = localStorage.getItem(PACK_KEY); } catch {}
      if (!prev) {
        let cachedDig = null;
        try {
          for (const name of await caches.keys()) {
            if (!name.startsWith("ro-shell")) continue;
            const hit = await caches.open(name).then((c) => c.match(new URL("offline-files.json", document.baseURI).href, { ignoreSearch: true }));
            if (!hit) continue;
            const json = await hit.json();
            cachedDig = json.digest || (String(json.count) + ":" + String(json.bytes));
            break;
          }
        } catch {}
        if (cachedDig && cachedDig !== dig) {
          status = {
            state: "update",
            doneBytes: Math.max(0, (Number(data.bytes) || 1) - 1),
            totalBytes: Number(data.bytes) || 0,
            doneFiles: Math.max(0, (Number(data.count) || 1) - 1),
            totalFiles: Number(data.count) || 0,
            failed: 0,
            error: null,
          };
          render();
        } else if (cachedDig && cachedDig === dig) {
          try { localStorage.setItem(PACK_KEY, dig); } catch {}
        }
        return;
      }
      if (prev !== dig) {
        status = {
          state: "update",
          doneBytes: Math.max(0, (Number(data.bytes) || 1) - 1),
          totalBytes: Number(data.bytes) || 0,
          doneFiles: Math.max(0, (Number(data.count) || 1) - 1),
          totalFiles: Number(data.count) || 0,
          failed: 0,
          error: null,
        };
        render();
      }
    } catch {}
  }

  render();
  void refreshWaiting();
  void (async () => {
    await snapshotCachedList();
    await quickPackCheck();
  })();
  navigator.serviceWorker.ready.then(async () => {
    await snapshotCachedList();
    await send({ t: "offline-status?" });
    await refreshWaiting();
    await quickPackCheck();
    let apply = false;
    try { apply = sessionStorage.getItem(APPLY_KEY) === "1"; if (apply) sessionStorage.removeItem(APPLY_KEY); } catch {}
    if (apply) {
      status = { ...status, state: "running", error: null };
      updateInFlight = true;
      render();
      openPanel();
      void send({ t: "offline-start", prevHashes: ackedHashes || undefined });
    }
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => void refreshWaiting());
  void navigator.serviceWorker.getRegistration().then((registration) => {
    registration?.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => void refreshWaiting());
      void refreshWaiting();
    });
  }).catch(() => {});
  setInterval(() => void refreshWaiting(), 15000);
})();
