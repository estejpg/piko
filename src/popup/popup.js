(function () {
  const SITES = {
    instagram: { name: "Instagram", url: "https://www.instagram.com/", match: "https://*.instagram.com/*" },
    youtube: { name: "YouTube", url: "https://www.youtube.com/", match: "https://www.youtube.com/*" }
  };
  const history = window.IgBulkDownloadHistory;
  const status = document.getElementById("status");
  const buttonFor = (action) => document.querySelector(`button[data-action="${action}"]`);

  function formatTime(savedAt) {
    const date = new Date(savedAt);
    const today = date.toDateString() === new Date().toDateString();
    return date.toLocaleString(undefined, today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" });
  }

  async function renderHistory() {
    const [entries, batch] = await Promise.all([history.list(), history.getLastBatch()]);
    const rows = entries.slice(0, 5).map((entry) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = name.title = entry.filename;
      const time = document.createElement("span");
      time.className = "muted";
      time.textContent = formatTime(entry.savedAt);
      row.append(name, time);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement("li");
      empty.className = "muted";
      empty.textContent = "Files you save will show here.";
      rows.push(empty);
    }
    document.getElementById("history").replaceChildren(...rows);
    buttonFor("clear").hidden = !entries.length;

    // Files the browser downloaded itself are out of Piko's reach.
    const undoable = batch ? batch.entries.filter((entry) => entry.canUndo).length : 0;
    const undo = buttonFor("undo");
    undo.hidden = !undoable;
    undo.setAttribute("aria-label", `Undo the last save, ${undoable} ${undoable === 1 ? "file" : "files"}`);
  }

  // Only a page on the same site can reach the folder, so a tab there does the work.
  async function undo() {
    const batch = await history.getLastBatch();
    const site = batch && SITES[batch.source];
    if (!site) return "There is nothing to undo.";
    const tabs = await chrome.tabs.query({ url: site.match });
    if (!tabs.length) return `Open ${site.name} in a tab, then undo.`;
    tabs.sort((a, b) => Number(b.active) - Number(a.active));

    for (const tab of tabs) {
      try {
        const result = await chrome.tabs.sendMessage(tab.id, { type: window.IG_BULK_MESSAGES.UNDO_LAST_BATCH });
        if (!result) continue;
        if (!result.ok) return result.reason;
        const kept = result.failed ? ` ${result.failed} changed since and stayed.` : "";
        return `Removed ${result.removed} ${result.removed === 1 ? "file" : "files"}.${kept}`;
      } catch (error) {
        // This tab was opened before Piko was installed or updated. Try the next one.
      }
    }
    return `Reload your ${site.name} tab, then undo.`;
  }

  const actions = {
    settings: () => chrome.runtime.openOptionsPage(),
    instagram: () => chrome.tabs.create({ url: SITES.instagram.url }),
    youtube: () => chrome.tabs.create({ url: SITES.youtube.url }),
    undo,
    async clear() {
      await history.clear();
      return "List cleared. Your files are still there.";
    }
  };

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    button.disabled = true;
    try {
      const message = await actions[button.dataset.action]();
      status.textContent = typeof message === "string" ? message : "";
    } catch (error) {
      status.textContent = "That didn’t work. Try again.";
    }
    button.disabled = false;
    renderHistory();
  });

  window.IgBulkSettingsStore.load().then(({ folders }) => {
    document.querySelectorAll("[data-folder]").forEach((element) => {
      const folder = folders[element.dataset.folder];
      element.textContent = folder ? `Saves to “${folder}”` : "Saves to Downloads";
    });
  });
  renderHistory();
})();
