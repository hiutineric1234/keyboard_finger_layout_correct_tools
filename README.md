# FingerSense — Hybrid Camera + Keystroke Timing Typing Trainer

A zero-build, browser-based typing trainer that helps break wrong-finger typing habits by fusing **two independent signals**:

1. **Webcam Hand Tracking (MediaPipe `HandLandmarker`)** — Tracks all 10 fingertips directly over your physical keyboard, mapped via a 2D homography calibration grid.
2. **Keystroke Timing & Overlap Analysis** — `keydown`/`keyup` checks (overlap warnings, `ShiftLeft`/`ShiftRight` opposite-hand rule, adaptive same-hand rhythm feedback and single-anchor hold drills). Overlap alone does not prove which finger was used.

---

## Quick Start

Requires **Node.js** (zero npm dependencies needed).

```bash
npm start
```

Open **http://localhost:8765** in Chrome or Edge. If that port is busy, use the next available port (8766–8770).

### 倉頡逐字練習 V2

For the combined camera + Cangjie trainer, open **http://localhost:8765/?mode=ime** (use the server's actual port). Select **Chinese / IME** at any time to return to it. The V2 trainer is embedded below the camera controls; start a V2 round, switch to Chinese Cangjie during preparation, then start its timer. Start and calibrate the camera on the parent page for finger analysis.

The complete existing trainer is included in `training-v2/`: per-character timing, Windows IME final-character validation, skip, CJ3/CJ5 offline lookup, personal notes, history, rankings, completion effects, and JSON backup/import. Its same-origin entry field relays physical keydown/keyup events to the parent camera/timing analyzer. Events use the parent's clock; note fields, prompt editing, disabled entry fields, and other modes are excluded. Candidate previews do not advance V2: only the final matching Chinese character does. Camera verdicts do not change V2 correctness, speed, XP, or rankings.

**Two separate measurements:** V2 shows Chinese characters per minute and selected-character corrections. The parent shows **Keys / min**, physical finger accuracy, and the heatmap. IME **Key Acc** is deliberately **—** because a physical keystroke does not establish Chinese text correctness. Space is tracked. Number-row candidate keys and Backspace are excluded. Warm-up input before the timer starts and typing during skip review are excluded from the embedded drill. Unverified camera samples do not become correct/wrong finger records. The **自由中文輸入** disclosure offers a free text field without V2 answer checking.

The header link or **http://localhost:8765/training-v2/index.html** opens standalone V2 without parent camera analysis. Use the HTTP server for combined mode; `file://` pages may not allow same-origin iframe event access. The physical capture does not alter Windows IME settings or determine whether Windows accepted a code through tolerant input.

To move existing records, export a JSON backup from the old V2 page, then import it under **資料備份與匯入** on the new page. Records are browser-local; file URLs, HTTP origins, browsers, and different ports may have separate storage. Keep the old page until the imported records are confirmed. Backup files contain personal practice records and should not be committed to this repository.

The original V2 files are retained at their old location. Future changes to the migrated trainer belong in this repository's `training-v2/` directory. Its IME regression checks run as part of `npm test`.

### Shared appearance and previous results

`theme.css` is the shared source of colors, surfaces, borders, radii, and status tokens. Both FingerSense and V2 load it; V2's layout and component rules live in `training-v2/cangjie.css`, with aliases for the shared tokens. The embedded trainer follows the site's dark appearance instead of maintaining a separate light palette.

Previous results belong in browser storage or an imported backup, never as sample scores embedded in HTML or JavaScript. Export the old page's JSON and import it on the new V2 page to populate history, rankings, notes, and character statistics. Do not commit personal backup files. If the old `file://` page cannot be opened by browser automation, open it manually and export there; serving a copy at a new HTTP address will not recover that old browser storage.

### Auto-size Keyboard

Start the camera and use **2-Click Fit** on Q and P if the grid is far off. Lift both hands clear of the keys and click **Auto-size Keyboard**. Check the white dots on all three letter rows, then choose **Apply Size** or **Cancel Preview**. The preview uses keycap gaps in a single local camera frame to refine spacing, position and tilt. It needs a roughly aligned starting grid. For strong perspective, start with **Click 4 Corners**. If reflections or low contrast obscure the gaps, keep the manual grid.

### Recognition and the one-second cache

- The physical key is read immediately from `KeyboardEvent.code`. The camera estimates the finger; it does not read letters or words from video.
- **Finger feedback wait** defaults to **300 ms** (adjustable 150–2000 ms). A local memory cache keeps up to four seconds / 300 tracking snapshots. After the wait, each press is scored using snapshots around its original timestamp, not where your fingers rest later. This tracking buffer stores coordinates only. The separate video cache records locally when you start it.
- **Camera delay** defaults to **120 ms** and shifts the expected video timestamp to match a delayed phone/webcam feed. Start near 0 ms for a local webcam, or click **Auto-Sync** after at least five consistent reaches. Only a visible approach and release within the same press window qualify. Stationary fingers, home-row presses, Space and noisy timing clusters are excluded. Waiting longer and aligning video delay are separate controls.
- Each verdict needs at least two independent frames where the leading fingertip is within 0.75 key widths and leads the next candidate by at least 0.10. On Space, either thumb counts. These are heuristic thresholds alongside weighted median distance and agreement. Unclear matches stay **unverified** and do not reduce finger accuracy or add wrong-finger habits. When available, `evidence.clearVotes` and `evidence.frames` show how many frames supported the match and how many were evaluated.
- Neighboring keystrokes split their frame windows at the midpoint, so a later reach cannot win an earlier press. At very high typing speeds or low frame rates, some presses will remain unverified.
- Old poses are not reused after detection drops. Saved grid confirmation is tied to the selected camera and view. When upgrading from older saves, check the overlay and confirm **Grid aligned** once. A cancelled corner fit leaves the previous grid intact. A view/grid change clears the tracking cache. Show both hands initially to establish left/right identity; a briefly obscured hand can retain its identity by wrist position.

For closely spaced fingertips, the detector compares distances from the same frame. Resolving a borderline gap requires at least four clear unanimous frames with visible competitors and a majority of leads of at least 0.20 key widths. The same evidence rules apply to expected and alternate fingers. A confidence score reflects the evidence for that press, not measured recognition accuracy.

**Finger Acc** uses camera decisions only. The count underneath shows identified presses out of camera attempts. Wrong Shift, a lifted anchor or a pause can trigger advice without changing finger accuracy. **Median gap** reports the median of recent different-finger transitions. The rhythm panel uses a separate same-hand baseline, a median absolute deviation threshold and at least two pauses in the last three occurrences of a key pair. Spaces, changes of Chinese character, selection keys and interruptions break the sequence.

### When the camera setup needs changing

If the footer shows **Hands detected: 0**, the camera cannot verify fingers even if the key grid looks aligned. If a tightly zoomed view shows only fingertips, **reduce Zoom or raise the camera** until both full palms, wrists, and all fingertips remain visible during reaches. Use even lighting and avoid a low side view that hides fingers behind one another. The footer reports actual tracking frames per second, rather than display refresh loops.

For an angled camera, use **Click 4 Corners** on the physical centers of **Q → P → / → Z**. After starting a camera or changing its view, recalibrate or check the saved overlay and click **Grid aligned**. A home-row fit supplies only a rough starting grid: one row cannot measure perspective or row spacing.

The live setup hint reports missing/clipped hands, frozen video, missing calibration, and low tracking rate. Test slowly first. Synthetic regression tests cannot establish accuracy for your particular camera; verify that colored fingertip labels follow the correct fingers and that deliberate correct/wrong presses produce the expected results.

### Using an iPad as Your Camera (Windows)
1. Install **Iriun Webcam**, **Camo**, or **EpocCam** on both your iPad and Windows PC.
2. Connect via USB (lowest latency) or Wi-Fi and start the app on both devices.
3. Click **Start Camera**, allow permission, click **↻**, and select `Iriun Webcam` / `Camo`.
4. Position the iPad **30–45 cm above** the keyboard looking down at **45°–75°**.
5. Use **Rotate** (`0°/90°/180°/270°`) until your keyboard runs horizontally across the frame. Keep zoom low enough to retain both full hands and wrists.

### 1-Second Auto-Calibration (When Your Stand Moves)
Click **`Auto-Fit Hands (ASDF JKL;)`**, rest your fingers on the home row (`F` & `J` bumps), and press **`Space`**.
- Fits the entire square-keycap QWERTY grid using weighted least-squares regression in pixel space.
- Auto-detects and corrects flipped `Swap L/R` handedness when both hands are visible.
- Fallback tools are also available: **`2-Click Fit (Q → P)`**, **`Tap 4 Keys (Auto)`**, **`Click 4 Corners`**, drag inside the grid to move, scroll wheel to scale, and **`W / H / Tilt`** steppers.

---

## New Features (V2 Ready)

### 1. Accuracy Heatmap Keyboard (Green / Yellow / Red)
- Persistent per-key and per-finger accuracy tracking stored in `localStorage` **and** synced to `user-stats.json` (gitignored) via `GET/POST/DELETE /api/stats`.
- Toggle **`Accuracy Heatmap`** vs **`Finger Zones`** directly above the on-screen keyboard:
  - **Green (`Good`):** `≥ 85%` verified correct finger
  - **Yellow (Practise)** `60–84%`
  - **Red (Focus)** `< 60%`
- Hover or click any keycap to inspect exact counts, the most common wrong finger used, and jump straight to **`Train "<Key>" Articles`**.
- The keyboard follows the current language by default. Choose **English**, **中文 / IME** or **All languages** to change the display. Space uses a shared thumb score. Older saves may lack the per-language breakdown of alternate fingers.
- Export and reset cover all languages. On sync, each key and language keeps the larger saved sample, with a timestamp tie-breaker. This avoids double-counting a backup loaded twice. Separate histories can overlap, so the result is a conservative estimate.

### 2. Open-Source Article Library & Weak-Key Recommender
- Includes **30 curated Public Domain (Project Gutenberg) & CC0 English passages** in [data/articles.json](data/articles.json), with strong coverage across tricky keys (`C`, `P`, `B`, `Q`, `Z`, `Y`, `V`, `K`, `X`, `J`, `W`, `G`, `M`, `N`).
- **Auto: My Weak Keys** uses English camera decisions. Repeated mistakes and keys with few samples have separate 75% and 25% budgets. Recent practice influences the ranking alongside lifetime counts. Passages receive more credit when target keys occur repeatedly, up to eight opportunities per key. Reranking runs between passages, keeping the active selection stable.
- Filter manually by any single key (**`Focus: A`–`Z`**), fetch random summaries via **`+ Wikipedia`** (CC BY-SA 4.0), or paste any custom article via **`+ Paste`**.

### 3. Chinese / IME Mode & `"Improve Training V2 Project"` Integration
Switch to **`Chinese / IME`** to use the embedded Cangjie V2 or expand **自由中文輸入** for native OS Chinese input (Cangjie, Pinyin, Zhuyin, etc.). Physical `KeyboardEvent.code` events, including Windows `Process`/229 composition presses, reach the camera/timing analyzer without preventing native candidate selection or Backspace. Latin modes ignore composition events. Verified physical finger verdicts are tagged with `sessionType: "zh"`, separately from English (`"en"`) stats. Free typing does not grade Chinese text.

Regression tests cover native candidate controls, Latin-mode isolation, iframe event forwarding, parent-clock timestamps, exclusion of notes/disabled fields, and V2 final-character/duplicate-event validation. Browser verification confirmed the embedded page loads and forwards a physical press without advancing an uncommitted V2 answer. These checks do not establish accuracy for every physical camera or every Windows IME version; check your own setup with the guided finger test.

**Three integration options for `"Improve Training V2 Project"`:**
1. **REST API (CORS enabled on localhost):**
   - `GET http://localhost:8765/api/stats` — read full persistent per-key stats (`{ version, updatedAt, byKey }`).
   - `POST http://localhost:8765/api/stats` — update stats.
   - `DELETE http://localhost:8765/api/stats` — reset stats.
2. **Iframe Embed Mode:**
   - Embed `http://localhost:8765/?embed=1&mode=ime` (hides top header and opens directly in Chinese/IME capture mode).
   - Listen for `window.addEventListener('message', e => ...)` with `{ type: 'fingersense:keypress', data }`, or request full stats via `iframe.contentWindow.postMessage({ type: 'fingersense:get-stats' }, '*')`.
3. **In-Page JavaScript Bridge (`window.FingerSenseBridge`):**
   - `getStats()`, `resetStats()`, `getMode()`, `subscribe(fn)`, `exportJSON()`.

### 4. Rolling 3-Minute Video Cache (for Astra 6.3 / Video Analysis)
In the Camera & Calibration panel, click **`Start 3m Cache`** (adjustable `1 / 2 / 3 / 5 min`) to keep a rolling **ping-pong double-buffered** `.webm` cache in browser memory (~27 MB max at 3 min / `1.2 Mbps`).
- **`With overlay` checked:** Records the key grid, fingertip dots, and a continuous `REC MM:SS.cc` session clock. The exported clip starts at `overlayStartMs` on this clock. The cache duration is an upper bound. After a slot rotates, the available history can be as short as half the selected duration.
- **`With overlay` unchecked:** Records clean rotated/zoomed camera video without overlays.
- Click **`Save Clip`** to preview inline, **automatically save** `clips/clip-<timestamp>.webm` and `clips/clip-<timestamp>.json` (gitignored) into the project folder with paths logged to `session-log.jsonl` (and listable via `GET /api/clips`), **plus** browser buttons to **`Download Video (.webm)`** and **`Download Astra Keylog (.json)`** containing `format: "fingersense-clip-v1"`, camera/calibration metadata, and every keypress with `relMs` / `relTime` relative to clip start.
- In files with `timestampBasis: "keydown"`, each graded press uses its keydown time. To find the expected camera frame in the clip, add the press's `cameraDelayMs` to `relMs`. Frame capture can vary slightly. The later feedback updates the same entry with `verdictDelayMs`. A grade still pending at export is marked unknown. Chinese character events retain their commit or skip time. Older exports used the verdict time, which includes the feedback wait.
- **English letters/words only:** The number row (`1–0`) is excluded from `KEYS`, the heatmap, camera grid, and cleaned external articles so numbers and IME candidate keys never interfere with finger grading.

---

## Architecture & File Map

| File | Responsibility |
| --- | --- |
| [video-cache.js](video-cache.js) | Ping-pong double-buffered `MediaRecorder` rolling cache (`.webm` + frame-aligned keypress timestamps for Astra 6.3). |
| [index.html](index.html) | App layout, camera/calibration panel, typing trainer, article picker, Chinese/IME panel, accuracy heatmap keyboard, modals. |
| [styles.css](styles.css) | Dark-mode UI styling, responsive 2-column workspace, heatmap tiers (green/yellow/red), embed mode, and calibration overlays. |
| [app.js](app.js) | Main controller: camera loop, canvas overlays, calibration wizards, typing modes, stats sync, article recommendations, IME capture, and bridge wiring. |
| [stats-store.js](stats-store.js) | Pure per-key & per-finger accuracy store (`classifyAccuracy`, `recordKeyResult`, `computeFingerStats`, `getWeakKeys`, `mergeStats`). |
| [article-matcher.js](article-matcher.js) | Pure text cleaner, character-frequency analyzer, and weak-key article recommender. |
| [fingersense-bridge.js](fingersense-bridge.js) | `window.FingerSenseBridge` & iframe `postMessage` SDK for `"Improve Training V2 Project"`. |
| [data/articles.json](data/articles.json) | 30 curated Public Domain (Project Gutenberg) & CC0 English practice passages. |
| [hand-tracker.js](hand-tracker.js) | MediaPipe loader (GPU→CPU fallback), oriented canvas, unique video-frame processing, hand identity tracking, and bounded 4-second tracking cache. |
| [camera-sync.js](camera-sync.js) | Reach timing, robust delay estimates and two-pass guided checks. |
| [camera-diagnostics.js](camera-diagnostics.js) | Pure setup hints from hand visibility, calibration, tracking rate, and frame age. |
| [homography.js](homography.js) | Pure 2D planar homography solver, square-keycap builder, pixel-space transforms, and home-row auto-fitter. |
| [keyboard-map.js](keyboard-map.js) | 10-finger metadata, physical ANSI QWERTY coordinates, calibration anchors, practice modes, and pure `evaluateFingerMatch`. |
| [timing-analyzer.js](timing-analyzer.js) | Pure `TimingAnalyzer` class (overlap warnings, Shift rule, adaptive median IKI baseline, repeated pause feedback) and `fusePredictions`. |
| [server.mjs](server.mjs) | Zero-dependency HTTP server on port `8765` with CORS-enabled `/api/stats`, `/api/log`, and `/api/log/clear`. |

---

## Check finger accuracy

Start the camera and check the grid with both hands visible. Click **Check finger accuracy** and follow the finger named for each tap, even when it differs from the usual assignment. Return to home row between taps. Choose **P / Y / C**, **U / L / P** or **I / K / M** in **Console**. Each pass repeats six key and finger combinations. Use English input for this check, including when opening it from Chinese mode. Press Escape to stop. Restart if you used a different finger by accident.

Run `node check-session.mjs` to summarize practice coverage and the latest check in the local log. The check assumes you followed the prompts. It compares 0–300 ms in 20 ms steps on the first six taps and suggests a delay only if it improves the repeat too. Confirm any suggestion with another run. Guided taps stay out of practice scores.

For a read-only comparison across local logs, pass each file as a separate argument.

```bash
node check-session.mjs session-log.jsonl "path/to/other/session-log.jsonl"
```

The report skips duplicate timestamped rows, counts unreadable records and groups unlabelled history separately. It replays inter-key intervals only. Older logs lack key releases and full fingertip trajectories, so they cannot verify actual finger identity or reproduce every timing warning. Clip events overlap the session log and should not be added to its totals.

## Verification

Run the regression suite (no dependencies):
```bash
npm test
```

Syntax check all modules:
```bash
node --check keyboard-map.js
node --check homography.js
node --check timing-analyzer.js
node --check hand-tracker.js
node --check camera-diagnostics.js
node --check app.js
node --check server.mjs
```

Pure ES modules (`homography.js`, `keyboard-map.js`, `timing-analyzer.js`) have zero DOM dependencies and can be imported directly in Node.js for unit tests.

---

## Measuring a setup

Use the console and the guided checks to compare tracking rate, alignment, unverified presses and delay with the current device. Camera position and lighting can change the results across sessions.

---

## Notes for Collaborators / Other AI Models
- Keep `homography.js`, `keyboard-map.js`, and `timing-analyzer.js` pure (no DOM/browser globals) so logic remains directly testable in Node.
- Static assets are served with `Cache-Control: no-cache` by `server.mjs`; browser edits show up on refresh.
- MediaPipe assets load from jsDelivr CDN (`@mediapipe/tasks-vision@latest`) and Google Cloud Storage (`hand_landmarker.task`), running 100% locally in the browser with no backend upload.

### Chinese character and finger records

Use the embedded Chinese / IME trainer with a calibrated camera. Each physical key evaluation now includes the Chinese run ID, target character and character index captured at keydown. Character completion or skip records include elapsed seconds and correction count. These records are saved in the private local session log. Saving a video clip also includes these character events and key context in its synchronized JSON. The shared run ID and index allow analysis of slow characters alongside wrong-finger and unverified presses, including delayed camera evaluations after a character advances. Standalone V2 has no host camera connection. Earlier logs do not contain this character context.

### Chinese practice layout

Chinese mode gives more width to the exercise. The target character and sentence sit beside a left-aligned input with space below for native IME candidates. Embedded V2 hides its duplicate heading and grows with its content. Input help is collapsed above the exercise and Clear Free Input sits inside the free typing section. Windows controls the candidate window placement, so overlap can still occur with some window sizes or IME settings.

Finger accuracy checks and the detailed last-key prediction now appear inside Console, which starts collapsed. Open Console from the top bar to inspect or run a guided check. Logging and finger tracking continue while Console is hidden.

Use **Hide Camera Panel** to collapse camera controls and preview while continuing tracking, video caching and key logging. The exercise expands to the available width. **Show Camera Panel** restores calibration controls. The collapsed preference is saved in this browser.

Chinese result cards now show camera finger status per character. Wrong-finger text names the physical key, observed finger and expected finger. Unverified presses and absent camera data remain explicitly unconfirmed. Late camera results update the matching card using the round ID and character index. Card background colors continue to represent typing time. Finger summaries are available for new embedded rounds in the current page session; older result records do not include them.

Click a character to inspect its physical key order, camera estimates, and gaps of at least two seconds. Extra key groups are observations because the native IME may consume multiple attempts or alternative codes. Copied reports include a summary and suspected mismatches. Full captured sequences require opting in for the current round. Camera-off, pending and unverified presses are shown separately.

The weak-character drill prioritises skips and corrected commits, then suspected finger mismatches and slow characters. Chinese article suggestions use per-attempt history and exclude the last completed passage when another matching passage is available.
