(function () {
  function defaults() {
    const base = globalThis.IG_BULK_DEFAULT_SETTINGS;
    return { ...base, folders: { ...base.folders } };
  }

  function normalize(nextSettings) {
    const base = defaults();
    const input = nextSettings || {};
    const folders = input.folders || {};
    return {
      filenamePattern: String(input.filenamePattern || "").trim() || base.filenamePattern,
      filenamePreset: String(input.filenamePreset || (input.filenamePattern ? "custom" : base.filenamePreset)),
      folders: {
        instagram: String(folders.instagram || ""),
        youtube: String(folders.youtube || "")
      },
      showFeedButton: input.showFeedButton === undefined ? base.showFeedButton : Boolean(input.showFeedButton),
      showReliabilityToasts: input.showReliabilityToasts !== false,
      enableKeyboardShortcuts: Boolean(input.enableKeyboardShortcuts)
    };
  }

  function call(method, value) {
    return new Promise((resolve, reject) => {
      chrome.storage.local[method](value, (result) => {
        const error = chrome.runtime && chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
    });
  }

  async function load() {
    try {
      const data = await call("get", ["settings"]);
      return normalize(data && data.settings);
    } catch (error) {
      return defaults();
    }
  }

  // Patches run one at a time so two quick changes cannot overwrite each other.
  let queue = Promise.resolve();

  function patch(patchValue) {
    const run = queue.then(async () => {
      const current = await load();
      const next = { ...current, ...(patchValue || {}) };
      if (patchValue && patchValue.folders) next.folders = { ...current.folders, ...patchValue.folders };
      const settings = normalize(next);
      await call("set", { settings });
      return settings;
    });
    queue = run.catch(() => {});
    return run;
  }

  function subscribe(callback) {
    const listener = (changes, areaName) => {
      if (areaName !== "local" || !changes.settings) return;
      callback(normalize(changes.settings.newValue), normalize(changes.settings.oldValue));
    };
    chrome.storage.onChanged.addListener(listener);
    return function unsubscribe() {
      chrome.storage.onChanged.removeListener(listener);
    };
  }

  globalThis.IgBulkSettingsStore = { defaults, load, normalize, patch, subscribe };
})();
