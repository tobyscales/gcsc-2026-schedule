# Production Deployment Guide — GC-SC 2026 Schedule PWA & Anonymous Voting

## Step 1: Deploy the Anonymous Vote Collector (Google Apps Script)

**Important account requirement:** Deploy this under **`chair@gc-sc.org`** (if your Workspace Admin allows external Apps Script web apps) or a **personal `@gmail.com` account**. Enterprise corporate domains (such as `@google.com`) restrict Apps Script Web Apps to internal users only, which blocks external attendees from submitting votes.

1. Open [Google Sheets](https://sheets.new) signed into `chair@gc-sc.org` (or a personal `@gmail.com` account) and create a blank spreadsheet named **`GC-SC 2026 Session Votes`**. Keep the Sheet **private** (do not share publicly).
2. In the Sheet menu, click **Extensions -> Apps Script**.
3. Replace the default contents of `Code.gs` with [votes_apps_script/Code.js](./votes_apps_script/Code.js) and save (**Ctrl/Cmd+S**).
4. *(Optional)* In the toolbar dropdown select `initializeSheets` and click **Run** to pre-create the `Summary` and `RawVotes` tabs (approve the single prompt: access to the current spreadsheet only).
5. Click **Deploy -> New deployment**:
   * **Select type** (gear icon): **Web app**
   * **Description**: `GC-SC 2026 Anonymous Votes v1`
   * **Execute as**: **Me**
   * **Who has access**: **Anyone** *(must be **Anyone**, not "Anyone with Google account" or "Anyone within organization")*
   * Click **Deploy**, authorize when prompted, and copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).
6. **Verify external anonymous access** in a terminal or Incognito browser window (not signed into Google):
   ```bash
   curl -sL "https://script.google.com/macros/s/<YOUR_DEPLOYMENT_ID>/exec"
   ```
   Expected response:
   ```json
   {"ok":true,"service":"gcsc-2026-planner","version":2,"counts":{},"caps":{...},"uniquePlanners":0,"updatedAt":"..."}
   ```
   *(If you get an HTML Google Sign-In page instead of JSON, **Who has access** is restricted by the domain — redeploy using a personal `@gmail.com` account.)*
7. Open `config.js` in this folder and paste the URL:
   ```js
   window.GCSC_CONFIG = {
     endpointUrl: 'https://script.google.com/macros/s/<YOUR_DEPLOYMENT_ID>/exec',
   };
   ```
8. Bump `CACHE_NAME` in `sw.js` (e.g. `gcsc-2026-schedule-v9` -> `gcsc-2026-schedule-v10`) so returning browsers pick up the new `config.js`.

**What gets stored in the Sheet (zero PII, sessions only — breaks excluded):**
* `Summary` tab (first tab): all 35 non-break sessions pre-seeded with `Planned` (`COUNTIF`), editable `Room Cap` (Andromeda `15`, Apollo `15`, Aspiration `14`; Airship/The Pitch blank and editable live), `% Full` (conditional formatting: amber at 80%, red at 100%), `Thumbs Up`, `Thumbs Down`, `Vote Total`, `% Positive`, plus a `Unique Planners` KPI in `M2`.
* `RawPlans` tab: one row per anonymous device (`clientToken`) storing its full starred session list (`,id1,id2,`). Column A is hidden.
* `RawVotes` tab: one row per `(sessionId|clientToken)` so switching thumbs-up <-> thumbs-down updates in place. Column A is hidden. No name, email, login, or IP address is collected.

*Upgrading an existing deployment:* Delete old test `Summary` / `RawVotes` tabs (pre-launch clean start), paste the new `Code.js`, run `initializeSheets()` once, then click **Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy** (keeps the exact same `/exec` URL).

---

## Step 2: Deploy the PWA to Production (GitHub Pages — Free HTTPS)

All asset paths in `index.html`, `manifest.webmanifest`, and `sw.js` are relative (`./`), so the folder works unchanged at either a subpath (`tobyscales.github.io/gcsc-2026-schedule/`) or a custom subdomain (`planner.gc-sc.org`).

*Optional pre-flight check before making the repo public:*
* Confirm you are comfortable publishing the 4 maps inside `maps/` (`map-parking.jpg`, `map-checkin.jpg`, `map-prefunction.png`, `map-airship-to-pitch.png`) and the paid visitor garage address `12181 Bluff Creek Dr, Playa Vista, CA 90094`.
* Verify `votes_apps_script/` contains no secrets (it uses `getActiveSpreadsheet()`, zero sheet IDs or tokens).

### Option A: Publish at `https://tobyscales.github.io/gcsc-2026-schedule/`

```bash
cd ~/gcsc-2026-schedule
git init -b main
git add .
git commit -m "Publish GC-SC 2026 Annual Summit offline schedule PWA"
gh repo create tobyscales/gcsc-2026-schedule --public --source=. --push

# Enable GitHub Pages from main / root
gh api -X POST repos/tobyscales/gcsc-2026-schedule/pages \
  -f build_type=legacy \
  -f 'source[branch]=main' \
  -f 'source[path]=/'
```

Wait ~60 seconds, then verify deployment status:

```bash
gh api repos/tobyscales/gcsc-2026-schedule/pages --jq '{status, html_url, https_enforced}'
```

### Option B: Optional Branded Subdomain (`https://planner.gc-sc.org/`)

1. In your `gc-sc.org` DNS registrar, add a `CNAME` record:
   * **Host / Name**: `planner`
   * **Value / Target**: `tobyscales.github.io.`
2. Add a `CNAME` file to the repo root and push:
   ```bash
   echo "planner.gc-sc.org" > ~/gcsc-2026-schedule/CNAME
   cd ~/gcsc-2026-schedule && git add CNAME && git commit -m "Add custom domain CNAME" && git push
   ```
3. In GitHub **Settings -> Pages**, wait for the TLS certificate to issue (~2–10 min), then check **Enforce HTTPS**.

---

## Step 3: Post-Deploy Verification

1. Open the live `https://...` URL on an **iPhone (Safari)** and **Android (Chrome)**.
2. Tap **Install** (Android) or **Share -> Add to Home Screen** (iOS) and launch from the home screen.
3. Toggle Airplane Mode on — reload the app and confirm schedule, My Day, notes, and all 4 maps render offline.
4. Tap thumbs-up on a session while **offline** (note `"Saved · syncs when online"`), disable Airplane Mode, wait ~2 seconds, and confirm the row appears in your private `GC-SC 2026 Session Votes` Sheet (`Summary` tab shows `1`).
5. Flip that same session to thumbs-down and confirm `Summary` updates to `0` up / `1` down (no duplicate vote).

---

## Step 4: Pushing Future Schedule Updates

Whenever you update `data/schedule.json`, `data/schedule.js`, `config.js`, or any map/UI file:

1. Increment `CACHE_NAME` in `sw.js` (e.g. `v7` -> `v8`).
2. Commit and push:
   ```bash
   cd ~/gcsc-2026-schedule
   git add -A && git commit -m "Update summit schedule" && git push
   ```
   Returning attendees pick up the updated bundle automatically the next time they open the app with connectivity. Existing `My Day` selections, private notes, and votes in `localStorage` are preserved.
