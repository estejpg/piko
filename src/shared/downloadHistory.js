(function () {
  const HISTORY_KEY = "downloadHistory";
  const LAST_BATCH_KEY = "lastDownloadBatch";
  const MAX_ENTRIES = 40;
  const SITE_NAMES = { instagram: "Instagram", youtube: "YouTube" };

  function storageGet(keys) {
    return new Promise((resolve) => {
      if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) resolve({});
      else chrome.storage.local.get(keys, (data) => resolve(data || {}));
    });
  }

  function storageSet(value) {
    return new Promise((resolve) => {
      if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) resolve();
      else chrome.storage.local.set(value, resolve);
    });
  }

  // Every read-then-write goes through one queue, shared with other tabs on the same site.
  let queue = Promise.resolve();
  function exclusive(task) {
    const locks = globalThis.navigator && navigator.locks;
    const run = queue.then(() => (locks ? locks.request("piko-history", task) : task()));
    queue = run.catch(() => {});
    return run;
  }

  function normalizeEntry(entry) {
    const value = entry || {};
    return {
      id: String(value.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      filename: String(value.filename || "file"),
      directoryName: String(value.directoryName || ""),
      source: String(value.source || "piko"),
      mediaType: String(value.mediaType || "media"),
      savedAt: Number(value.savedAt || Date.now()),
      size: Number(value.size || 0),
      canUndo: Boolean(value.canUndo && value.directoryName)
    };
  }

  async function list() {
    const data = await storageGet([HISTORY_KEY]);
    return (Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : []).map(normalizeEntry);
  }

  async function getLastBatch() {
    const data = await storageGet([LAST_BATCH_KEY]);
    const batch = data[LAST_BATCH_KEY];
    if (!batch || !Array.isArray(batch.entries) || !batch.entries.length) return null;
    const entries = batch.entries.map(normalizeEntry);
    return {
      id: String(batch.id || ""),
      savedAt: Number(batch.savedAt || Date.now()),
      directoryName: String(batch.directoryName || ""),
      source: String(batch.source || entries[0].source || ""),
      entries
    };
  }

  function record(entries, meta) {
    const info = meta || {};
    const savedAt = info.savedAt || Date.now();
    const normalized = (Array.isArray(entries) ? entries : [entries]).filter(Boolean).map((entry) => {
      const directoryName = entry.directoryName || info.directoryName || "";
      return normalizeEntry({
        ...entry,
        savedAt,
        directoryName,
        source: entry.source || info.source,
        canUndo: Boolean(directoryName && entry.filename)
      });
    });
    if (!normalized.length) return Promise.resolve(null);

    const batch = {
      id: `batch-${savedAt}-${Math.random().toString(36).slice(2, 8)}`,
      savedAt,
      directoryName: info.directoryName || normalized[0].directoryName,
      source: info.source || normalized[0].source,
      entries: normalized
    };
    return exclusive(async () => {
      const history = [...normalized, ...(await list())].slice(0, MAX_ENTRIES);
      await storageSet({ [HISTORY_KEY]: history, [LAST_BATCH_KEY]: batch });
      return batch;
    });
  }

  function clear() {
    return exclusive(() => storageSet({ [HISTORY_KEY]: [], [LAST_BATCH_KEY]: null }));
  }

  function refuse(reason) {
    return { ok: false, removed: 0, failed: 0, reason };
  }

  // Removes only files Piko wrote, only from the folder it wrote them to, and only if they
  // have not changed since. Anything it could not remove stays in the batch for another try.
  function undoLastBatch(options) {
    const { site, batchId } = options || {};
    return exclusive(async () => {
      const batch = await getLastBatch();
      if (!batch) return refuse("There is nothing to undo.");
      if (batchId && batch.id !== batchId) return refuse("Something newer was saved since. Undo it from the Piko popup.");

      const undoable = batch.entries.filter((entry) => entry.canUndo);
      if (!undoable.length) {
        return refuse("These files went to your browser’s Downloads folder, so Piko can’t remove them.");
      }
      if (site && SITE_NAMES[batch.source] && batch.source !== site) {
        return refuse(`The last save was on ${SITE_NAMES[batch.source]}. Open a tab there to undo it.`);
      }

      const downloader = globalThis.IgBulkDownloader;
      const directory = downloader && (await downloader.openStoredFolder({ request: true }));
      if (!directory) return refuse("Piko no longer has access to the folder.");
      if (batch.directoryName && directory.name !== batch.directoryName) {
        return refuse(`Those files are in “${batch.directoryName}”, but Piko now saves to “${directory.name}”.`);
      }

      let removed = 0;
      const kept = [];
      for (const entry of undoable) {
        try {
          const file = await (await directory.getFileHandle(entry.filename)).getFile();
          if (entry.size && file.size !== entry.size) {
            kept.push(entry);
            continue;
          }
          await directory.removeEntry(entry.filename);
          removed += 1;
        } catch (error) {
          if (error.name !== "NotFoundError") kept.push(entry);
        }
      }

      const keptIds = new Set(kept.map((entry) => entry.id));
      const goneIds = new Set(undoable.filter((entry) => !keptIds.has(entry.id)).map((entry) => entry.id));
      await storageSet({
        [HISTORY_KEY]: (await list()).filter((entry) => !goneIds.has(entry.id)),
        [LAST_BATCH_KEY]: kept.length ? { ...batch, entries: kept } : null
      });

      if (!removed) {
        return { ...refuse(kept.length ? "The files couldn’t be removed." : "The files were already gone."), failed: kept.length };
      }
      return { ok: true, removed, failed: kept.length, directoryName: directory.name };
    });
  }

  globalThis.IgBulkDownloadHistory = { clear, getLastBatch, list, record, undoLastBatch };
})();
