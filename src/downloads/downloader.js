(function () {
  const DB_NAME = "ig-bulk-downloader";
  const STORE_NAME = "handles";
  const HANDLE_KEY = "bulkDirectory";
  const MAX_ATTEMPTS = 3;
  const STALL_MS = 20000;
  const PARALLEL = 3;

  function failure(code, message, extra) {
    return Object.assign(new Error(message), { code }, extra);
  }

  function abortError() {
    return Object.assign(new Error("Cancelled."), { name: "AbortError", code: "CANCELLED" });
  }

  function currentSite() {
    const host = location.hostname;
    if (/(^|\.)youtube\.com$/.test(host)) return "youtube";
    if (/(^|\.)instagram\.com$/.test(host)) return "instagram";
    return "";
  }

  // --- The chosen folder -------------------------------------------------------------

  function withStore(mode, use) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(STORE_NAME, mode);
        const result = use(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => {
          db.close();
          resolve(result.result);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  }

  async function getStoredDirectoryHandle() {
    return (await withStore("readonly", (store) => store.get(HANDLE_KEY))) || null;
  }

  async function rememberFolder(handle) {
    if (handle) await withStore("readwrite", (store) => store.put(handle, HANDLE_KEY));
    else await withStore("readwrite", (store) => store.delete(HANDLE_KEY));
    await syncFolderName(handle);
  }

  async function syncFolderName(handle) {
    const site = currentSite();
    if (!site || !globalThis.IgBulkSettingsStore) return;
    const name = handle ? handle.name : "";
    try {
      const settings = await globalThis.IgBulkSettingsStore.load();
      if (settings.folders[site] !== name) await globalThis.IgBulkSettingsStore.patch({ folders: { [site]: name } });
    } catch (error) {
      // The name is only a label in the popup.
    }
  }

  async function hasPermission(handle, request) {
    const mode = { mode: "readwrite" };
    if (!handle.queryPermission || (await handle.queryPermission(mode)) === "granted") return true;
    return Boolean(request && (await handle.requestPermission(mode)) === "granted");
  }

  // Returns the saved folder if it still exists and Piko may write to it.
  async function openStoredFolder(options) {
    try {
      const handle = await getStoredDirectoryHandle();
      if (!handle || !(await hasPermission(handle, options && options.request))) return null;
      try {
        await handle.keys().next();
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
        await rememberFolder(null);
        return null;
      }
      return handle;
    } catch (error) {
      return null;
    }
  }

  async function chooseBulkDirectory() {
    if (!window.showDirectoryPicker) {
      throw failure("UNSUPPORTED", "This browser can’t save to a chosen folder, so files go to Downloads.");
    }
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: "ig-bulk-downloader", mode: "readwrite", startIn: "downloads" });
    } catch (error) {
      if (error.name === "AbortError") throw abortError();
      if (error.name === "SecurityError") {
        throw failure("NEEDS_GESTURE", "Choose a folder from Piko’s menu, then try again.");
      }
      throw failure("FOLDER", "The folder couldn’t be opened.");
    }
    await rememberFolder(handle);
    return handle;
  }

  // Chrome only shows folder prompts for a few seconds after a click, so call this first,
  // before any network request.
  async function prepareFolder(options) {
    const stored = await openStoredFolder({ request: true });
    if (stored) return stored;
    if (!(options && options.prompt) || !window.showDirectoryPicker) return null;
    return chooseBulkDirectory();
  }

  // --- Fetching ----------------------------------------------------------------------

  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(abortError());
      const stop = () => {
        clearTimeout(timer);
        reject(abortError());
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener("abort", stop);
        resolve();
      }, ms);
      if (signal) signal.addEventListener("abort", stop, { once: true });
    });
  }

  async function fetchOnce(url, onProgress, signal) {
    if (signal && signal.aborted) throw abortError();
    const controller = new AbortController();
    const forward = () => controller.abort();
    if (signal) signal.addEventListener("abort", forward, { once: true });
    let stalled = false;
    let timer = null;
    const expectData = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        controller.abort();
      }, STALL_MS);
    };

    try {
      expectData();
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        const expired = [403, 404, 410].includes(response.status);
        throw failure(
          "HTTP",
          expired ? "The file is no longer available. Reload the page and try again." : `The server returned an error (${response.status}).`,
          { status: response.status, retry: response.status >= 500 || response.status === 429 }
        );
      }
      const type = response.headers.get("content-type") || "";
      if (/^text\/html/i.test(type)) throw failure("NOT_MEDIA", "The site sent a web page instead of the file.");

      const total = Number(response.headers.get("content-length")) || 0;
      const reader = response.body.getReader();
      const chunks = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        expectData();
        chunks.push(value);
        loaded += value.byteLength;
        if (onProgress) onProgress({ loaded, total });
      }
      if (!loaded || loaded < total) throw failure("INCOMPLETE", "The download was cut short.", { retry: true });
      return new Blob(chunks, { type });
    } catch (error) {
      if (signal && signal.aborted) throw abortError();
      if (stalled) throw failure("STALLED", "The download stopped responding.", { retry: true });
      if (error.code && typeof error.code === "string") throw error;
      throw failure("NETWORK", "The connection failed.", { retry: true });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", forward);
    }
  }

  async function fetchBlob(url, onProgress, signal) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await fetchOnce(url, onProgress, signal);
      } catch (error) {
        if (!error.retry || attempt >= MAX_ATTEMPTS) throw error;
        await wait(400 * 3 ** (attempt - 1), signal);
      }
    }
  }

  // --- Writing -----------------------------------------------------------------------

  async function existingFile(directory, filename) {
    try {
      return await (await directory.getFileHandle(filename)).getFile();
    } catch (error) {
      if (error.name === "NotFoundError") return null;
      if (error.name === "TypeMismatchError") return { size: 1 };
      throw error;
    }
  }

  // Never overwrites: an empty leftover may be reused, anything else gets a numbered name.
  async function freeName(directory, filename, reserved) {
    for (let number = 1; ; number += 1) {
      const name = number === 1 ? filename : globalThis.IgBulkFilename.withSuffix(filename, number);
      if (reserved.has(name.toLowerCase())) continue;
      reserved.add(name.toLowerCase());
      const file = await existingFile(directory, name);
      if (!file || !file.size) return name;
    }
  }

  async function writeFile(directory, filename, blob) {
    const handle = await directory.getFileHandle(filename, { create: true });
    try {
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
      if ((await handle.getFile()).size !== blob.size) throw failure("WRITE", "The file wasn’t written completely.");
    } catch (error) {
      await directory.removeEntry(filename).catch(() => {});
      throw error;
    }
  }

  function describeWriteError(error) {
    if (error.name === "QuotaExceededError") return failure("FOLDER", "There isn’t enough disk space.", { fatal: true });
    if (error.name === "NotAllowedError") return failure("FOLDER", "Piko lost access to the folder. Choose it again.", { fatal: true });
    if (error.name === "NotFoundError") return failure("FOLDER", "The folder was moved or deleted. Choose it again.", { fatal: true });
    if (error.code && typeof error.code === "string") return error;
    return failure("WRITE", "The file couldn’t be written.");
  }

  function saveWithBrowser(blob, filename) {
    const anchor = document.createElement("a");
    const url = URL.createObjectURL(blob);
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // Saves items to `directory`, or through the browser when it is null.
  // An item is fetched from `url`, or by its own `load({ signal, onProgress })`.
  async function downloadBulk(items, options) {
    const { directory, signal, source, onProgress } = options || {};
    const total = items.length;
    const saved = [];
    const skipped = [];
    const failures = [];
    const reserved = new Set();
    const partial = new Map();
    let next = 0;
    let fatal = null;

    function report() {
      if (!onProgress) return;
      const completed = saved.length + skipped.length + failures.length;
      let sum = completed;
      partial.forEach((fraction) => (sum += fraction));
      onProgress({ completed, total, fraction: Math.min(1, sum / total) });
    }

    async function saveItem(item) {
      if (directory && item.stableName && !item.load) {
        const file = await existingFile(directory, item.filename);
        if (file && file.size) return skipped.push(item);
      }
      const track = ({ loaded, total: size }) => {
        if (!size) return;
        partial.set(item, Math.min(0.98, loaded / size));
        report();
      };
      const blob = item.load ? await item.load({ signal, onProgress: track }) : await fetchBlob(item.url, track, signal);
      if (signal && signal.aborted) throw abortError();
      if (!directory) {
        saveWithBrowser(blob, item.filename);
        return saved.push({ item, filename: item.filename, size: blob.size });
      }
      try {
        const file = item.stableName && (await existingFile(directory, item.filename));
        if (file && file.size === blob.size) return skipped.push(item);
        const filename = await freeName(directory, item.filename, reserved);
        await writeFile(directory, filename, blob);
        return saved.push({ item, filename, size: blob.size });
      } catch (error) {
        throw describeWriteError(error);
      }
    }

    async function worker() {
      while (next < total && !fatal && !(signal && signal.aborted)) {
        const item = items[next];
        next += 1;
        try {
          await saveItem(item);
        } catch (error) {
          if (signal && signal.aborted) return;
          failures.push({ item, error });
          if (error.fatal) fatal = error;
        }
        partial.delete(item);
        report();
        // Chrome drops browser downloads that start at the same moment.
        if (!directory && next < total) await wait(250, signal).catch(() => {});
      }
    }

    await Promise.all(Array.from({ length: directory ? Math.min(PARALLEL, total) : 1 }, worker));

    const directoryName = directory ? directory.name : "";
    let batch = null;
    if (saved.length && globalThis.IgBulkDownloadHistory) {
      const entries = saved.map(({ item, filename, size }) => ({ filename, size, mediaType: item.mediaType }));
      batch = await globalThis.IgBulkDownloadHistory.record(entries, { directoryName, source: source || currentSite() }).catch(() => null);
    }

    const cancelled = Boolean(signal && signal.aborted);
    return {
      batchId: batch && batch.id,
      cancelled,
      directoryName,
      downloaded: saved.length,
      error: fatal || (failures[0] && failures[0].error) || null,
      failed: cancelled ? failures.length : total - saved.length - skipped.length,
      failedItems: items.filter((item) => !skipped.includes(item) && !saved.some((entry) => entry.item === item)),
      skipped: skipped.length,
      total
    };
  }

  globalThis.IgBulkDownloader = {
    chooseBulkDirectory,
    currentSite,
    downloadBulk,
    failure,
    fetchBlob,
    getStoredDirectoryHandle,
    openStoredFolder,
    prepareFolder,
    syncFolderName,
    wait
  };
})();
