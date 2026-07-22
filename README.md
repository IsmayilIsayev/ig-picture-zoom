# Picture Zoom & HD Downloader for Instagram

A lightweight Chrome (Manifest V3) extension that enhances Instagram on the web:

- **Hover to zoom** — hover any profile picture to see a large, crisp preview
  right beside it (styled to match Instagram), with a loading spinner while the
  full-resolution image loads.
- **Active-story ring** — shows the Instagram gradient ring when the account has
  an active public story.
- **Open full resolution** — click the preview to open the original image in a
  new tab.
- **Download profile pictures** — save the full-HD profile picture with one click.
- **Download post images** — a download button appears on feed and explore photos.
- **Right-click menu** — "Open full-size image" on any image.

## Privacy

No accounts, no tracking, no analytics, and no servers. All requests go only to
Instagram's own domains using your existing logged-in session, and only when you
hover or click. See the full [Privacy Policy](./privacy.html).

## Install (from source)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder.
4. Open `instagram.com` (logged in) and refresh.

## Project layout

| Path | Purpose |
|------|---------|
| `manifest.json` | MV3 manifest |
| `content.js` | In-page UI: hover preview, story ring, download buttons |
| `background.js` | Service worker: HD image fetch + downloads + context menu |
| `styles.css` | Injected component styles |
| `icons/` | Extension icons (16/48/128) |
| `privacy.html` | Hosted privacy policy (GitHub Pages) |
| `store/` | Chrome Web Store screenshots and assets |
| `PRIVACY.md`, `STORE_LISTING.md` | Publishing docs |

## Disclaimer

This extension is an independent, third-party tool. It is **not affiliated with,
endorsed by, or sponsored by Instagram or Meta Platforms, Inc.** "Instagram" is a
trademark of Meta Platforms, Inc., used here only to describe compatibility.
