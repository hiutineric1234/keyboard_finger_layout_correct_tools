# FingerSense — Hybrid Camera + Keystroke Timing Typing Trainer

A zero-build, browser-based typing trainer that helps break wrong-finger typing habits by fusing **two independent signals**:

1. **Webcam Hand Tracking (MediaPipe `HandLandmarker`)** — Tracks all 10 fingertips directly over your physical keyboard, mapped via a 2D homography calibration grid.
2. **Keystroke Timing & Overlap Analysis** — `keydown`/`keyup` checks (overlap warnings, `ShiftLeft`/`ShiftRight` opposite-hand rule, adaptive median inter-key delay baseline, slow finger-hop prediction, and single-anchor hold drills). Overlap alone does not prove which finger was used.

---

## Quick Start

Requires **Node.js** (zero npm dependencies needed).

```bash
npm start
```

Open **http://localhost:8765** in Chrome or Edge. If that port is busy, use the next available port (8766–8770).

### 倉頡逐字練習 V2

Click **倉頡逐字練習 V2** in the header, or open **http://localhost:8765/training-v2/index.html** (use the server's actual port).

The complete existing trainer is now included in `training-v2/`: per-character timing, Windows IME final-character validation, skip, CJ3/CJ5 offline lookup, personal notes, history, rankings, completion effects, and JSON backup/import. The header links back to FingerSense. This is a separate practice page; camera finger scoring remains on the FingerSense page and is not applied to Cangjie results.

To move existing records, export a JSON backup from the old V2 page, then import it under **資料備份與匯入** on the new page. Records are browser-local; file URLs, HTTP origins, browsers, and different ports may have separate storage. Keep the old page until the imported records are confirmed. Backup files contain personal practice records and should not be committed to this repository.

The original V2 files are retained at their old location. Future changes to the migrated trainer belong in this repository's `training-v2/` directory. Its IME regression checks run as part of `npm test`.

### Recognition and the one-second cache

- The physical key is read immediately from `KeyboardEvent.code`. The camera estimates the finger; it does not read letters or words from video.
- **Finger feedback wait** defaults to **300 ms** (adjustable 150–2000 ms). A local memory cache keeps up to four seconds / 300 tracking snapshots. After the wait, each press is scored using snapshots around its original timestamp, not where your fingers rest later. Raw video is not recorded or saved.
- **Camera delay** defaults to **120 ms** and shifts the expected video timestamp to match a delayed phone/webcam feed. Start near 0 ms for a local webcam, or click **Auto-Sync** after 5+ presses to set it from your measured fingertip arrival offset. Waiting longer and aligning video delay are separate controls.
- Only independent camera frames count. Matching uses a weighted median, agreement across at least two frames, proximity, and separation from competing fingers. Unclear matches stay **unverified** and do not reduce finger accuracy or add wrong-finger habits. Confidence is a heuristic score, not a calibrated probability.
- Neighboring keystrokes split their frame windows at the midpoint, so a later reach cannot win an earlier press. At very high typing speeds or low frame rates, some presses will remain unverified.
- Old poses are not reused after detection drops. A view/grid change clears the tracking cache. Show both hands initially to establish left/right identity; a briefly obscured hand can retain its identity by wrist position.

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

## Architecture & File Map

| File | Responsibility |
| --- | --- |
| [index.html](index.html) | App layout, camera/calibration panel, typing trainer, dual-signal feedback banner, anchor drill bar, habits tracker, and iPad setup modal. |
| [styles.css](styles.css) | Dark-mode UI styling, responsive 2-column workspace, keycap legend colors, and calibration overlays. |
| [app.js](app.js) | Main controller: camera loop, canvas overlays, calibration wizards, direct grid manipulation, typing modes, sensor fusion UI, and `localStorage` persistence. |
| [hand-tracker.js](hand-tracker.js) | MediaPipe loader (GPU→CPU fallback), oriented canvas, unique video-frame processing, hand identity tracking, and a bounded four-second tracking cache. |
| [camera-diagnostics.js](camera-diagnostics.js) | Pure setup hints from hand visibility, calibration, tracking rate, and frame age. |
| [homography.js](homography.js) | Pure 2D planar homography solver (`computeHomography`, `invert3x3`, `applyHomography`), square-keycap builder (`buildSquareCornersFromQP`), pixel-space transforms (`transformCorners`), and home-row auto-fitter (`fitCornersFromHomeRow`). |
| [keyboard-map.js](keyboard-map.js) | 10-finger metadata, physical ANSI QWERTY coordinates, calibration anchors, practice drills (`PRACTICE_MODES`, `ANCHOR_DRILLS`), and pure `evaluateFingerMatch`. |
| [timing-analyzer.js](timing-analyzer.js) | Pure `TimingAnalyzer` class (overlap warnings, Shift rule, adaptive median IKI baseline, slow-hop & fast-same-finger alerts, bigram delay tracker) and `fusePredictions`. |
| [server.mjs](server.mjs) | Zero-dependency static HTTP server on port `8765` (with automatic port fallback) plus `POST /api/log` and `POST /api/log/clear` writing `session-log.jsonl`. |

---

## Check finger accuracy

Start the camera and check the grid with both hands visible. Click **Check finger accuracy** and follow the finger named for each tap, even when it differs from the usual assignment. Return to home row between taps. The two passes repeat six combinations on P, Y and C. Press Escape to stop. Restart if you used a different finger by accident.

Run `node check-session.mjs` to summarize practice coverage and the latest check in the local log. The check assumes you followed the prompts. It compares 0–300 ms in 20 ms steps on the first six taps and suggests a delay only if it improves the repeat too. Confirm any suggestion with another run. Guided taps stay out of practice scores.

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

## Measured Setup Baseline & Vision Handoff Notes

From real iPad (Iriun) testing logged in `session-log.jsonl` (gitignored):
- **Typing speed:** `~70 WPM` (median IKI `172 ms`, fastest bursts `61 ms`).
- **Tracking health:** `30–31` real tracking fps at `640×360` inference canvas (`3–5` valid frames per keypress window at `Zoom 1.5×`, both hands visible).
- **Measured alignment & latency:** Median fingertip distance `0.12` keycap widths; median peak arrival offset **`+128 ms`** (range `-49 ms` to `+646 ms` depending on reach/speed).
- **Main remaining vision opportunities (for Astra 6.3 / next pass):**
  1. **Velocity / dip-peak weighting:** Prefer the fingertip moving toward the pressed key rather than a resting neighbor.
  2. **Per-key parallax offset learning:** Compensate systematic camera-angle bias on outer rows (`1–0`, `Z–/`).
  3. **Web Worker / OffscreenCanvas inference:** Move MediaPipe `detectForVideo` off the main UI thread.
  4. **Adaptive windowing:** Dynamically narrow/widen `CAM_WINDOW_MS` using live `fps` and measured `bestArrival` spread.

---

## Notes for Collaborators / Other AI Models
- Keep `homography.js`, `keyboard-map.js`, and `timing-analyzer.js` pure (no DOM/browser globals) so logic remains directly testable in Node.
- Static assets are served with `Cache-Control: no-cache` by `server.mjs`; browser edits show up on refresh.
- MediaPipe assets load from jsDelivr CDN (`@mediapipe/tasks-vision@latest`) and Google Cloud Storage (`hand_landmarker.task`), running 100% locally in the browser with no backend upload.
