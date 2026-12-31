import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

function load(files, extra = {}) {
  const sandbox = { AbortController, URL, clearTimeout, console, setTimeout, location: { hostname: "", href: "https://x.test/", origin: "https://x.test", pathname: "/" }, ...extra };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  files.forEach((file) => vm.runInContext(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), sandbox, { filename: file }));
  return sandbox;
}

const shared = load(["src/shared/messages.js", "src/shared/filename.js"]);
const { applyPattern, extensionFromUrl, sanitizeFilenamePart } = shared.IgBulkFilename;
const item = (values) => ({ id: "9", ownerUsername: "ana", takenAt: 1700000000, mediaType: "image", ext: "jpg", ...values });
const nameOf = (pattern, values) => applyPattern([item(values)], { filenamePattern: pattern })[0].filename;

test("text inside a title is never read as a pattern", () => {
  assert.equal(nameOf("{title}_{id}", { title: "{id} $& {username}" }), "{id}-$&-{username}_9.jpg");
});

test("names are safe on every system", () => {
  assert.equal(sanitizeFilenamePart('a/b\\c:d*e?"f"<g>|h'), "a-b-c-d-e-f-g-h");
  assert.equal(nameOf("{title}", { title: "../../etc/passwd" }).includes("/"), false);
  assert.ok(!nameOf("{title}", { title: "...hidden" }).startsWith("."));
  assert.ok(nameOf("{title}{title}{title}{title}", { title: "🎬".repeat(80) }).isWellFormed());
});

test("an empty title leaves no stray separator", () => {
  assert.equal(nameOf("{title}_{id}", { title: "" }), "9.jpg");
});

test("same-named items in one batch get numbers, ignoring case", () => {
  const items = [item({ ownerUsername: "Ana" }), item({ ownerUsername: "ana" })];
  assert.deepEqual(Array.from(applyPattern(items, { filenamePattern: "{username}" }), ({ filename }) => filename), ["Ana.jpg", "ana_02.jpg"]);
});

test("only a name with a lasting id proves a file is already saved", () => {
  const stable = (pattern, values) => applyPattern([item(values)], { filenamePattern: pattern })[0].stableName;
  assert.equal(stable("{username}_{id}"), true);
  assert.equal(stable("{username}_{index}"), false);
  assert.equal(stable("{id}", { stableId: false }), false);
});

test("the file type comes from the address, not its query", () => {
  assert.equal(extensionFromUrl("https://cdn/x.webp?name=a.jpg", "image"), "webp");
  assert.equal(extensionFromUrl("https://cdn/x?format=.jpg", "video"), "mp4");
});

test("quick settings changes do not overwrite each other", async () => {
  let stored = {};
  const chrome = {
    runtime: {},
    storage: {
      local: {
        get: (keys, done) => setTimeout(() => done(structuredClone(stored)), 5),
        set: (value, done) => setTimeout(() => done((stored = { ...stored, ...structuredClone(value) })), 5)
      }
    }
  };
  const { IgBulkSettingsStore: store } = load(["src/shared/messages.js", "src/shared/settingsStore.js"], { chrome });
  await Promise.all([
    store.patch({ folders: { instagram: "A" } }),
    store.patch({ folders: { youtube: "B" } }),
    store.patch({ showFeedButton: false })
  ]);
  assert.deepEqual({ ...stored.settings.folders }, { instagram: "A", youtube: "B" });
  assert.equal(stored.settings.showFeedButton, false);
});

test("results are described in plain, correct words", () => {
  const { IgBulkSaveTask } = load(["src/shared/messages.js", "src/downloads/downloader.js", "src/downloads/saveTask.js"]);
  const describe = (result, note) =>
    IgBulkSaveTask.describeResult({ downloaded: 0, skipped: 0, failed: 0, directoryName: "Piko", ...result }, { one: "post", many: "posts" }, note);
  assert.equal(describe({ total: 1, downloaded: 1 }).title, "Post saved");
  assert.equal(describe({ total: 3, downloaded: 1, failed: 2 }).title, "Saved 1 of 3 posts");
  assert.equal(describe({ total: 3, downloaded: 2, skipped: 1 }).detail, "In “Piko”, 1 already there");
  assert.equal(describe({ total: 2, skipped: 2 }).title, "All 2 posts already saved");
  assert.equal(describe({ total: 2, failed: 2 }).tone, "error");
});
