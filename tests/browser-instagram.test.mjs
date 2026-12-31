import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { files, launch, message, names, sleep, until } from "./harness.mjs";

const HOST = "https://www.instagram.com";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const CODES = ["CaaaaaaaaaA", "CbbbbbbbbbB", "CcccccccccC"];
const idOf = (code) => [...code].reduce((id, letter) => id * 64n + BigInt(ALPHABET.indexOf(letter)), 0n).toString();
const fileOf = (code) => `ana_1700000000_${idOf(code)}.jpg`;
const mediaFor = (code) => ({
  pk: idOf(code),
  code,
  taken_at: 1700000000,
  user: { username: "ana" },
  media_type: 1,
  image_versions2: { candidates: [{ url: `https://scontent.cdninstagram.com/v/${code}.jpg`, width: 1080, height: 1080 }] }
});
const tile = (code) =>
  `<a href="/ana/p/${code}/" style="display:block"><img src="https://scontent.cdninstagram.com/v/${code}_tile.jpg" style="display:block;width:300px;height:300px"></a>`;
const post = (code) =>
  `<article style="width:500px"><a href="/ana/">ana</a><div style="width:500px;height:500px"><img src="https://scontent.cdninstagram.com/v/${code}_feed.jpg" style="width:500px;height:500px"></div><a href="/ana/p/${code}/"><time>1h</time></a></article>`;
const PAGES = {
  "/": post(CODES[0]) + post(CODES[1]),
  "/ana/": `<div style="display:grid;grid-template-columns:repeat(3,300px)">${CODES.map(tile).join("")}</div>`,
  "/stories/ana/": `<section><img src="https://scontent.cdninstagram.com/v/${CODES[1]}.jpg?w=640" style="width:400px;height:700px"></section>`
};

let app;
let api = () => null;
const calls = [];

before(async () => {
  app = await launch();
  await app.context.route(`${HOST}/**`, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (!pathname.startsWith("/api/")) {
      const body = PAGES[pathname] || (pathname.includes("/p/") ? PAGES["/ana/"] + post(CODES[0]) : "");
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><body style="margin:0;background:${app.background || "#fff"};font:14px system-ui"><main style="padding:20px 140px">${body}</main>`
      });
    }
    calls.push(pathname);
    const answer = await api(pathname, searchParams);
    if (answer) return json(answer.body || {}, answer.status);
    const single = pathname.match(/media\/(\d+)\/info/);
    if (single) return json({ items: CODES.filter((code) => idOf(code) === single[1]).map(mediaFor) });
    if (pathname.includes("web_profile_info")) {
      return json({ data: { user: { id: "42", username: "ana", edge_owner_to_timeline_media: { count: 3 } } } });
    }
    if (pathname.includes("/feed/user/")) return json({ items: CODES.map(mediaFor), more_available: false });
    if (pathname.includes("reels_media")) return json({ reels_media: [{ user: { username: "ana" }, items: CODES.map(mediaFor) }] });
    return json({}, 404);
  });
});
afterEach(async () => {
  api = () => null;
  calls.length = 0;
  app.background = "";
  await app.reset();
});
after(() => app.close());

const profile = '#ig-bulk-profile-menu [data-action="profile"]';
const select = '#ig-bulk-profile-menu [data-action="select"]';

test("a post in the feed saves that post, and Undo removes it", async () => {
  const page = await app.open(`${HOST}/`);
  await page.locator(".ig-bulk-tile-download").nth(1).click();
  assert.match(await message(page, "saved"), /Post saved|File saved/);
  assert.deepEqual(await names(page), [fileOf(CODES[1])]);
  await page.locator(".ig-bulk-toast__action", { hasText: "Undo" }).click();
  await message(page, "Removed 1 file");
  assert.deepEqual(await names(page), []);
  assert.deepEqual(page.problems, []);
});

test("saving the same post twice does not make a second copy", async () => {
  const page = await app.open(`${HOST}/`);
  await page.locator(".ig-bulk-tile-download").first().click();
  await message(page, "saved");
  await page.locator(".ig-bulk-tile-download").first().click();
  await message(page, "Already saved");
  assert.equal((await names(page)).length, 1);
});

test("the Settings button opens settings", async () => {
  const page = await app.open(`${HOST}/`);
  const opened = app.context.waitForEvent("page");
  await page.click('#ig-bulk-feed-button [data-action="options"]');
  assert.match((await opened).url(), /options\.html$/);
});

test("a post at /username/p/… has a Save button and Current saves it, not the grid behind it", async () => {
  const page = await app.open(`${HOST}/ana/p/${CODES[0]}/`);
  await page.locator(".ig-bulk-tile-download").first().waitFor();
  await page.locator("article .ig-bulk-tile-download").click();
  await message(page, "saved");
  assert.deepEqual(await names(page), [fileOf(CODES[0])]);
});

test("a story saves only the picture on screen, and All saves every one", async () => {
  const page = await app.open(`${HOST}/stories/ana/`);
  await page.click('#ig-bulk-story-actions [data-action="current"]');
  await message(page, "Story saved");
  assert.deepEqual(await names(page), [fileOf(CODES[1])]);
  await page.click('#ig-bulk-story-actions [data-action="all"]');
  await message(page, "2 stories saved");
  assert.deepEqual(await names(page), CODES.map(fileOf).sort());
});

test("a failed download leaves no empty files, says why, and can be tried again", async () => {
  app.media = () => 404;
  const page = await app.open(`${HOST}/ana/`);
  await page.click(profile);
  assert.match(await message(page, "Couldn’t save"), /no longer available/);
  assert.deepEqual(await files(page), {});
  app.media = () => 200;
  await page.locator(".ig-bulk-toast__action", { hasText: "Try again" }).click();
  await message(page, "3 files saved");
  assert.equal((await names(page)).length, 3);
});

test("a dropped connection is retried without bothering anyone", async () => {
  let failures = 2;
  app.media = () => (failures-- > 0 ? 503 : 200);
  const page = await app.open(`${HOST}/`);
  await page.locator(".ig-bulk-tile-download").first().click();
  await message(page, "saved");
  assert.equal(app.mediaHits.length, 3);
});

test("Select mode: clicking a tile selects it, Download saves the selection, Escape leaves", async () => {
  const page = await app.open(`${HOST}/ana/`);
  await page.click(select);
  await page.locator('a[href*="/p/"]').nth(0).click({ position: { x: 150, y: 200 } });
  await page.locator('a[href*="/p/"]').nth(2).click({ position: { x: 150, y: 200 } });
  assert.equal(page.url(), `${HOST}/ana/`);
  assert.equal(await page.locator(".ig-bulk-selection-bar__count").innerText(), "2 selected");
  await page.click(".ig-bulk-selection-bar__download");
  await message(page, "2 files saved");
  assert.deepEqual(await names(page), [fileOf(CODES[0]), fileOf(CODES[2])].sort());
  await until(async () => !(await page.locator('.ig-bulk-toast[data-tone="progress"]').count()), "progress message left behind");
  assert.equal(await page.locator(".ig-bulk-tile--selected").count(), 0);
  await page.keyboard.press("Escape");
  await until(async () => !(await page.locator(".ig-bulk-tile-select").count()), "Select mode to end");
});

test("Cancel stops a profile download", async () => {
  api = async (path) => (path.includes("/feed/user/") ? sleep(1500) : null);
  const page = await app.open(`${HOST}/ana/`);
  await page.click(profile);
  await page.locator(".ig-bulk-toast__action", { hasText: "Cancel" }).click();
  await message(page, "Download cancelled");
  assert.deepEqual(await names(page), []);
});

test("when Instagram limits requests partway, Piko saves what it has and says what is missing", async () => {
  api = (path, query) => {
    if (!path.includes("/feed/user/")) return null;
    if (query.get("max_id")) return { status: 429 };
    return { body: { items: CODES.slice(0, 2).map(mediaFor), more_available: true, next_max_id: "next" } };
  };
  const page = await app.open(`${HOST}/ana/`);
  await page.click(profile);
  assert.match(await message(page, "2 files saved"), /1 post had to wait/);
  assert.equal((await names(page)).length, 2);
});

test("a page that repeats itself does not loop forever", async () => {
  api = (path) =>
    path.includes("/feed/user/") ? { body: { items: CODES.map(mediaFor), more_available: true, next_max_id: "same" } } : null;
  const page = await app.open(`${HOST}/ana/`);
  await page.click(profile);
  await message(page, "3 files saved");
  assert.equal(calls.filter((path) => path.includes("/feed/user/")).length, 2);
});

test("logged out, Piko says so", async () => {
  api = () => ({ status: 401 });
  const page = await app.open(`${HOST}/ana/`);
  await page.click(profile);
  await message(page, "Log in to Instagram");
});

test("without a folder one post goes to Downloads, and a profile asks for a folder before loading", async () => {
  const page = await app.open(`${HOST}/ana/`, { folder: false });
  const download = page.waitForEvent("download");
  await page.locator(".ig-bulk-tile-download").first().click();
  assert.equal((await download).suggestedFilename(), fileOf(CODES[0]));
  await message(page, "In your browser’s Downloads folder");
  calls.length = 0;
  await page.click(profile);
  await sleep(500);
  assert.deepEqual(calls, []);
});

test("a name pattern without an id never overwrites, and settings apply at once", async () => {
  const page = await app.open(`${HOST}/ana/`);
  await app.settings({ filenamePreset: "typed", filenamePattern: "{username}_{type}_{index}" });
  await sleep(150);
  for (const index of [0, 1, 2]) {
    await page.locator(".ig-bulk-tile-download").nth(index).click();
    await until(async () => (await names(page)).length === index + 1, `file ${index + 1}`);
  }
  assert.deepEqual(await names(page), ["ana_image_01.jpg", "ana_image_01_02.jpg", "ana_image_01_03.jpg"]);
});

test("Piko follows the page's theme and tells other tools how wide its menu is", async () => {
  app.background = "#000";
  const page = await app.open(`${HOST}/ana/`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.pikoTheme), "dark");
  await until(() => page.evaluate(() => Number(document.documentElement.dataset.pikoDock) > 60), "menu width");
});

test("moving between pages keeps the right menu", async () => {
  const page = await app.open(`${HOST}/ana/`);
  await page.locator("#ig-bulk-profile-menu.is-visible").waitFor();
  await page.evaluate((html) => {
    history.pushState({}, "", "/");
    document.querySelector("main").innerHTML = html;
  }, PAGES["/"]);
  await page.locator("#ig-bulk-feed-button.is-visible").waitFor();
  assert.equal(await page.locator("#ig-bulk-profile-menu").count(), 0);
  await page.evaluate(() => {
    history.pushState({}, "", "/direct/inbox/");
    document.querySelector("main").innerHTML = "<p>Messages</p>";
  });
  await until(async () => !(await page.locator(".ig-bulk-bottom-menu.is-visible").count()), "menu to leave messages");
});
