(function () {
  const KNOWN_EXTENSIONS = /^(?:jpe?g|png|webp|gif|heic|avif|mp4|mov|webm|m4v|txt)$/;
  const MAX_TITLE = 60;
  const MAX_NAME = 150;

  function clip(value, length) {
    return Array.from(value).slice(0, length).join("");
  }

  function sanitizeFilenamePart(value) {
    return clip(
      String(value == null || value === "" ? "unknown" : value)
        .trim()
        // Path separators, reserved characters, control characters and invisible direction marks.
        .replace(/[<>:"/\\|?*\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "-")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-"),
      120
    );
  }

  function extensionFromUrl(url, mediaType) {
    let path = String(url || "");
    try {
      path = new URL(path).pathname;
    } catch (error) {
      path = path.split(/[?#]/)[0];
    }
    const extension = path.includes(".") ? path.split(".").pop().toLowerCase() : "";
    if (KNOWN_EXTENSIONS.test(extension)) return extension;
    return mediaType === "video" ? "mp4" : "jpg";
  }

  function extensionFor(item) {
    if (item.ext) return item.ext;
    const own = String(item.filename || "").split(".").pop().toLowerCase();
    return KNOWN_EXTENSIONS.test(own) ? own : extensionFromUrl(item.url, item.mediaType);
  }

  function dayFrom(takenAt) {
    const date = new Date(Number(takenAt) * 1000);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function tokensFor(item, index) {
    const takenAt = item.takenAt || Math.floor(Date.now() / 1000);
    return {
      username: item.ownerUsername || "instagram",
      takenAt: String(takenAt),
      date: dayFrom(takenAt),
      title: clip(String(item.title || "").trim(), MAX_TITLE),
      id: String(item.id || Date.now()),
      type: item.mediaType || "media",
      index: String(Number(item.order || index + 1)).padStart(2, "0")
    };
  }

  // Fills every token in one pass, so a title that contains "{id}" or "$&" stays literal.
  // An empty token also drops the separator that follows it.
  function fillPattern(pattern, tokens) {
    let dropSeparator = false;
    return pattern
      .split(/(\{[a-zA-Z]+\})/)
      .map((part) => {
        const name = /^\{([a-zA-Z]+)\}$/.exec(part);
        if (name && Object.hasOwn(tokens, name[1])) {
          dropSeparator = !tokens[name[1]];
          return tokens[name[1]];
        }
        if (dropSeparator) {
          dropSeparator = false;
          return part.replace(/^[\s_.-]+/, "");
        }
        return part;
      })
      .join("");
  }

  function baseName(pattern, tokens) {
    const name = clip(sanitizeFilenamePart(fillPattern(pattern, tokens)), MAX_NAME)
      .replace(/^\.+/, "")
      .replace(/[\s.]+$/, "");
    return name || tokens.id;
  }

  function withSuffix(filename, number) {
    const dot = filename.lastIndexOf(".");
    return `${filename.slice(0, dot)}_${String(number).padStart(2, "0")}${filename.slice(dot)}`;
  }

  function applyPattern(items, settings) {
    const pattern = (settings && settings.filenamePattern) || globalThis.IG_BULK_DEFAULT_SETTINGS.filenamePattern;
    const groupCounts = new Map();
    items.forEach((item) => {
      if (item.sourcePostId) groupCounts.set(item.sourcePostId, (groupCounts.get(item.sourcePostId) || 0) + 1);
    });
    const used = new Set();

    return items.map((item, index) => {
      const tokens = tokensFor(item, index);
      const grouped = item.sourcePostId && groupCounts.get(item.sourcePostId) > 1 && !pattern.includes("{index}");
      const base = baseName(pattern, tokens) + (grouped ? `_${tokens.index}` : "");
      const first = `${base}.${extensionFor(item)}`;
      let filename = first;
      for (let number = 2; used.has(filename.toLowerCase()); number += 1) filename = withSuffix(first, number);
      used.add(filename.toLowerCase());

      return {
        ...item,
        filename,
        // Only a name built from the media id proves that an existing file is the same media.
        stableName: pattern.includes("{id}") && item.id != null && item.stableId !== false && filename === first
      };
    });
  }

  function example(pattern) {
    const item = {
      id: "3214567890123456789",
      ownerUsername: "username",
      takenAt: 1767225600,
      title: "First line of the caption",
      mediaType: "image",
      ext: "jpg",
      order: 1
    };
    return applyPattern([item], { filenamePattern: pattern })[0].filename;
  }

  globalThis.IgBulkFilename = { applyPattern, example, extensionFromUrl, sanitizeFilenamePart, withSuffix };
})();
