import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { files, launch, message, names, sleep, until } from "./harness.mjs";

const HOST = "https://www.youtube.com";
const VIDEOS = ["aaaaaaaaaa1", "bbbbbbbbbb2", "cccccccccc3"];
const card = (id) => `<ytd-rich-item-renderer style="display:block"><yt-thumbnail-view-model style="display:block;overflow:hidden;width:320px;height:180px">
  <a href="/watch?v=${id}"><img src="https://i.ytimg.com/vi/${id}/hq_tile.jpg" width="320" height="180"></a></yt-thumbnail-view-model>
  <h3 title="Video ${id}"><a href="/watch?v=${id}">Video ${id}</a></h3><a href="/@Chan">Chan</a></ytd-rich-item-renderer>`;
const LISTING = `<div style="display:grid;grid-template-columns:repeat(3,320px);gap:16px">${VIDEOS.map(card).join("")}</div>`;

// A small copy of the watch page: a playing video, the action row, and a transcript that
// loads more lines as it scrolls. The button text is Italian on purpose.
const WATCH = `
  <div id="movie_player" class="html5-video-player" tabindex="0" style="position:relative;width:640px;height:360px;background:#000">
    <video class="html5-main-video" autoplay muted style="width:640px;height:360px"></video>
    <div class="ytp-right-controls" style="position:absolute;right:0;bottom:0"><button class="ytp-button ytp-subtitles-button" style="width:48px;height:40px"></button><button class="ytp-button ytp-settings-button" style="width:48px;height:40px"></button></div>
  </div>
  <ytd-watch-metadata style="display:block;width:1000px">
    <h1>My video</h1><ytd-channel-name><a href="/@Chan">Chan</a></ytd-channel-name>
    <ytd-menu-renderer style="display:flex">
      <div id="top-level-buttons-computed" style="display:flex"><button style="height:44px;border:0;border-radius:22px;background:rgb(1, 2, 3);color:rgb(250, 251, 252);font:500 15px Arial">Condividi</button></div>
      <div id="button-shape"><button>…</button></div>
    </ytd-menu-renderer>
    <div id="description"><tp-yt-paper-button id="expand" style="display:block">…altro</tp-yt-paper-button><tp-yt-paper-button id="collapse" style="display:none">Mostra meno</tp-yt-paper-button>
      <div id="more" style="display:none"><ytd-video-description-transcript-section-renderer><button>Mostra trascrizione</button></ytd-video-description-transcript-section-renderer></div></div>
  </ytd-watch-metadata>
  <ytd-engagement-panel-section-list-renderer id="panel" style="display:none"><div id="visibility-button"><button>×</button></div><div id="scroller" style="height:200px;overflow-y:auto"></div></ytd-engagement-panel-section-list-renderer>
  <div style="height:2400px"></div>
  <script>
    const $ = (selector) => document.querySelector(selector);
    const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
    const paint = canvas.getContext("2d");
    setInterval(() => { paint.fillStyle = "rgb(200,40,40)"; paint.fillRect(0, 0, 320, 180); }, 40);
    $("video").srcObject = canvas.captureStream(25);
    window.playerEvents = [];
    ["click", "dblclick", "keydown"].forEach((type) => $("#movie_player").addEventListener(type, () => playerEvents.push(type)));
    const show = (open) => { $("#more").style.display = $("#collapse").style.display = open ? "block" : "none"; $("#expand").style.display = open ? "none" : "block"; };
    $("#expand").onclick = () => show(true);
    $("#collapse").onclick = () => show(false);
    let lines = 0;
    const add = () => { for (let i = 0; i < 40 && lines < 130; i++, lines++) $("#scroller").insertAdjacentHTML("beforeend", '<transcript-segment-view-model style="display:block;height:20px"><div class="ytwTranscriptSegmentViewModelTimestamp">' + Math.floor(lines / 60) + ":" + String(lines % 60).padStart(2, "0") + '</div><div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">x secondi</div><span class="ytAttributedStringHost" role="text">Riga ' + lines + "</span></transcript-segment-view-model>"); };
    $("ytd-video-description-transcript-section-renderer button").onclick = () => { $("#panel").style.display = "block"; setTimeout(add, 200); };
    $("#scroller").onscroll = () => setTimeout(add, 60);
    $("#visibility-button button").onclick = () => { $("#panel").style.display = "none"; };
  </script>`;

let app;
before(async () => {
  app = await launch();
  await app.context.route(`${HOST}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    const body = pathname === "/watch" ? WATCH : LISTING;
    return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>My video - YouTube</title><body style="margin:20px;font:14px system-ui">${body}` });
  });
});
afterEach(() => app.reset());
after(() => app.close());

const watch = (query = "") => app.open(`${HOST}/watch?v=${VIDEOS[0]}${query}`);
const control = (action) => `#ig-bulk-youtube-control [data-action="${action}"]`;

test("every listing has thumbnail buttons, including channel tabs and playlists", async () => {
  for (const path of ["/", "/results?search_query=x", "/channel/UC1/videos", "/@Chan/shorts", "/playlist?list=PL1", "/feed/subscriptions"]) {
    const page = await app.open(HOST + path);
    await until(async () => (await page.locator(".ig-bulk-youtube-card-controls").count()) === 3, `buttons on ${path}`);
    await page.close();
  }
});

test("a selection saves as one batch, and the popup undoes all of it", async () => {
  const page = await app.open(`${HOST}/`);
  await page.click('.ig-bulk-youtube-page-menu [data-action="select"]');
  for (const mount of await page.locator(".ig-bulk-youtube-card").all()) await mount.click({ position: { x: 160, y: 120 } });
  assert.equal(page.url(), `${HOST}/`);
  await page.click(".ig-bulk-selection-bar__download");
  await message(page, "3 thumbnails saved");
  assert.equal((await names(page)).length, 3);

  const popup = await app.openExtension("popup.html");
  await popup.click('[data-action="undo"]');
  await popup.getByText("Removed 3 files.").waitFor();
  assert.deepEqual(await names(page), []);
});

test("what fails stays selected for another try", async () => {
  app.media = (url) => (url.includes(VIDEOS[1]) ? 500 : 200);
  const page = await app.open(`${HOST}/`);
  await page.click('.ig-bulk-youtube-page-menu [data-action="select"]');
  for (const button of await page.locator(".ig-bulk-youtube-card-select").all()) await button.click();
  await page.click(".ig-bulk-selection-bar__download");
  await message(page, "Saved 2 of 3 thumbnails");
  await until(async () => (await page.locator(".ig-bulk-selection-bar__count").innerText()) === "1 selected", "failed one to stay");
});

test("the largest thumbnail that exists is saved", async () => {
  app.media = (url) => (/maxres|sddefault/.test(url) ? 404 : 200);
  const page = await app.open(`${HOST}/`);
  await page.locator('.ig-bulk-youtube-card-controls [data-action="download"]').first().click();
  await message(page, "Thumbnail saved");
  assert.match(app.mediaHits.at(-1), /hqdefault/);
});

test("a card YouTube reuses for another video saves the new one", async () => {
  const page = await app.open(`${HOST}/`);
  await page.locator(".ig-bulk-youtube-card-controls").first().waitFor();
  await page.evaluate(() => {
    document.querySelectorAll("ytd-rich-item-renderer:first-child a[href*=watch]").forEach((link) => (link.href = "/watch?v=dddddddddd4"));
  });
  await sleep(350);
  await page.locator('.ig-bulk-youtube-card-controls [data-action="download"]').first().click();
  await message(page, "Thumbnail saved");
  assert.match((await names(page))[0], /dddddddddd4\.jpg$/);
});

test("the buttons under a video take their look from YouTube's own", async () => {
  const page = await watch();
  const button = page.locator(control("thumbnail"));
  await button.waitFor();
  await sleep(300);
  const style = await button.evaluate((element) => {
    const { height, backgroundColor, color, fontSize, borderTopLeftRadius } = getComputedStyle(element);
    return { height, backgroundColor, color, fontSize, borderTopLeftRadius };
  });
  assert.deepEqual(style, {
    height: "44px",
    backgroundColor: "rgb(1, 2, 3)",
    color: "rgb(250, 251, 252)",
    fontSize: "15px",
    borderTopLeftRadius: "22px"
  });
  await page.evaluate(() => (document.querySelector("ytd-watch-metadata").style.width = "700px"));
  await page.setViewportSize({ width: 1000, height: 800 });
  await until(async () => (await button.boundingBox()).width === 44, "icon-only button when narrow");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("Screenshot sits beside the player's controls and saves the frame at full size", async () => {
  const page = await watch();
  const button = page.locator(".ytp-right-controls").getByRole("button", { name: "Screenshot" });
  await button.waitFor();
  assert.ok(await page.evaluate(() => document.querySelector(".ig-bulk-player-button").nextElementSibling.matches(".ytp-settings-button")));
  await page.waitForFunction(() => document.querySelector("video").videoWidth === 320);
  await button.click();
  await message(page, "Screenshot saved");
  await button.focus();
  await page.keyboard.press("Enter");
  await until(async () => (await names(page)).length === 2, "second screenshot");
  assert.deepEqual(await page.evaluate(() => window.playerEvents), []);
  assert.match((await names(page))[0], /^Chan_\d+_aaaaaaaaaa1-00m\d\ds(_02)?\.png$/);
  const picture = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Piko");
    for await (const handle of directory.values()) {
      const bitmap = await createImageBitmap(await handle.getFile());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      return { width: bitmap.width, height: bitmap.height, red: canvas.getContext("2d").getImageData(9, 9, 1, 1).data[0] };
    }
  });
  assert.equal(`${picture.width}x${picture.height}`, "320x180");
  assert.ok(picture.red > 150, `picture is not the video frame (red ${picture.red})`);
});

test("Screenshot explains itself during an ad and comes back if YouTube rebuilds the controls", async () => {
  const page = await watch();
  await page.locator(".ig-bulk-player-button").waitFor();
  await page.evaluate(() => document.querySelector("#movie_player").classList.add("ad-showing"));
  await page.click(".ig-bulk-player-button");
  await message(page, "An ad is playing");
  assert.deepEqual(await files(page), {});
  await page.evaluate(() => document.querySelector(".ig-bulk-player-button").remove());
  await page.locator(".ig-bulk-player-button").waitFor();
});

test("a transcript is read to the last line in any language, and the page is put back", async () => {
  const page = await watch();
  await page.click(control("transcript"));
  await message(page, "Transcript saved");
  const [[name, text]] = Object.entries(await files(page));
  const lines = text.split("\n");
  assert.match(name, /^Chan_\d+_aaaaaaaaaa1\.txt$/);
  assert.equal(lines.length, 130);
  assert.equal(lines[0], "[0:00] Riga 0");
  assert.equal(lines.at(-1), "[2:09] Riga 129");
  assert.ok(await page.locator("#panel").isHidden());
  assert.ok(await page.locator("#collapse").isHidden());
});

test("a video without a transcript says so", async () => {
  const page = await watch();
  await page.evaluate(() => document.querySelector("ytd-video-description-transcript-section-renderer").remove());
  await page.click(control("transcript"));
  await page.locator(".ig-bulk-toast", { hasText: "No transcript for this video" }).waitFor({ timeout: 9000 });
});

test("under a video the menu waits until the actions scroll away", async () => {
  const page = await watch();
  await page.locator(control("thumbnail")).waitFor();
  await sleep(300);
  assert.equal(await page.locator(".ig-bulk-youtube-page-menu.is-visible").count(), 0);
  await page.evaluate(() => scrollTo(0, 1500));
  await page.locator(".ig-bulk-youtube-page-menu.is-visible").waitFor();
  await page.evaluate(() => scrollTo(0, 0));
  await until(async () => !(await page.locator(".ig-bulk-youtube-page-menu.is-visible").count()), "menu to hide");
});

test("settings save as you type and show the name you will get", async () => {
  const page = await app.openExtension("options.html");
  await page.fill("#filenamePattern", "{title}_{id}");
  assert.equal(await page.locator("#preview").innerText(), "First-line-of-the-caption_3214567890123456789.jpg");
  assert.equal(await page.locator("#filenamePreset").inputValue(), "custom");
  await page.getByText("Saved", { exact: true }).waitFor();
  await page.selectOption("#filenamePreset", "day-first");
  await page.locator("#enableKeyboardShortcuts").check();
  const saved = await until(async () => {
    const { settings } = await app.worker.evaluate(() => chrome.storage.local.get("settings"));
    return settings.enableKeyboardShortcuts && settings;
  }, "settings to save");
  assert.equal(saved.filenamePattern, "{date}_{username}_{id}");
});

test("keyboard shortcuts work once turned on, never while typing", async () => {
  const page = await app.open(`${HOST}/`);
  await page.keyboard.press("a");
  await sleep(200);
  assert.equal(await page.locator(".ig-bulk-selection-bar.is-visible").count(), 0);
  await app.settings({ enableKeyboardShortcuts: true });
  await sleep(150);
  await page.keyboard.press("a");
  await page.locator(".ig-bulk-selection-bar.is-visible").waitFor();
  const motion = await page.locator(".ig-bulk-selection-bar").evaluate((bar) => getComputedStyle(bar).transitionDuration);
  assert.equal(motion, "0s", "keyboard actions do not animate");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<input id="search">'));
  await page.focus("#search");
  await page.keyboard.press("a");
  await sleep(200);
  assert.equal(await page.locator(".ig-bulk-selection-bar.is-visible").count(), 0);
});
