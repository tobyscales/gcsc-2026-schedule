# GC-SC 2026 Annual Summit — Offline Mobile Schedule (PWA)

Zero-backend, offline-first Progressive Web App for the **GC-SC 2026 Annual Summit** (Dec 7–8, 2026 · Playa Vista, Los Angeles, CA).

## Features

*   **100% Static & Offline-Ready**: Service Worker (`sw.js`) caches the app shell, local GC-SC icons, and sanitized static schedule (`data/schedule.js` / `data/schedule.json`) on first load. Zero external network calls required after load.
*   **Zero Server State**: Saved sessions ("My Day"), private session notes, and theme preference persist locally in `localStorage`.
*   **Full Summit Coverage**:
    *   **Day 1 (Mon, Dec 7 — Workshop Day)**: Full-day labs (`Greybox Lab` in Airship, `GenMedia gHack` in The Pitch) + breakout rooms (`Andromeda`, `Aspiration`, `Apollo`).
    *   **Day 2 (Tue, Dec 8 — Strategy Day)**: Morning Plenary & Afternoon Track A (`Airship`), Afternoon Track B (`The Pitch`), and Closing Keynote & Reception.
*   **Conflict Detection**: Automatically highlights overlapping starred sessions across parallel rooms (including full-day lab overlaps) with 1-tap switching.
*   **Offline Calendar Export & Sharing**: Generates RFC 5545 `.ics` files in-browser (single session, single day, or both days) and supports `#my=...` shareable URL hashes.
*   **Installable PWA**: Works with Android Chrome native install prompts, desktop Chrome/Edge install, and iOS Safari **Share -> Add to Home Screen**.

## Local Preview

```bash
cd ~/gcsc-2026-schedule
python3 -m http.server 8870 --bind 0.0.0.0
```

## Publishing to GitHub Pages (Later)

Because all paths in `index.html`, `manifest.webmanifest`, and `sw.js` are relative (`./...`), this folder deploys as-is to GitHub Pages (root custom domain or subpath repo):

```bash
cd ~/gcsc-2026-schedule
git init -b main
git add .
git commit -m "Initial GC-SC 2026 Summit offline schedule PWA"
gh repo create tobyscales/gcsc-2026-schedule --public --source=. --push
```

Then enable **Settings -> Pages -> Deploy from branch (`main` / `/ (root)`)** (and optionally add a `CNAME` file for `schedule.gc-sc.org`).
