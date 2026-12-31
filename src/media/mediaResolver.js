(function () {
  // Instagram media resolution, rebuilt around Instagram's own web REST API.
  //
  // Strategy (in order of preference):
  //   1. Decode the numeric media id straight from the shortcode (pure base64 math,
  //      no network and no page-runtime dependency), then GET
  //      /api/v1/media/{id}/info/ with the web app-id/claim headers.
  //   2. For elements without permalinks, use the media id the MAIN-world bridge
  //      tagged onto the DOM (data-ig-bulk-media-id) with the same info endpoint.
  //   3. As a last resort, collect media URLs already rendered in the DOM.
  //
  // Profile bulk downloads paginate /api/v1/feed/user/{username}/username/ so they
  // cover the entire profile instead of only the tiles that happen to be rendered.
  const SHORTCODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  // Instagram's public web app id; used only when the bridge stash is unavailable.
  const FALLBACK_WEB_APP_ID = "936619743392459";
  const APP_ID_KEY = "__piko_ig_app_id";
  const CLAIM_KEY = "__piko_ig_www_claim";
  const MEDIA_ID_ATTR = "data-ig-bulk-media-id";

  const REQUEST_TIMEOUT_MS = 15000;
  const POST_LINK_RE = /\/(?:p|reels?|tv)\/(?!audio\/)([^/?#]+)/;

  function mediaIdFromShortcode(shortcode) {
    let code = String(shortcode || "");
    if (!code) return "";
    // Share links append a 28-character suffix after the real shortcode.
    if (code.length > 28) code = code.slice(0, code.length - 28);
    let id = 0n;
    for (const char of code) {
      const value = SHORTCODE_ALPHABET.indexOf(char);
      if (value < 0) return "";
      id = id * 64n + BigInt(value);
    }
    return id.toString();
  }

  function shortcodeFromMediaId(mediaId) {
    let id;
    try {
      id = BigInt(String(mediaId || ""));
    } catch (error) {
      return "";
    }
    if (id <= 0n) return "";
    let code = "";
    while (id > 0n) {
      code = SHORTCODE_ALPHABET[Number(id % 64n)] + code;
      id /= 64n;
    }
    return code;
  }

  function storedHeader(key) {
    try {
      return sessionStorage.getItem(key) || "";
    } catch (error) {
      return "";
    }
  }

  function apiHeaders() {
    const headers = {
      accept: "*/*",
      "x-ig-app-id": storedHeader(APP_ID_KEY) || FALLBACK_WEB_APP_ID
    };
    // Instagram's web app persists its own claim under www-claim-v2.
    const claim = storedHeader(CLAIM_KEY) || storedHeader("www-claim-v2");
    if (claim) headers["x-ig-www-claim"] = claim;
    return headers;
  }

  function apiError(code, message) {
    return Object.assign(new Error(message), { code });
  }

  async function apiGet(path, params) {
    const url = new URL(path, "https://www.instagram.com");
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    });

    let response;
    let body;
    try {
      response = await fetch(url.toString(), {
        headers: apiHeaders(),
        credentials: "include",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      body = await response.text();
    } catch (error) {
      throw apiError("NETWORK", "Instagram didn’t respond.");
    }

    let data = null;
    try {
      data = JSON.parse(body);
    } catch (error) {
      // A page instead of data means Instagram wants a login or a security check.
    }

    const message = String((data && data.message) || "");
    // Instagram also reports rate limits as a 401 that asks you to wait.
    if (response.status === 429 || /wait a few minutes|rate limit/i.test(message)) {
      throw apiError("RATE_LIMITED", "Instagram is limiting requests.");
    }
    if (response.status === 404) throw apiError("NOT_FOUND", "Instagram couldn’t find this.");
    if (!data || [401, 403].includes(response.status) || data.require_login || /login_required|checkpoint_required/.test(message)) {
      if (response.status >= 500) throw apiError("NETWORK", `Instagram returned an error (${response.status}).`);
      throw apiError("LOGIN_REQUIRED", "Instagram asked for a login.");
    }
    if (!response.ok) throw apiError("FAILED", `Instagram returned an error (${response.status}).`);
    return data;
  }

  function bestVersionUrl(candidates) {
    if (!Array.isArray(candidates) || !candidates.length) return "";
    let best = null;
    for (const candidate of candidates) {
      if (!candidate || !candidate.url) continue;
      if (!best || (candidate.width || 0) * (candidate.height || 0) > (best.width || 0) * (best.height || 0)) {
        best = candidate;
      }
    }
    return (best && best.url) || "";
  }

  function isVideoApiItem(item) {
    return Boolean(item && ((item.video_versions && item.video_versions.length) || item.media_type === 2));
  }

  function ownerFromApiItem(item, parent) {
    return (
      (item && item.user && item.user.username) ||
      (item && item.owner && item.owner.username) ||
      (parent && parent.user && parent.user.username) ||
      (parent && parent.owner && parent.owner.username) ||
      ""
    );
  }

  function captionOf(item) {
    const text = item && item.caption && item.caption.text;
    return text ? String(text).trim().split("\n")[0] : "";
  }

  function normalizeApiChild(child, parent, index, fallbackUsername) {
    if (!child) return null;
    const mediaType = isVideoApiItem(child) ? "video" : "image";
    const url =
      mediaType === "video"
        ? bestVersionUrl(child.video_versions)
        : bestVersionUrl(child.image_versions2 && child.image_versions2.candidates);
    if (!url) return null;

    return buildMediaItem({
      id: child.pk || child.id || `${Date.now()}-${index + 1}`,
      ownerUsername: ownerFromApiItem(child, parent) || fallbackUsername || "instagram",
      takenAt: child.taken_at || (parent && parent.taken_at) || Math.floor(Date.now() / 1000),
      mediaType,
      url,
      order: index + 1,
      sourcePostId: (parent && (parent.pk || parent.id)) || "",
      title: captionOf(child) || captionOf(parent),
      previewUrls: ((child.image_versions2 && child.image_versions2.candidates) || []).map((candidate) => candidate.url)
    });
  }

  function normalizeApiMedia(item, options) {
    if (!item) return [];
    const fallbackUsername = options && options.fallbackUsername;
    if (Array.isArray(item.carousel_media) && item.carousel_media.length) {
      return item.carousel_media
        .map((child, index) => normalizeApiChild(child, item, index, fallbackUsername))
        .filter(Boolean);
    }
    return [normalizeApiChild(item, item, 0, fallbackUsername)].filter(Boolean);
  }

  async function fetchMediaInfoById(mediaId) {
    if (!mediaId) return null;
    const data = await apiGet(`/api/v1/media/${mediaId}/info/`);
    return (data && Array.isArray(data.items) && data.items[0]) || null;
  }

  async function fetchPostItems(shortcode) {
    const mediaId = mediaIdFromShortcode(shortcode);
    if (!mediaId) return [];
    const item = await fetchMediaInfoById(mediaId);
    return normalizeApiMedia(item);
  }

  async function fetchMediaItemsById(mediaId) {
    const item = await fetchMediaInfoById(mediaId);
    return normalizeApiMedia(item);
  }

  async function fetchUserInfo(username) {
    if (!username) return null;
    const data = await apiGet("/api/v1/users/web_profile_info/", { username });
    const user = data && data.data && data.data.user;
    if (!user) return null;
    return {
      id: String(user.id || user.pk || ""),
      username: user.username || username,
      totalPosts: (user.edge_owner_to_timeline_media && user.edge_owner_to_timeline_media.count) || 0
    };
  }

  async function fetchProfileFeedPage(username, maxId) {
    const data = await apiGet(`/api/v1/feed/user/${encodeURIComponent(username)}/username/`, {
      count: 12,
      max_id: maxId || undefined
    });
    const rawItems = data && Array.isArray(data.items) ? data.items : [];
    const items = [];
    rawItems.forEach((item) => items.push(...normalizeApiMedia(item)));
    return {
      items,
      posts: rawItems.length,
      nextMaxId: data && data.more_available && data.next_max_id ? String(data.next_max_id) : ""
    };
  }

  function fileNameOf(url) {
    try {
      return new URL(url).pathname.split("/").pop();
    } catch (error) {
      return "";
    }
  }

  // `all` returns the whole reel. Otherwise exactly one item: the one named in the URL,
  // or the one on screen (`visibleUrl`), or the first when neither is known.
  function pickStoryItems(items, options) {
    if (options.all) return items;
    if (options.mediaId) return items.filter((item) => String(item.pk || item.id).split("_")[0] === options.mediaId);
    const visible = fileNameOf(options.visibleUrl);
    const match =
      visible &&
      items.find((item) => {
        const candidates = (item.image_versions2 && item.image_versions2.candidates) || [];
        return [...candidates, ...(item.video_versions || [])].some((candidate) => fileNameOf(candidate.url) === visible);
      });
    if (match) return [match];
    // A picture on screen that is not in the reel is left to the on-page fallback.
    return visible && !options.visibleIsVideo ? [] : items.slice(0, 1);
  }

  async function fetchStoryItems(options) {
    const { username, highlightId } = options;
    let reelId = highlightId ? `highlight:${highlightId}` : "";
    if (!reelId) {
      // A user's story reel id is their numeric user id.
      const user = await fetchUserInfo(username);
      reelId = user && user.id;
    }
    if (!reelId) return [];

    const mediaId = options.mediaId ? String(options.mediaId) : "";
    const data = await apiGet("/api/v1/feed/reels_media/", { reel_ids: reelId, media_id: mediaId || undefined });
    const reel =
      (Array.isArray(data && data.reels_media) && data.reels_media[0]) || (data && data.reels && data.reels[reelId]) || null;
    const items = reel && Array.isArray(reel.items) ? reel.items : [];
    const fallbackUsername = (reel && reel.user && reel.user.username) || username;
    return pickStoryItems(items, { ...options, mediaId }).flatMap((item) => normalizeApiMedia(item, { fallbackUsername }));
  }

  function buildMediaItem(input) {
    return {
      id: String(input.id || Date.now()),
      stableId: input.stableId !== false,
      ownerUsername: input.ownerUsername || "instagram",
      takenAt: input.takenAt || Math.floor(Date.now() / 1000),
      mediaType: input.mediaType || "image",
      url: input.url,
      order: input.order || 1,
      sourcePostId: input.sourcePostId || "",
      title: input.title || "",
      previewUrls: input.previewUrls || []
    };
  }

  function shortcodeFromUrl(url) {
    try {
      const path = new URL(url, location.origin).pathname;
      const match = path.match(POST_LINK_RE);
      return match ? match[1] : null;
    } catch (error) {
      return null;
    }
  }

  function mediaIdFromElement(root) {
    if (!root || !root.querySelectorAll) return "";
    if (root.getAttribute && root.getAttribute(MEDIA_ID_ATTR)) return root.getAttribute(MEDIA_ID_ATTR);
    const marked = root.querySelector(`[${MEDIA_ID_ATTR}]`);
    return (marked && marked.getAttribute(MEDIA_ID_ATTR)) || "";
  }

  function collectProfileShortcodes(options) {
    const visibleOnly = Boolean(options && options.visibleOnly);
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const anchors = Array.from(document.querySelectorAll("a[href*='/p/'], a[href*='/reel/'], a[href*='/tv/']"));
    const unique = new Map();
    anchors.forEach((anchor) => {
      const shortcode = shortcodeFromUrl(anchor.href);
      if (!shortcode || unique.has(shortcode)) return;
      if (visibleOnly) {
        const rect = anchor.getBoundingClientRect();
        const visible = rect.bottom > 0 && rect.right > 0 && rect.top < viewportHeight && rect.left < viewportWidth;
        if (!visible || rect.width < 40 || rect.height < 40) return;
      }
      unique.set(shortcode, anchor.href);
    });
    return Array.from(unique.keys());
  }

  function isOnScreen(rect) {
    return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
  }

  // Last resort: whatever the page has already drawn. A video that streams from memory
  // has no address to download, so only its cover picture can be saved.
  function itemFromNode(node, index, username) {
    const isVideo = node.tagName === "VIDEO";
    const source = node.currentSrc || node.src || "";
    const streamed = isVideo && !/^https?:/.test(source);
    const url = streamed ? node.getAttribute("poster") || "" : source;
    if (!/^https?:/.test(url)) return null;
    const mediaId = node.getAttribute(MEDIA_ID_ATTR);
    return buildMediaItem({
      id: mediaId || `${Date.now()}-${index + 1}`,
      stableId: Boolean(mediaId) && !streamed,
      ownerUsername: username || usernameFromPath() || "instagram",
      mediaType: isVideo && !streamed ? "video" : "image",
      url,
      order: index + 1
    });
  }

  function isAvatar(node) {
    return node.tagName === "IMG" && /profile picture/i.test(node.alt || "");
  }

  function collectNodes(nodes, accept) {
    const found = Array.from(nodes).filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width >= 80 && rect.height >= 80 && !isAvatar(node) && (!accept || accept(rect));
    });
    return dedupeByUrl(found.map((node, index) => itemFromNode(node, index)).filter(Boolean));
  }

  function collectVisibleDomMedia() {
    return collectNodes(document.querySelectorAll("article video, article img, main video, main img"), isOnScreen);
  }

  function collectDomMediaWithin(root) {
    return root && root.querySelectorAll ? collectNodes(root.querySelectorAll("video, img")) : [];
  }

  function usernameFromPath() {
    const match = location.pathname.match(/^\/([^/?#]+)\/?/);
    if (!match) return null;
    const reserved = new Set(["", "p", "reel", "reels", "tv", "stories", "explore", "direct", "accounts"]);
    return reserved.has(match[1]) ? null : match[1];
  }

  function dedupeByUrl(items) {
    const seen = new Set();
    return items.filter((item) => {
      if (!item.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });
  }

  function parseStoryRoute(pathname) {
    const path = String(pathname || "");
    const highlight = path.match(/^\/stories\/highlights\/([^/]+)(?:\/(\d+))?\/?/);
    if (highlight) {
      return {
        type: "story",
        kind: "highlight",
        highlightId: highlight[1],
        username: "",
        mediaId: highlight[2] || ""
      };
    }
    const userStory = path.match(/^\/stories\/([^/]+)(?:\/(\d+))?\/?/);
    if (userStory && userStory[1] !== "highlights") {
      return {
        type: "story",
        kind: "user",
        username: userStory[1],
        highlightId: "",
        mediaId: userStory[2] || ""
      };
    }
    return null;
  }

  // The largest picture or video on screen in the story viewer.
  function visibleStoryNode() {
    let best = null;
    let bestArea = 0;
    document.querySelectorAll("video, img").forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (!isOnScreen(rect) || rect.width < 180 || rect.height < 180 || isAvatar(node)) return;
      const width = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
      const height = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
      // A video sits on top of its own cover picture, so it wins a tie.
      const area = width * height * (node.tagName === "VIDEO" ? 1.05 : 1);
      if (area > bestArea) {
        bestArea = area;
        best = node;
      }
    });
    return best;
  }

  function visibleStory() {
    const node = visibleStoryNode();
    if (!node) return { visibleUrl: "", visibleIsVideo: false };
    const visibleIsVideo = node.tagName === "VIDEO";
    const url = (visibleIsVideo && node.getAttribute("poster")) || node.currentSrc || node.src || "";
    return { visibleUrl: /^https?:/.test(url) ? url : "", visibleIsVideo };
  }

  function collectVisibleStoryDomMedia(username) {
    const node = visibleStoryNode();
    const item = node && itemFromNode(node, 0, username);
    return item ? [item] : [];
  }

  window.IgBulkMediaResolver = {
    buildMediaItem,
    collectDomMediaWithin,
    collectProfileShortcodes,
    collectVisibleDomMedia,
    collectVisibleStoryDomMedia,
    dedupeByUrl,
    fetchMediaItemsById,
    fetchPostItems,
    fetchProfileFeedPage,
    fetchStoryItems,
    fetchUserInfo,
    mediaIdFromElement,
    mediaIdFromShortcode,
    normalizeApiMedia,
    parseStoryRoute,
    pickStoryItems,
    shortcodeFromMediaId,
    shortcodeFromUrl,
    usernameFromPath,
    visibleStory
  };
})();
