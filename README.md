# BrowserPad

Notes on A4 pages and on existing PDFs, entirely in the browser: <https://kochetovmike.github.io/browserpad/>

- A4 pages, horizontal by default and vertical if you turn the device or the page. Blank, lined, grid or dotted paper.
- Pen, highlighter, eraser, text, images and shapes, with a pen, finger or mouse.
- Open a PDF, write on it, add note pages between its pages. The original file is not changed.
- Saved automatically in the browser. Export as PDF.
- No accounts, no server, no tracking. Works offline once loaded.

Notes exist only in the browser they were made in, and clearing its site data deletes them. **Preferences → Back up all** saves everything to one file, which **Restore** reads back, also on another device.

## Install as an app

- **Chrome or Edge** (Windows, macOS, Linux): click the install icon at the right end of the address bar. The installed app can also open PDFs from the file manager.
- **Android**: in Chrome, open the ⋮ menu and choose **Install app**.
- **iPhone and iPad**: in Safari, tap **Share → Add to Home Screen**.
- **Safari on Mac**: choose **File → Add to Dock**.

## Known limits

- Password-protected PDFs cannot be opened; other encrypted PDFs can be viewed but not exported.
- Text outside the Western European alphabet is exported as a sharp image, so it cannot be searched in the PDF.
- The eraser removes whole strokes.

## Development

There is no build step and nothing to install. Node 22 is only used for the local server and the tests.

```sh
npm start    # http://localhost:8000/browserpad/
npm test
```

Pushing to `main` tests and publishes the site. One-time setup: **Settings → Pages → Source: GitHub Actions**.

MIT license. Uses [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0) and [pdf-lib](https://pdf-lib.js.org/) (MIT).
