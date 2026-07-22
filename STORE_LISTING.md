# Chrome Web Store — Listing & Review Notes

Copy/paste helpers for publishing. Keep in the repo; do not ship in the package
(harmless if included, but it is documentation only).

## Single purpose

> View and download higher-resolution versions of the Instagram images you are
> already looking at.

Every feature (hover profile-picture zoom, active-story ring, HD profile-picture
download, post-image download, and the "open full-size image" right-click menu)
serves this single narrow purpose.

## Short description (store field, ≤132 chars)

> Zoom Instagram profile pictures on hover and download full-resolution profile
> and post images you are already viewing.

## Detailed description (suggested)

> Hover any Instagram profile picture to see a large, crisp preview right next
> to it — with a loading indicator while the full-resolution image loads and the
> Instagram gradient ring when the person has an active story. Click the preview
> to open the full-resolution image in a new tab, or use the download buttons to
> save profile pictures and post images in the best available quality.
>
> • Works on your normal, logged-in Instagram session.
> • No accounts, no tracking, no data sent to anyone.
> • All requests go only to Instagram's own servers.
>
> Not affiliated with, endorsed by, or sponsored by Instagram or Meta.

## Permission justifications (dashboard)

- **downloads** — "Provides the download buttons that save the profile picture
  or post image the user clicked to their device. No download happens without a
  user click."
- **contextMenus** — "Adds a single right-click menu item, 'Open full-size
  image', so the user can open the full-resolution version of an image they
  clicked."
- **Host permission: instagram.com / i.instagram.com** — "The content script
  runs on Instagram to detect the avatar or post image under the cursor. The
  service worker fetches the full-resolution image URL from Instagram's own API
  using the user's existing logged-in session. `i.instagram.com` is the fallback
  endpoint used when the www endpoint does not return the HD URL."

## Data safety / privacy answers

- Does the extension collect or use user data? **No.** (No `storage`, no
  analytics, no external server; all requests go only to Instagram's own
  domains using the user's own session.)
- Remote code? **No.** All scripts are bundled; the only `innerHTML` usage sets
  static, hardcoded inline SVG. No `eval`, no remotely loaded code.
- Privacy policy URL: host `PRIVACY.md` (e.g. on GitHub Pages) and paste the
  URL into the dashboard.

## Trademark / branding

- The product name leads with a descriptive phrase; "for Instagram" is used only
  descriptively, not as the primary brand.
- Do not use Instagram's logo/glyph in the store icon or screenshots.
- Include the non-affiliation disclaimer in the listing (above).

## Pre-submit checklist

- [x] Icons 16/48/128 present (`icons/`)
- [x] All strings and comments in English
- [x] Least-privilege permissions (no `<all_urls>`, `tabs`, `scripting`, `storage`)
- [x] No remote code / no `eval`
- [ ] Privacy policy hosted and URL added to the dashboard
- [ ] Permission justifications pasted into the dashboard
- [ ] Non-affiliation disclaimer in the listing; no Instagram logo in assets
- [ ] 1280×800 (or 640×400) screenshots added
