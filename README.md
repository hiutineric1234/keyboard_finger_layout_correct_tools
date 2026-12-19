# FingerSense — Hybrid Camera + Keystroke Timing Typing Trainer

A zero-build, browser-based typing trainer that helps break wrong-finger typing habits by fusing **two independent signals**:

1. **Webcam Hand Tracking (MediaPipe `HandLandmarker`)** — Tracks all 10 fingertips directly over your physical keyboard, mapped via a 2D homography calibration grid.
2. **Keystroke Timing & Overlap Analysis** — Pure `keydown`/`keyup` physics checks (same-finger overlap proofs, `ShiftLeft`/`ShiftRight` opposite-hand rule, adaptive median inter-key delay baseline, slow finger-hop prediction, and single-anchor hold drills).

---

## Quick Start

Requires **Node.js** (zero npm dependencies needed).

```bash
npm start
```

Open **http://localhost:8765** in Chrome or Edge.

### Using an iPad as Your Camera (Windows)
1. Install **Iriun Webcam**, **Camo**, or **EpocCam** on both your iPad and Windows PC.
2. Connect via USB (lowest latency) or Wi-Fi and start the app on both devices.
3. Click **Start Camera**, allow permission, click **↻**, and select `Iriun Webcam` / `Camo`.
4. Position the iPad **30–45 cm above** the keyboard looking down at **45°–75°**.
5. Use **Rotate** (`0°/90°/180°/270°`) and **Zoom** until your keyboard runs horizontally across the frame.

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
| [hand-tracker.js](hand-tracker.js) | MediaPipe `HandLandmarker` loader (jsDelivr CDN, GPU→CPU fallback), orientation/zoom/pan offscreen canvas, fingertip mapping, and rolling 3-frame buffer. |
| [homography.js](homography.js) | Pure 2D planar homography solver (`computeHomography`, `invert3x3`, `applyHomography`), square-keycap builder (`buildSquareCornersFromQP`), pixel-space transforms (`transformCorners`), and home-row auto-fitter (`fitCornersFromHomeRow`). |
| [keyboard-map.js](keyboard-map.js) | 10-finger metadata, physical ANSI QWERTY coordinates, calibration anchors, practice drills (`PRACTICE_MODES`, `ANCHOR_DRILLS`), and pure `evaluateFingerMatch`. |
| [timing-analyzer.js](timing-analyzer.js) | Pure `TimingAnalyzer` class (overlap proof, Shift rule, adaptive median IKI baseline, slow-hop & fast-same-finger alerts, bigram delay tracker) and `fusePredictions`. |
| [server.mjs](server.mjs) | Zero-dependency static HTTP server on port `8765` (with automatic port fallback). |

---

## Verification

Syntax check all modules:
```bash
node --check keyboard-map.js
node --check homography.js
node --check timing-analyzer.js
node --check hand-tracker.js
node --check app.js
node --check server.mjs
```

Pure ES modules (`homography.js`, `keyboard-map.js`, `timing-analyzer.js`) have zero DOM dependencies and can be imported directly in Node.js for unit tests.

---

## Notes for Collaborators / Other AI Models
- Keep `homography.js`, `keyboard-map.js`, and `timing-analyzer.js` pure (no DOM/browser globals) so logic remains directly testable in Node.
- Static assets are served with `Cache-Control: no-cache` by `server.mjs`; browser edits show up on refresh.
- MediaPipe assets load from jsDelivr CDN (`@mediapipe/tasks-vision@latest`) and Google Cloud Storage (`hand_landmarker.task`), running 100% locally in the browser with no backend upload.
