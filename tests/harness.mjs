// Loads the real extension in Chromium against stand-in Instagram and YouTube pages.
// Files are saved to a private in-browser folder, so nothing reaches your disk.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
  "base64"
);
const CORS = { "access-control-allow-origin": "*" };

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(check, message, timeout = 5000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await check();
    if (last) return last;
    await sleep(40);
  }
  throw new Error(`Timed out: ${message}`);
}

export async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "piko-test-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));

  // `media` lets a test decide how the file servers answer: return a status to fail with.
  const app = { context, worker, id: new URL(worker.url()).host, media: () => 200, mediaHits: [] };
  await context.route(/cdninstagram\.com|i\.ytimg\.com/, (route) => {
    const url = route.request().url();
    if (/_(?:tile|feed)\.jpg/.test(url)) return route.fulfill({ contentType: "image/png", headers: CORS, body: PICTURE });
    app.mediaHits.push(url);
    const status = app.media(url);
    return route.fulfill(status === 200 ? { contentType: "image/png", headers: CORS, body: PICTURE } : { status, headers: CORS, body: "" });
  });

  Object.assign(app, {
    settings: (settings) => worker.evaluate((value) => chrome.storage.local.set({ settings: value }), settings),
    async reset() {
      app.media = () => 200;
      app.mediaHits.length = 0;
      await Promise.all(context.pages().slice(1).map((page) => page.close()));
      await worker.evaluate(() => chrome.storage.local.clear());
    },
    // Opens a page with an empty folder already chosen, unless told otherwise.
    async open(url, { folder = true } = {}) {
      const page = await context.newPage();
      page.problems = [];
      page.on("pageerror", (error) => page.problems.push(error.message));
      await page.goto(url);
      await page.waitForFunction(() => document.documentElement.dataset.pikoTheme);
      await page.evaluate(async (useFolder) => {
        const storage = await navigator.storage.getDirectory();
        for await (const name of storage.keys()) await storage.removeEntry(name, { recursive: true });
        const directory = await storage.getDirectoryHandle("Piko", { create: true });
        await new Promise((resolve, reject) => {
          const request = indexedDB.open("ig-bulk-downloader", 1);
          request.onupgradeneeded = () => request.result.createObjectStore("handles");
          request.onerror = reject;
          request.onsuccess = () => {
            const tx = request.result.transaction("handles", "readwrite");
            if (useFolder) tx.objectStore("handles").put(directory, "bulkDirectory");
            else tx.objectStore("handles").clear();
            tx.oncomplete = () => resolve(request.result.close());
          };
        });
      }, folder);
      return page;
    },
    openExtension: async (file) => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${app.id}/${file}`);
      return page;
    },
    async close() {
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true });
    }
  });
  return app;
}

export function files(page) {
  return page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Piko");
    const found = {};
    for await (const [name, handle] of directory.entries()) {
      const file = await handle.getFile();
      found[name] = name.endsWith(".txt") ? await file.text() : file.size;
    }
    return found;
  });
}

export const names = async (page) => Object.keys(await files(page)).sort();

// Waits for a finished message, not a progress one.
export async function message(page, pattern) {
  const toast = page.locator('.ig-bulk-toast.is-visible:not([data-tone="progress"])').filter({ hasText: pattern });
  await toast.first().waitFor();
  return toast.first().innerText();
}
