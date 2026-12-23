# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

BrowserPad is an offline-capable PWA for notes on A4 pages (horizontal by default, vertical if turned) and on existing PDFs. It is a static site on free GitHub Pages at `kochetovmike.github.io/browserpad`: no backend, no build step, no framework, no npm dependencies. Keep it that way. Code is plain ES modules in `src/`, served as they are.

## Commands

```sh
npm start                                            # http://localhost:8000/browserpad/ (same subfolder as on Pages)
npm test                                             # node --test: model, backup format, service worker file list
node --test tests/model.test.js                      # one file
node --test --test-name-pattern="wraps" tests/*.js   # one test by name
```

There is no linter. The tests cover only DOM-free code, so check editor changes in a browser: mouse, touch and pen behave differently.

## Architecture

- `index.html` holds both screens: the library (`src/library.js`) and the editor (`src/editor.js`). `src/app.js` switches between them by address: `#/doc/<id>`, `#/new`, anything else is the library. Opening and closing are queued, so they never overlap.
- `src/model.js` is the data model and all geometry. It must stay DOM-free (tests run it in Node); text measuring is injected by `src/draw.js`. The page and object shapes are documented at the top of the file.
- **Pages and objects are immutable.** Undo keeps old `pages` arrays, saving writes only pages whose identity changed, the SVG layer reuses elements of unchanged objects, and `geom`, `layoutText` and canvas paths are cached per object. Mutating one breaks all of these silently. Change documents only through `commit` / `patchPage` / `putObjs` in `src/editor.js`.
- **Three renderers must agree** on every object type: SVG on screen and canvas for thumbnails (`src/draw.js`), and pdf-lib for export (`src/pdf.js`). They share `outline`, `layoutText`, `objMatrix` and `paperRuling`; put new geometry there.
- **Coordinates:** objects are stored in points on the unrotated page ("base" space, y down). `geom(p).M` maps base to the shown page. Turning a PDF page changes `rot`; turning a note page swaps its sides and keeps the content upright.
- While something is drawn or dragged it exists only in the `live` layer; the document changes once, when the gesture ends.
- **Input:** `.view` has `touch-action: none`, and `src/editor.js` implements finger scrolling and pinching itself, so a pen can draw while fingers scroll and a resting palm is ignored. One `gesture` at a time.
- pdf.js and pdf-lib are classic scripts in `vendor/`, loaded on first use by `src/pdf.js`. Versions: `pdfjs-dist@3.11.174` (the last major version with a classic build), `pdf-lib@1.17.1`.

## Storage

- IndexedDB `browserpad` (`src/store.js`): `docs` (metadata, page order, thumbnail, view position), `pages` (one record per page), `files` (original PDFs, images). Preferences are in localStorage `browserpad.prefs`.
- Users' notes exist only there. Changing a record's shape needs a migration in `onupgradeneeded`, or code that accepts the old shape, and old `.browserpad` backups (`src/backup.js`) must still restore.
- All sites under `kochetovmike.github.io` share one origin: prefix every storage, cache and lock name with `browserpad`, and never clear anything without the prefix.
- An open document holds a Web Lock, so a second tab cannot overwrite it. A new note is stored with its first change, not when it is created.

## PWA and deployment

- `sw.js` serves a deployed version only from its own cache, and a new version waits for the user's reload, so modules of two versions never mix. A new file in `src/`, `vendor/` or `icons/` must be added to `PRECACHE` (a test checks this).
- Do not bump `VERSION` by hand: `.github/workflows/deploy.yml` replaces `'dev'` with the commit. With `'dev'`, the network comes first.
- The workflow publishes only the files it copies to `_site`; add new top-level files there.
- Keep all paths relative. The Content-Security-Policy in `index.html` blocks inline scripts and every other origin, which backs the promise that nothing is uploaded.

## Design

Same look as BrowserTools (`../browsertools/style.css`, where the shared part of `style.css` comes from) and Rigvet: neutral greys, red as the only accent, 2 px corners, flat sections separated by thin rules, no shadows or gradients. Use the tokens in `:root`; the light values are there twice (system setting and Preferences) and must match. Page sheets stay white in every theme. Icons are 16×16 line drawings in `src/icons.js`. After editing `icons/*.svg`, render the PNGs again.
