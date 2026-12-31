(function () {
  // Reads the transcript YouTube itself shows: open the panel, read every line, then put
  // the page back as it was. YouTube's caption files are a second choice, because it now
  // usually answers requests for them with an empty file.
  const ROWS = "transcript-segment-view-model, ytd-transcript-segment-renderer";
  const PANEL = "ytd-engagement-panel-section-list-renderer";
  const SECTION_BUTTON = "ytd-video-description-transcript-section-renderer button";
  const OPEN_TIMEOUT_MS = 6000;
  const ROWS_TIMEOUT_MS = 20000;
  const SCROLL_TIMEOUT_MS = 90000;
  const FETCH_TIMEOUT_MS = 12000;
  const TIMESTAMP_RE = /^\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?$/;
  const INLINE_TIMESTAMP_RE = /^(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s+([\s\S]+)$/;

  function problem(title, message) {
    return Object.assign(new Error(message), { code: "TRANSCRIPT", title });
  }

  function normalizeLine(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function parseTimestampToSeconds(timestamp) {
    if (!TIMESTAMP_RE.test(String(timestamp || "").trim())) return null;
    return String(timestamp).trim().split(":").reduce((total, part) => total * 60 + Number(part), 0);
  }

  function formatTimestamp(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const pad = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
  }

  // --- Reading rows ------------------------------------------------------------------

  function timestampFromRow(row) {
    const element = row.querySelector(
      "[class*='TranscriptSegment'][class*='Timestamp']:not([class*='A11y']), .segment-timestamp, [class*='timestamp']"
    );
    const text = normalizeLine(element && element.textContent);
    if (TIMESTAMP_RE.test(text)) return text;
    const inline = normalizeLine(row.textContent).match(INLINE_TIMESTAMP_RE);
    return inline ? inline[1] : "";
  }

  function segmentTextFromRow(row, timestamp) {
    const element = row.querySelector(".ytAttributedStringHost[role='text'], .yt-core-attributed-string, .segment-text");
    let text = normalizeLine((element || row).textContent);
    if (timestamp && text.startsWith(timestamp)) text = normalizeLine(text.slice(timestamp.length));
    return text;
  }

  function dedupeSegments(segments) {
    const seen = new Set();
    return segments
      .filter((segment) => {
        const key = `${segment.timestamp}|${segment.text}`;
        if (!segment.text || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((segment, order) => ({ ...segment, order }))
      .sort((a, b) => (a.start != null && b.start != null && a.start - b.start) || a.order - b.order);
  }

  function segment(timestamp, text) {
    return { start: parseTimestampToSeconds(timestamp), timestamp, text };
  }

  function readRows(panel) {
    return Array.from(panel.querySelectorAll(ROWS), (row) => {
      const timestamp = timestampFromRow(row);
      return segment(timestamp, segmentTextFromRow(row, timestamp));
    });
  }

  function parsePlainTranscriptText(text) {
    const lines = String(text || "").split("\n").map(normalizeLine).filter(Boolean);
    const segments = [];
    lines.forEach((line, index) => {
      const inline = line.match(INLINE_TIMESTAMP_RE);
      if (inline) segments.push(segment(inline[1], inline[2]));
      else if (TIMESTAMP_RE.test(line) && lines[index + 1] && !TIMESTAMP_RE.test(lines[index + 1])) {
        segments.push(segment(line, lines[index + 1]));
      }
    });
    return dedupeSegments(segments);
  }

  function segmentsToText(segments) {
    return segments.map(({ timestamp, text }) => (timestamp ? `[${timestamp}] ${text}` : text)).join("\n");
  }

  // --- The panel ---------------------------------------------------------------------

  // Some videos show the transcript in a panel with no name, so go by its rows. Chapter
  // panels list times too, but never contain transcript rows.
  function isTranscriptPanelElement(element) {
    const target = String(element.getAttribute("target-id") || "").toLowerCase();
    return target.includes("transcript") || Boolean(element.querySelector(ROWS));
  }

  function isShown(element) {
    return Boolean(element && element.isConnected && element.getClientRects().length);
  }

  function openPanel() {
    return Array.from(document.querySelectorAll(PANEL)).find((panel) => isShown(panel) && isTranscriptPanelElement(panel)) || null;
  }

  async function until(check, timeoutMs, signal) {
    const wait = window.IgBulkDownloader.wait;
    const end = Date.now() + timeoutMs;
    for (;;) {
      const value = check();
      if (value || Date.now() > end) return value || null;
      await wait(120, signal);
    }
  }

  function shownButton(selector) {
    return Array.from(document.querySelectorAll(selector)).find((button) => isShown(button) && !button.disabled);
  }

  // Opens the panel from the description. It finds the button by its place on the page
  // rather than its words, so it works in every language.
  async function openTranscriptPanel(signal) {
    let expanded = false;
    let button = shownButton(SECTION_BUTTON);
    if (!button) {
      const expand = await until(() => shownButton("ytd-watch-metadata tp-yt-paper-button#expand, ytd-watch-metadata #description #expand"), OPEN_TIMEOUT_MS, signal);
      if (expand) {
        expand.click();
        expanded = true;
      }
      button = await until(() => shownButton(SECTION_BUTTON), expanded ? OPEN_TIMEOUT_MS / 2 : 0, signal);
    }

    const restore = () => {
      const collapse = expanded && shownButton("ytd-watch-metadata tp-yt-paper-button#collapse");
      if (collapse) collapse.click();
    };
    if (!button) {
      restore();
      return null;
    }
    button.click();
    return restore;
  }

  function scrollerFor(panel) {
    let element = panel.querySelector(ROWS);
    while (element && element !== panel) {
      if (element.scrollHeight > element.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
      element = element.parentElement;
    }
    return null;
  }

  // YouTube normally adds every line at once. If it adds them as you scroll, keep going for
  // as long as new ones appear, and fail rather than save part of a transcript.
  async function readWholePanel(panel, { signal, onProgress }) {
    const wait = window.IgBulkDownloader.wait;
    const count = () => panel.querySelectorAll(ROWS).length;
    await until(count, ROWS_TIMEOUT_MS, signal);
    if (!count()) throw problem("The transcript didn’t load", "YouTube opened it but showed no lines. Try again.");

    let segments = readRows(panel);
    const scroller = scrollerFor(panel);
    const end = Date.now() + SCROLL_TIMEOUT_MS;
    let quiet = 0;
    while (quiet < 3) {
      if (Date.now() > end) throw problem("The transcript is still loading", "It’s very long. Try again in a moment.");
      const before = `${count()}|${scroller ? scroller.scrollHeight : 0}`;
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
      await wait(180, signal);
      if (`${count()}|${scroller ? scroller.scrollHeight : 0}` === before) quiet += 1;
      else {
        quiet = 0;
        segments = segments.concat(readRows(panel));
      }
      if (onProgress) onProgress(count());
    }
    return dedupeSegments(segments.concat(readRows(panel)));
  }

  async function fromPanel(options) {
    let panel = openPanel();
    let restore = null;
    const alreadyOpen = Boolean(panel);
    if (!panel) {
      restore = await openTranscriptPanel(options.signal);
      if (!restore) return null;
      panel = await until(openPanel, ROWS_TIMEOUT_MS, options.signal);
    }
    try {
      if (!panel) throw problem("The transcript didn’t open", "YouTube didn’t respond. Try again.");
      return await readWholePanel(panel, options);
    } finally {
      // Close only what Piko opened.
      if (!alreadyOpen && panel) {
        const close = panel.querySelector("#visibility-button button");
        if (close) close.click();
      }
      if (restore) restore();
    }
  }

  // --- Caption files -----------------------------------------------------------------

  function captionTracksFromPage(videoId) {
    for (const script of document.scripts) {
      const content = script.textContent || "";
      if (!content.includes("ytInitialPlayerResponse") || !content.includes(`"videoId":"${videoId}"`)) continue;
      const list = /"captionTracks":(\[.*?\])(?=,"(?:audioTracks|translationLanguages|defaultAudioTrackIndex)")/.exec(content);
      try {
        if (list) return JSON.parse(list[1]);
      } catch (error) {
        return [];
      }
    }
    return [];
  }

  function parseTranscriptJson(text) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (error) {
      return [];
    }
    return ((data && data.events) || [])
      .filter((event) => Array.isArray(event.segs))
      .map((event) => {
        const line = normalizeLine(event.segs.map((part) => (part && part.utf8) || "").join(""));
        return segment(formatTimestamp(Number(event.tStartMs || 0) / 1000), line);
      })
      .filter((entry) => entry.text);
  }

  // Prefers captions written by a person, in the language of the audio.
  function selectBestTrack(tracks) {
    const spoken = tracks.find((track) => track.kind === "asr");
    const language = spoken && String(spoken.languageCode || "").split("-")[0];
    const written = tracks.filter((track) => track.kind !== "asr");
    return written.find((track) => language && String(track.languageCode).startsWith(language)) || written[0] || spoken || null;
  }

  async function fromCaptionFile(videoId, signal) {
    const track = selectBestTrack(captionTracksFromPage(videoId));
    if (!track || !track.baseUrl) return null;
    const url = new URL(track.baseUrl, location.href);
    url.searchParams.set("fmt", "json3");
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { credentials: "include", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      return response.ok ? parseTranscriptJson(await response.text()) : null;
    } catch (error) {
      return null;
    }
  }

  async function extractTranscript(videoId, options) {
    const { signal, onProgress } = options || {};
    let failure = null;
    let segments = null;
    try {
      segments = await fromPanel({ signal, onProgress });
    } catch (error) {
      if (signal && signal.aborted) throw error;
      failure = error;
    }
    if (!segments || !segments.length) segments = await fromCaptionFile(videoId, signal);
    if (segments && segments.length) return { text: segmentsToText(segments), lines: segments.length };
    if (failure) throw failure;
    throw problem("No transcript for this video", "YouTube hasn’t made one available.");
  }

  window.IgBulkYouTubeTranscript = { extractTranscript };

  if (window.__PIKO_TEST__) {
    window.IgBulkYouTubeTranscript.__test = {
      dedupeSegments,
      formatTimestamp,
      isTranscriptPanelElement,
      parsePlainTranscriptText,
      parseTranscriptJson,
      segmentTextFromRow,
      segmentsToText,
      selectBestTrack,
      timestampFromRow
    };
  }
})();
