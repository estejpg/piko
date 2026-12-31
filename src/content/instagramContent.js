(function () {
  const MSG = window.IG_BULK_MESSAGES;
  const resolver = window.IgBulkMediaResolver;
  const downloader = window.IgBulkDownloader;
  const settingsStore = window.IgBulkSettingsStore;

  const POST_LINKS = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]';
  const RESERVED_PATHS =
    /^\/(?:direct|accounts|challenge|oauth|about|legal|privacy|terms|developer|press|session|web|emails|notifications|your_activity|archive|ads|topics)\b/;
  const POSTS = { one: "post", many: "posts" };
  const FILES = { one: "file", many: "files" };
  const STORIES = { one: "story", many: "stories" };

  let settings = settingsStore.defaults();
  let route = classifyRoute(location.pathname);
  let pageMenu = null; // the bar at the bottom: profile, feed/Explore or story actions
  let pageMenuKind = "";
  let timelineActions = null;
  let tileButtons = null;
  let multiSelect = null;
  let multiSelectKey = "";
  let toastHost = null;
  let shortcutController = null;
  let activeTask = null; // the running "Visible" or "Profile" download
  let selectionMode = false;
  let lastPathname = location.pathname;

  // --- Routes ------------------------------------------------------------------------

  function classifyRoute(pathname) {
    if (!pathname || pathname === "/") return { type: "feed" };
    if (RESERVED_PATHS.test(pathname)) return { type: "excluded" };

    const storyRoute = resolver.parseStoryRoute(pathname);
    if (storyRoute) return storyRoute;
    if (/^\/stories\b/.test(pathname)) return { type: "excluded" };
    if (/^\/reels\/?$/.test(pathname)) return { type: "feed" };
    if (/^\/explore\b/.test(pathname)) return { type: "explore" };

    // Posts live at /p/CODE and at /username/p/CODE. /reels/CODE is the reels feed.
    const post = pathname.match(/^(?:\/[^/]+)?\/(?:p|reels?|tv)\/(?!audio\/)([^/]+)/);
    if (post) return { type: "post", shortcode: post[1] };

    const profile = pathname.match(/^\/([^/]+)(?:\/(reels|tagged|saved))?\/?$/);
    if (profile) return { type: "profile", username: profile[1], tab: profile[2] || "posts" };
    return { type: "other" };
  }

  const isGrid = () => route.type === "profile" || route.type === "explore";
  const isTimeline = () => route.type === "feed" || route.type === "post";

  function menuKindForRoute() {
    if (route.type === "profile" || route.type === "story" || route.type === "explore") return route.type;
    return route.type === "feed" && settings.showFeedButton ? "feed" : "";
  }

  // --- Interface ---------------------------------------------------------------------

  function toasts() {
    if (!toastHost) toastHost = window.IgBulkToastHost.createToastHost();
    return toastHost;
  }

  function createMenu(kind) {
    const shared = { select: () => setSelectionMode(!selectionMode), folder: chooseFolder, options: openOptions };
    if (kind === "profile") {
      return window.IgBulkProfileSideMenu.createProfileSideMenu({
        ...shared,
        visible: () => toggleTask("visible", downloadVisible),
        profile: () => toggleTask("profile", downloadProfile)
      });
    }
    if (kind === "story") {
      return window.IgBulkStoryViewerActions.createStoryViewerActions({
        folder: chooseFolder,
        current: (button) => downloadStory(false, button),
        all: (button) => downloadStory(true, button)
      });
    }
    return window.IgBulkFeedTopButton.createFeedTopButton({
      ...shared,
      select: kind === "explore" ? shared.select : null,
      current: downloadCurrent
    });
  }

  function mountUiForRoute() {
    const kind = menuKindForRoute();
    if (kind !== pageMenuKind) {
      if (pageMenu) pageMenu.destroy();
      pageMenu = kind ? createMenu(kind) : null;
      pageMenuKind = kind;
    }
    if (kind === "profile" && activeTask) pageMenu.setPressed(activeTask.name, activeTask.username === route.username);

    if (timelineActions && !isTimeline()) {
      timelineActions.destroy();
      timelineActions = null;
    }
    if (isTimeline() && !timelineActions) {
      timelineActions = window.IgBulkTimelinePostActions.createTimelinePostActions({
        onDownloadArticle: (article, button) => downloadPost(shortcodeFromElement(article), article, button)
      });
    }

    if (tileButtons && !isGrid()) {
      tileButtons.destroy();
      tileButtons = null;
    }
    if (isGrid() && !tileButtons) {
      tileButtons = window.IgBulkProfileHoverButtons.createProfileHoverButtons({
        onDownloadTile: (anchor, shortcode, button) => downloadPost(shortcode, anchor, button)
      });
    }

    const nextKey = isGrid() ? route.username || route.type : "";
    if (multiSelect && nextKey !== multiSelectKey) {
      setSelectionMode(false);
      multiSelect.destroy();
      multiSelect = null;
    }
    if (nextKey && !multiSelect) {
      multiSelect = window.IgBulkProfileMultiSelect.createProfileMultiSelect({
        onExitSelectionMode: () => setSelectionMode(false),
        onDownloadSelected: downloadSelected
      });
    }
    multiSelectKey = nextKey;

    refreshContextualActions();
  }

  function refreshContextualActions() {
    if (pageMenu) {
      pageMenu.ensureMounted();
      pageMenu.setVisible(!selectionMode);
    }
    if (timelineActions) timelineActions.refresh();
    if (tileButtons) tileButtons.refresh();
    if (multiSelect) multiSelect.refresh();
  }

  function setSelectionMode(enabled) {
    selectionMode = Boolean(enabled) && isGrid();
    if (multiSelect) multiSelect.setActive(selectionMode);
    if (pageMenu) {
      pageMenu.setPressed("select", selectionMode);
      pageMenu.setVisible(!selectionMode);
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

  async function chooseFolder() {
    try {
      const handle = await downloader.chooseBulkDirectory();
      toasts().show({ title: "Folder chosen", detail: `Instagram files now go to “${handle.name}”.`, tone: "success" });
    } catch (error) {
      if (error.name !== "AbortError") toasts().show({ title: "Folder not changed", detail: error.message, tone: "warning" });
    }
  }

  // --- Finding media -----------------------------------------------------------------

  // The problems that will also stop every other request.
  function stopsEverything(error) {
    return ["RATE_LIMITED", "LOGIN_REQUIRED"].includes(error && error.code);
  }

  function fallbackNote() {
    return settings.showReliabilityToasts ? "Instagram’s data wasn’t available, so this is the version on the page." : "";
  }

  // One post, from best source to worst: its link, the id tagged on the page, the page itself.
  async function resolvePost(shortcode, root) {
    let problem = null;
    const lookups = [
      shortcode && (() => resolver.fetchPostItems(shortcode)),
      () => {
        const mediaId = resolver.mediaIdFromElement(root);
        return mediaId ? resolver.fetchMediaItemsById(mediaId) : [];
      }
    ];
    for (const lookup of lookups.filter(Boolean)) {
      try {
        const items = await lookup();
        if (items.length) return { items };
      } catch (error) {
        problem = problem || error;
        if (stopsEverything(error)) break;
      }
    }
    const items = resolver.collectDomMediaWithin(root);
    return items.length ? { items, note: fallbackNote() } : { items, problem };
  }

  async function resolvePosts(shortcodes, { signal, update }) {
    const items = [];
    let missed = 0;
    let problem = null;

    for (let index = 0; index < shortcodes.length && !signal.aborted; index += 1) {
      update(`Finding ${index + 1} of ${shortcodes.length}`, index / shortcodes.length);
      let found = [];
      try {
        found = await resolver.fetchPostItems(shortcodes[index]);
      } catch (error) {
        problem = problem || error;
        if (stopsEverything(error)) {
          missed += shortcodes.length - index;
          problem = error;
          break;
        }
      }
      if (!found.length) found = resolver.collectDomMediaWithin(anchorFor(shortcodes[index]));
      if (found.length) items.push(...found);
      else missed += 1;
      if (index < shortcodes.length - 1) await downloader.wait(250, signal);
    }

    return { items: resolver.dedupeByUrl(items), problem, note: items.length && missed ? missedNote(missed, problem) : "" };
  }

  function missedNote(missed, problem) {
    const posts = `${missed} ${missed === 1 ? POSTS.one : POSTS.many}`;
    if (problem && problem.code === "RATE_LIMITED") return `Instagram is limiting requests, so ${posts} had to wait. Try again in a few minutes.`;
    if (problem && problem.code === "LOGIN_REQUIRED") return `${posts} need you to log in to Instagram.`;
    return `${posts} couldn’t be loaded.`;
  }

  // Every post on the profile, page by page. Stops early only with a reason to show.
  async function resolveProfile(username, { signal, update }) {
    const items = [];
    let total = 0;
    let posts = 0;
    let problem = null;
    update("Finding posts");

    try {
      const user = await resolver.fetchUserInfo(username);
      total = (user && user.totalPosts) || 0;
    } catch (error) {
      // Only needed for the progress bar, unless Instagram is refusing everything.
      if (stopsEverything(error)) return { items, problem: error };
    }

    const seenPages = new Set();
    let nextPage = "";
    try {
      do {
        seenPages.add(nextPage);
        const page = await resolver.fetchProfileFeedPage(username, nextPage);
        if (signal.aborted) break;
        items.push(...page.items);
        posts += page.posts;
        nextPage = page.nextMaxId;
        update(total ? `Found ${posts} of ${total} posts` : `Found ${posts} posts`, total ? Math.min(1, posts / total) : 0.5);
        if (nextPage) await downloader.wait(400, signal);
      } while (nextPage && !seenPages.has(nextPage));
    } catch (error) {
      if (error.name === "AbortError") throw error;
      problem = error;
    }

    if (!items.length && !stopsEverything(problem)) {
      const onPage = resolver.collectProfileShortcodes();
      if (onPage.length) return resolvePosts(onPage, { signal, update });
    }
    let note = "";
    if (problem && items.length) {
      const missed = total - posts;
      note = missed > 0 ? missedNote(missed, problem) : "Instagram stopped partway, so some posts may be missing.";
    }
    return { items: resolver.dedupeByUrl(items), problem, note };
  }

  function anchorFor(shortcode) {
    return Array.from(document.querySelectorAll(POST_LINKS)).find((link) => resolver.shortcodeFromUrl(link.href) === shortcode);
  }

  function shortcodeFromElement(root) {
    const link = root.matches(POST_LINKS) ? root : root.querySelector(POST_LINKS);
    if (link) return resolver.shortcodeFromUrl(link.href);
    // An open post without its own link is the one in the address bar.
    return route.type === "post" ? resolver.shortcodeFromUrl(location.href) : null;
  }

  function mostVisible(selector) {
    let best = null;
    let bestArea = 0;
    document.querySelectorAll(selector).forEach((element) => {
      const rect = element.getBoundingClientRect();
      const width = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
      const height = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
      const area = Math.max(0, width) * Math.max(0, height);
      if (area > bestArea) {
        bestArea = area;
        best = element;
      }
    });
    return best;
  }

  // --- Saving ------------------------------------------------------------------------

  function save(options) {
    return window.IgBulkSaveTask.run({ toasts: toasts(), settings, noun: FILES, ...options });
  }

  function downloadPost(shortcode, root, button) {
    return save({ button, title: "Saving post", resolve: () => resolvePost(shortcode, root) });
  }

  function downloadCurrent() {
    const open = resolver.shortcodeFromUrl(location.href);
    const root = mostVisible("[role='dialog'] article, [aria-modal='true'] article") || mostVisible("main article") || mostVisible(POST_LINKS);
    const shortcode = open || (root && shortcodeFromElement(root));
    return save({
      title: "Saving post",
      resolve: () => (shortcode || root ? resolvePost(shortcode, root) : { items: resolver.collectVisibleDomMedia().slice(0, 1) })
    });
  }

  function downloadStory(all, button) {
    // The viewer moves on by itself, so note what is on screen before any request.
    const story = resolver.parseStoryRoute(location.pathname) || route;
    const visible = story.mediaId ? {} : resolver.visibleStory();
    const onPage = all ? [] : resolver.collectVisibleStoryDomMedia(story.username);
    return save({
      button,
      title: all ? "Saving stories" : "Saving story",
      noun: STORIES,
      async resolve() {
        let problem = null;
        try {
          const items = await resolver.fetchStoryItems({ ...story, ...visible, all });
          if (items.length) return { items };
        } catch (error) {
          problem = error;
        }
        return onPage.length ? { items: onPage, note: fallbackNote() } : { items: [], problem };
      }
    });
  }

  // "Visible" and "Profile" run one at a time, and pressing the button again cancels.
  async function toggleTask(name, start) {
    const previous = activeTask;
    if (previous) previous.controller.abort();
    if (previous && previous.name === name && previous.username === route.username) return;

    const task = { name, username: route.username, controller: new AbortController() };
    activeTask = task;
    if (previous && pageMenu) pageMenu.setPressed(previous.name, false);
    if (pageMenu) pageMenu.setPressed(name, true);
    try {
      await start(task.controller);
    } finally {
      if (activeTask === task) {
        activeTask = null;
        if (pageMenu) pageMenu.setPressed(name, false);
      }
    }
  }

  function downloadVisible(controller) {
    const shortcodes = resolver.collectProfileShortcodes({ visibleOnly: true });
    return save({
      controller,
      askForFolder: true,
      title: "Saving visible posts",
      async resolve(context) {
        const found = await resolvePosts(shortcodes, context);
        return found.items.length || found.problem ? found : { items: resolver.collectVisibleDomMedia() };
      }
    });
  }

  function downloadProfile(controller) {
    const username = route.username || resolver.usernameFromPath();
    return save({
      controller,
      askForFolder: true,
      title: `Saving @${username}`,
      resolve: (context) => resolveProfile(username, context)
    });
  }

  async function downloadSelected(shortcodes, controls) {
    controls.setBusy(true);
    try {
      const result = await save({
        askForFolder: true,
        title: "Saving selection",
        onProgress: controls.setProgress,
        resolve: (context) => resolvePosts(shortcodes, context)
      });
      if (!result.cancelled && !result.problem && !result.failed) controls.clearSelection();
    } finally {
      controls.setBusy(false);
    }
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

  function update() {
    if (location.pathname !== lastPathname) {
      lastPathname = location.pathname;
      const nextRoute = classifyRoute(location.pathname);
      const changedPlace = nextRoute.type !== route.type || nextRoute.username !== route.username || nextRoute.tab !== route.tab;
      if (changedPlace && selectionMode) setSelectionMode(false);
      route = nextRoute;
      mountUiForRoute();
      return;
    }
    refreshContextualActions();
  }

  const scheduleUpdate = throttle(update, 150);

  function observePageChanges() {
    const interesting = `${POST_LINKS}, article, video, [role="dialog"], [aria-modal="true"]`;
    const observer = new MutationObserver((records) => {
      if (location.pathname !== lastPathname) return scheduleUpdate();
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE || /\big-bulk/.test(node.getAttribute("class") || "")) continue;
          if (node.matches(interesting) || node.querySelector(interesting)) return scheduleUpdate();
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    window.addEventListener("scroll", scheduleUpdate, { passive: true, capture: true });
    window.addEventListener("popstate", scheduleUpdate);
    window.addEventListener("message", (event) => {
      if (event.source !== window || event.origin !== location.origin) return;
      const message = event.data || {};
      if (message.source === MSG.BRIDGE_SOURCE && message.type === MSG.ROUTE_CHANGE) scheduleUpdate();
    });

    settingsStore.subscribe((nextSettings) => {
      settings = nextSettings;
      shortcutController.setEnabled(settings.enableKeyboardShortcuts);
      mountUiForRoute();
    });
  }

  async function init() {
    settings = await settingsStore.load();
    shortcutController = window.IgBulkShortcuts.createShortcutController({
      enabled: settings.enableKeyboardShortcuts,
      onSaveCurrent: () => (route.type === "story" ? downloadStory(false) : downloadCurrent()),
      onToggleSelect: () => isGrid() && setSelectionMode(!selectionMode)
    });
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== MSG.UNDO_LAST_BATCH) return false;
      window.IgBulkDownloadHistory.undoLastBatch({ site: "instagram" }).then(sendResponse);
      return true;
    });
    downloader.getStoredDirectoryHandle().then(downloader.syncFolderName, () => {});
    mountUiForRoute();
    observePageChanges();
  }

  init();
})();
