# Piko

Piko is a lightweight Chrome extension for saving Instagram media and YouTube thumbnails, transcripts and screenshots, from buttons that live on each site.

## Features

**Instagram**

- Save a post, reel or carousel from the button on it, in the feed, on its own page or in a grid.
- Save a story or highlight: the one on screen, or all of them.
- Save everything visible on a profile, or the whole profile.
- Select mode: click tiles to pick them, then save them together.

**YouTube**

- Thumbnail and Transcript buttons beside YouTube's own actions, matching their size, shape and color.
- A Screenshot button in the player's controls, and beside Shorts. It saves the frame on screen as a PNG at the size the video is playing.
- Save any thumbnail from home, search, channels, playlists, subscriptions and recommendations, one at a time or in Select mode.

**Everywhere**

- Choose a folder per site, or let files go to Downloads.
- Undo the last save from its message or the popup. Undo only removes files Piko wrote that have not changed since.
- Name files with a preset or your own pattern, with a live example in settings.
- Optional shortcuts: S saves what's open, A starts Select mode. Both are ignored while you type.

## What to expect

- One post, story, thumbnail, transcript or screenshot saves right away. Saving from a profile or a selection asks for a folder first, if you haven't chosen one.
- Nothing is overwritten. A file you already have is skipped, and a different file with the same name gets a number.
- A failed download leaves no empty file behind. Dropped connections are retried.
- If Instagram limits requests partway, Piko saves what it has and says what is missing.
- Protected videos (rentals, some films) can't be captured, and a screenshot waits until an ad is over.

## Load Unpacked

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select this repository folder.

## Development

The extension is plain JavaScript with no build step and no runtime dependencies. Node is only for tests and packaging.

```sh
npm install
npx playwright install --no-shell chromium
npm test            # everything, in about 20 seconds
npm run test:unit   # no browser
npm run package     # dist/piko-<version>.zip
```

The browser tests load the real extension against stand-in Instagram and YouTube pages, and save into a private in-browser folder.

## Structure

- `manifest.json` configures the MV3 extension.
- `src/content` decides what to show on each Instagram and YouTube page.
- `src/media` finds media: Instagram posts and stories, YouTube transcripts and video frames.
- `src/downloads` saves files. `saveTask.js` is the one path every save takes.
- `src/shared` holds settings, file names, history and shortcuts.
- `src/ui` holds the menus, buttons, icons and messages.
- `styles/content.css` styles the pages; `base.css`, `popup.css` and `options.css` style Piko's own.
- `references/extension-references` contains third-party extensions for study only. Do not load, import, or mix these files into Piko.
