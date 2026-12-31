(function () {
  const MSG = window.IG_BULK_MESSAGES;
  const settingsStore = window.IgBulkSettingsStore;
  const downloader = window.IgBulkDownloader;
  const ui = window.IgBulkYouTubeThumbnailControl;

  const CARDS = [
    "yt-lockup-view-model",
    "ytm-shorts-lockup-view-model",
    "ytd-rich-grid-media",
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-reel-item-renderer"
  ].join(",");
  const VIDEO_LINKS = "a[href*='/watch?v='], a[href^='/shorts/'], a[href*='youtube.com/shorts/']";
  const THUMBNAIL_MOUNTS = ["yt-thumbnail-view-model", "ytd-thumbnail", "a[href^='/shorts/']", "a#thumbnail", "a[href*='/watch?v=']"];
  const ADS = "ytd-ad-slot-renderer, ytd-promoted-video-renderer, ytd-display-ad-renderer";
  const THUMBNAIL_FILES = ["maxresdefault.jpg", "sddefault.jpg", "hqdefault.jpg", "mqdefault.jpg"];
  const THUMBNAILS = { one: "thumbnail", many: "thumbnails" };
  // Below this width YouTube's row has no room for words, so Piko shows icons like it does.
  const LABEL_WIDTH = 860;

  let settings = settingsStore.defaults();
  let route = readRoute();
  let watchControl = null;
  let screenshotButton = null;
  let pageMenu = null;
  let selectionDock = null;
  let toastHost = null;
  let selectionMode = false;
  let selectionBusy = false;

  const selected = new Map();
  const cards = new Map(); // card element -> { controls, mount, videoId }

  // --- Routes ------------------------------------------------------------------------

  function videoIdFromHref(href) {
    try {
      const url = new URL(href, location.origin);
      const id = url.pathname === "/watch" ? url.searchParams.get("v") : (url.pathname.match(/^\/shorts\/([^/]+)/) || [])[1];
      return /^[\w-]{6,}$/.test(id || "") ? id : "";
    } catch (error) {
      return "";
    }
  }

  function readRoute() {
    const { pathname, search } = location;
    const videoId = videoIdFromHref(location.href);
    if (videoId) return { type: pathname === "/watch" ? "watch" : "shorts", key: videoId, videoId };
    const listing =
      /^\/(?:$|feed\/|results$|playlist$|hashtag\/|gaming\b|@[^/]+|(?:channel|c|user)\/[^/]+)/.test(pathname);
    return { type: listing ? "listing" : "other", key: `${pathname}${pathname === "/results" || pathname === "/playlist" ? search : ""}`, videoId: "" };
  }

  // --- What is being saved -----------------------------------------------------------

  function textFrom(node) {
    if (!node) return "";
    return String(node.getAttribute("title") || node.getAttribute("content") || node.textContent || "").replace(/\s+/g, " ").trim();
  }

  function firstText(root, selectors) {
    for (const selector of selectors) {
      const text = textFrom(root.querySelector(selector));
      if (text) return text;
    }
    return "";
  }

  function cleanChannel(value) {
    return String(value || "").replace(/^@/, "").trim();
  }

  function handleFromRoute() {
    return cleanChannel(decodeURIComponent((location.pathname.match(/^\/(@[^/]+)/) || [])[1] || ""));
  }

  function currentVideo() {
    const pageTitle = document.title.replace(/^\(\d+\)\s*/, "").replace(/\s+-\s+YouTube$/, "");
    const watch = document.querySelector("ytd-watch-metadata");
    return {
      videoId: route.videoId,
      title: (route.type === "watch" && watch && firstText(watch, ["h1 yt-formatted-string", "h1"])) || pageTitle || route.videoId,
      channel:
        cleanChannel(
          route.type === "watch"
            ? watch && firstText(watch, ["ytd-channel-name a", "#owner a[href^='/@']"])
            : firstText(document, ["yt-reel-channel-bar-view-model a[href^='/@']", "ytd-reel-video-renderer[is-active] ytd-channel-name a"])
        ) || "youtube"
    };
  }

  function videoFromCard(card, videoId) {
    const image = card.querySelector("img[src*='ytimg.com/vi']");
    return {
      videoId,
      title: firstText(card, ["#video-title", "h3[title]", "h3 a", "h3", "a[title]"]) || videoId,
      channel:
        cleanChannel(firstText(card, ["ytd-channel-name a", "#channel-name a", "a[href^='/@']"])) || handleFromRoute() || "youtube",
      previewUrl: (image && image.src) || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
    };
  }

  function itemFor(video, extra) {
    return {
      id: video.videoId,
      ownerUsername: video.channel,
      title: video.title,
      takenAt: Math.floor(Date.now() / 1000),
      ...extra
    };
  }

  // YouTube has the largest size for some videos only, and answers 404 for the rest.
  async function loadThumbnail(videoId, { signal, onProgress }) {
    for (const file of THUMBNAIL_FILES) {
      try {
        return await downloader.fetchBlob(`https://i.ytimg.com/vi/${videoId}/${file}`, onProgress, signal);
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    throw downloader.failure("NOT_FOUND", "YouTube has no thumbnail for this video.");
  }

  function thumbnailItem(video) {
    return itemFor(video, { mediaType: "thumbnail", ext: "jpg", load: (options) => loadThumbnail(video.videoId, options) });
  }

  // --- Saving ------------------------------------------------------------------------

  function toasts() {
    if (!toastHost) toastHost = window.IgBulkToastHost.createToastHost();
    return toastHost;
  }

  function save(options) {
    return window.IgBulkSaveTask.run({ toasts: toasts(), settings, ...options });
  }

  function saveThumbnail(video, button) {
    return save({ button, title: "Saving thumbnail", noun: THUMBNAILS, resolve: () => ({ items: [thumbnailItem(video)] }) });
  }

  function saveTranscript(button) {
    const video = currentVideo();
    return save({
      button,
      title: "Reading transcript",
      noun: { one: "transcript", many: "transcripts" },
      async resolve({ signal, update }) {
        const { text } = await window.IgBulkYouTubeTranscript.extractTranscript(video.videoId, {
          signal,
          onProgress: (lines) => update(`${lines} lines`, 0.6)
        });
        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        return { items: [itemFor(video, { mediaType: "transcript", ext: "txt", load: async () => blob })] };
      }
    });
  }

  function saveScreenshot(button) {
    let frame;
    try {
      frame = window.IgBulkYouTubeFrame.captureFrame();
    } catch (error) {
      toasts().show({ title: error.title || "Couldn’t take a screenshot", detail: error.title ? error.message : "", tone: "warning" });
      return Promise.resolve();
    }
    const video = currentVideo();
    const item = itemFor(video, {
      id: `${video.videoId}-${frame.label}`,
      // Two screenshots in the same second are different pictures.
      stableId: false,
      mediaType: "screenshot",
      ext: "png",
      load: frame.toBlob
    });
    return save({
      button,
      title: "Saving screenshot",
      noun: { one: "screenshot", many: "screenshots" },
      resolve: () => ({ items: [item] })
    });
  }

  async function saveSelection() {
    const videos = [...selected.values()];
    if (!videos.length || selectionBusy) return;
    selectionBusy = true;
    selectionDock.setBusy(true);
    try {
      const result = await save({
        askForFolder: true,
        title: "Saving thumbnails",
        noun: THUMBNAILS,
        onProgress: selectionDock.setProgress,
        resolve: () => ({ items: videos.map(thumbnailItem) })
      });
      if (!result.cancelled && !result.problem) {
        // Keep only what failed selected, ready for another try.
        const failed = new Set(result.failedItems.map((item) => item.id));
        videos.forEach((video) => failed.has(video.videoId) || selected.delete(video.videoId));
      }
    } finally {
      selectionBusy = false;
      selectionDock.setBusy(false);
      syncSelection();
    }
  }

  async function chooseFolder() {
    try {
      const handle = await downloader.chooseBulkDirectory();
      toasts().show({ title: "Folder chosen", detail: `YouTube files now go to “${handle.name}”.`, tone: "success" });
    } catch (error) {
      if (error.name !== "AbortError") toasts().show({ title: "Folder not changed", detail: error.message, tone: "warning" });
    }
  }

  function openOptions() {
    try {
      chrome.runtime.sendMessage({ type: MSG.OPEN_OPTIONS });
    } catch (error) {
      // Chrome cuts old tabs off when the extension updates.
      toasts().show({ title: "Piko was updated", detail: "Reload this page to keep using it.", tone: "warning" });
    }
  }

  // --- Select mode -------------------------------------------------------------------

  function syncSelection() {
    cards.forEach(({ controls, mount, videoId }) => {
      const isSelected = selected.has(videoId);
      controls.setSelectionMode(selectionMode);
      controls.setSelected(isSelected);
      mount.classList.toggle("ig-bulk-youtube-card--selected", isSelected);
    });
    selectionDock.update([...selected.values()]);
  }

  function setSelectionMode(enabled) {
    if (selectionBusy) return;
    selectionMode = Boolean(enabled) && ["listing", "watch"].includes(route.type);
    if (!selectionMode) selected.clear();
    pageMenu.setPressed("select", selectionMode);
    selectionDock.setVisible(selectionMode);
    updateMenuVisibility();
    syncSelection();
  }

  function toggleCard(card) {
    const entry = cards.get(card);
    if (!entry || selectionBusy) return;
    if (selected.has(entry.videoId)) selected.delete(entry.videoId);
    else selected.set(entry.videoId, videoFromCard(card, entry.videoId));
    syncSelection();
  }

  // In Select mode a click anywhere on a thumbnail selects it instead of playing it.
  function onSelectClick(event) {
    if (!selectionMode || event.metaKey || event.ctrlKey || event.shiftKey || !event.target.closest) return;
    if (event.target.closest(".ig-bulk-youtube-card-controls")) return;
    const mount = event.target.closest(".ig-bulk-youtube-card");
    const card = mount && mount.closest(CARDS);
    if (!card || !cards.has(card)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggleCard(card);
  }

  function onSelectKey(event) {
    if (!selectionMode || event.key !== "Escape" || window.IgBulkShortcuts.isEditableTarget(event.target)) return;
    setSelectionMode(false);
  }

  // --- Thumbnails in lists -----------------------------------------------------------

  function removeCard(card) {
    const entry = cards.get(card);
    entry.controls.element.remove();
    entry.mount.classList.remove("ig-bulk-youtube-card", "ig-bulk-youtube-card--selected");
    cards.delete(card);
  }

  function decorateCard(card, videoId) {
    const existing = cards.get(card);
    if (existing && existing.videoId === videoId && existing.controls.element.isConnected && card.contains(existing.mount)) return;
    if (existing) removeCard(card);

    // The picture itself where YouTube has an element for it, otherwise the link around it.
    const mount = THUMBNAIL_MOUNTS.map((selector) => card.querySelector(selector)).find(Boolean);
    if (!mount) return;
    mount.querySelectorAll(".ig-bulk-youtube-card-controls").forEach((node) => node.remove());
    const controls = ui.createCardControls({
      // YouTube reuses cards for other videos, so read the card at the moment of the click.
      download: (button) => saveThumbnail(videoFromCard(card, cards.get(card).videoId), button),
      select: () => toggleCard(card)
    });
    mount.classList.add("ig-bulk-youtube-card");
    mount.appendChild(controls.element);
    cards.set(card, { controls, mount, videoId });
  }

  function refreshCards() {
    const found = new Map();
    const scope =
      route.type === "listing" ? document : route.type === "watch" ? document.querySelector("#related, ytd-watch-next-secondary-results-renderer") : null;
    if (scope) {
      scope.querySelectorAll(VIDEO_LINKS).forEach((link) => {
        const card = link.closest(CARDS);
        if (!card || found.has(card) || link.closest(ADS)) return;
        const videoId = videoIdFromHref(link.href);
        if (videoId) found.set(card, videoId);
      });
    }
    [...cards.keys()].forEach((card) => found.has(card) || removeCard(card));
    found.forEach((videoId, card) => decorateCard(card, videoId));
    syncSelection();
  }

  // --- Buttons beside the video ------------------------------------------------------

  function isShown(element) {
    return Boolean(element && element.isConnected && element.getClientRects().length);
  }

  function firstShown(selector) {
    return Array.from(document.querySelectorAll(selector)).find(isShown) || null;
  }

  function refreshWatchControl() {
    const isShort = route.type === "shorts";
    const target = isShort
      ? firstShown("reel-action-bar-view-model, ytd-reel-video-renderer[is-active] #actions")
      : route.type === "watch" && firstShown("ytd-watch-metadata #top-level-buttons-computed");
    if (!target) {
      if (watchControl) watchControl.element.remove();
      return;
    }

    if (!watchControl) {
      watchControl = ui.createYouTubeThumbnailControl({
        screenshot: saveScreenshot,
        thumbnail: (button) => saveThumbnail(currentVideo(), button),
        transcript: saveTranscript
      });
    }
    // After YouTube's own actions, so Share and Save stay together.
    const more = isShort ? null : target.parentElement.querySelector(":scope > #button-shape");
    if (isShort && watchControl.element.parentElement !== target) target.prepend(watchControl.element);
    if (!isShort && more && more.previousElementSibling !== watchControl.element) more.before(watchControl.element);
    if (!isShort && !more && watchControl.element.parentElement !== target) target.append(watchControl.element);
    const metadata = target.closest("ytd-watch-metadata");
    watchControl.setLayout(isShort ? "column" : "row", metadata && metadata.clientWidth < LABEL_WIDTH);
    const native = Array.from(target.querySelectorAll("button")).filter(
      (button) => isShown(button) && !button.disabled && button.getAttribute("aria-disabled") !== "true" && !button.closest("#ig-bulk-youtube-control")
    );
    watchControl.matchNative(native.at(-1));
  }

  function refreshScreenshotButton() {
    const controls = route.type === "watch" && document.querySelector("#movie_player .ytp-right-controls");
    if (!controls) {
      if (screenshotButton) screenshotButton.remove();
      return;
    }
    if (!screenshotButton) screenshotButton = ui.createScreenshotButton(saveScreenshot);
    if (controls.contains(screenshotButton)) return;
    const settingsButton = controls.querySelector(".ytp-settings-button");
    if (settingsButton) settingsButton.before(screenshotButton);
    else controls.prepend(screenshotButton);
  }

  // Under a video the bar would cover the same actions, so it waits until they scroll away.
  function updateMenuVisibility() {
    const actions = watchControl && watchControl.element;
    const actionsOnScreen = route.type === "watch" && (!isShown(actions) || actions.getBoundingClientRect().bottom > 88);
    const hasMenu = route.type === "listing" || (route.type === "watch" && !actionsOnScreen);
    pageMenu.setVisible(hasMenu && !selectionMode && !document.fullscreenElement);
  }

  // --- Page changes ------------------------------------------------------------------

  function throttle(task, ms) {
    let timer = null;
    return () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        task();
      }, ms);
    };
  }

  function refresh() {
    const next = readRoute();
    if (next.type !== route.type || next.key !== route.key) {
      route = next;
      if (selectionMode && !selectionBusy) setSelectionMode(false);
    }
    pageMenu.ensureMounted();
    selectionDock.ensureMounted();
    refreshWatchControl();
    refreshScreenshotButton();
    refreshCards();
    updateMenuVisibility();
  }

  const scheduleRefresh = throttle(refresh, 200);

  function observePage() {
    ["yt-navigate-finish", "yt-page-data-updated", "fullscreenchange"].forEach((type) => document.addEventListener(type, scheduleRefresh));
    window.addEventListener("popstate", scheduleRefresh);
    window.addEventListener("resize", scheduleRefresh);
    // Capturing on the document hears every scrolling element on the page.
    document.addEventListener("scroll", throttle(updateMenuVisibility, 80), { capture: true, passive: true });
    window.IgBulkTheme.onChange(scheduleRefresh);

    const interesting = `${VIDEO_LINKS}, ytd-watch-metadata, #top-level-buttons-computed, reel-action-bar-view-model, .ytp-right-controls`;
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") return scheduleRefresh();
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE || /\big-bulk/.test(node.getAttribute("class") || "")) continue;
          if (node.matches(interesting) || node.querySelector(interesting) || record.target.id === "top-level-buttons-computed") return scheduleRefresh();
        }
        for (const node of record.removedNodes) {
          if (node === screenshotButton || (watchControl && node === watchControl.element)) return scheduleRefresh();
        }
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["href"], childList: true, subtree: true });
  }

  async function init() {
    settings = await settingsStore.load();
    const shortcuts = window.IgBulkShortcuts.createShortcutController({
      enabled: settings.enableKeyboardShortcuts,
      onSaveCurrent: () => route.videoId && saveThumbnail(currentVideo()),
      onToggleSelect: () => setSelectionMode(!selectionMode)
    });
    settingsStore.subscribe((nextSettings) => {
      settings = nextSettings;
      shortcuts.setEnabled(settings.enableKeyboardShortcuts);
    });
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== MSG.UNDO_LAST_BATCH) return false;
      window.IgBulkDownloadHistory.undoLastBatch({ site: "youtube" }).then(sendResponse);
      return true;
    });
    downloader.getStoredDirectoryHandle().then(downloader.syncFolderName, () => {});

    pageMenu = ui.createPageMenu({ folder: chooseFolder, select: () => setSelectionMode(!selectionMode), settings: openOptions });
    selectionDock = window.IgBulkSelectionDock.createSelectionDock({
      emptyText: "Pick thumbnails to save",
      clear() {
        selected.clear();
        syncSelection();
      },
      done: () => setSelectionMode(false),
      download: saveSelection
    });
    window.addEventListener("click", onSelectClick, true);
    window.addEventListener("keydown", onSelectKey, true);
    refresh();
    observePage();
  }

  init();
})();
