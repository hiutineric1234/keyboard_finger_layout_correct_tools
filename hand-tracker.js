/**
 * Browser webcam manager + MediaPipe HandLandmarker wrapper.
 * Tracks up to 2 hands (10 fingertips), applies camera orientation transforms,
 * maps fingertips into calibrated QWERTY keyboard-unit coordinates, and keeps
 * a rolling buffer for keystroke finger prediction.
 */

import { applyHomography } from './homography.js';
import { HAND_TIP_MAP, evaluateFingerMatch } from './keyboard-map.js';

const MP_BUNDLE_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/vision_bundle.mjs';
const MP_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const MP_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class HandTracker {
  constructor() {
    this.handLandmarker = null;
    this.delegate = null;
    this.isModelLoading = false;

    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;

    this.workCanvas = document.createElement('canvas');
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: false });

    this.stream = null;
    this.activeDeviceId = '';
    this.lastTimestamp = 0;

    this.mirrorX = false;
    this.rotation = 0; // 0 | 90 | 180 | 270 degrees clockwise
    this.zoom = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.swapHands = false;

    this.buffer = [];
    this.maxBufferFrames = 20;
    this.lastHands = [];
    this.lastValidHands = [];
    this.lastValidHandsTs = 0;
    this.fpsTimestamps = [];
    this.fps = 0;
    this.lastFrameSize = { width: 768, height: 432 };
  }

  get isRunning() {
    return Boolean(this.stream && this.stream.active);
  }

  async initModel(onStatus) {
    if (this.handLandmarker) return this.delegate;
    if (this.isModelLoading) return null;

    this.isModelLoading = true;
    try {
      onStatus?.('Loading MediaPipe vision library…');
      const { FilesetResolver, HandLandmarker } = await import(MP_BUNDLE_URL);
      const vision = await FilesetResolver.forVisionTasks(MP_WASM_URL);

      onStatus?.('Loading hand tracking model (GPU)…');
      try {
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MP_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.3,
          minHandPresenceConfidence: 0.3,
          minTrackingConfidence: 0.3,
        });
        this.delegate = 'GPU';
      } catch (gpuErr) {
        console.warn('MediaPipe GPU delegate failed, falling back to CPU:', gpuErr);
        onStatus?.('GPU unavailable, falling back to CPU model…');
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MP_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.3,
          minHandPresenceConfidence: 0.3,
          minTrackingConfidence: 0.3,
        });
        this.delegate = 'CPU';
      }

      onStatus?.(`Hand model ready (${this.delegate})`);
      return this.delegate;
    } finally {
      this.isModelLoading = false;
    }
  }

  async listVideoDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, index) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${index + 1}`,
      }));
  }

  async startCamera(deviceId) {
    this.stopCamera();

    const constraints = {
      audio: false,
      video: deviceId
        ? {
            deviceId: { exact: deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.stream = stream;
    this.video.srcObject = stream;

    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = (err) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        this.video.removeEventListener('loadedmetadata', onLoaded);
        this.video.removeEventListener('error', onError);
      };
      this.video.addEventListener('loadedmetadata', onLoaded);
      this.video.addEventListener('error', onError);
    });

    await this.video.play();

    const track = stream.getVideoTracks()[0];
    this.activeDeviceId = track?.getSettings?.().deviceId || deviceId || '';

    // Re-enumerate now that permission is granted so friendly labels appear
    // (e.g. "Iriun Webcam", "Camo", "EpocCam").
    const devices = await this.listVideoDevices();
    this.buffer = [];
    this.lastHands = [];
    this.lastValidHands = [];
    this.lastValidHandsTs = 0;
    this.fpsTimestamps = [];
    this.fps = 0;
    return devices;
  }

  stopCamera() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.video.srcObject = null;
    this.buffer = [];
    this.lastHands = [];
    this.lastValidHands = [];
    this.lastValidHandsTs = 0;
    this.fpsTimestamps = [];
    this.fps = 0;
  }

  setOrientation({ mirrorX, rotation, swapHands, zoom, panX, panY }) {
    if (typeof mirrorX === 'boolean') this.mirrorX = mirrorX;
    if (Number.isFinite(rotation)) this.rotation = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
    if (typeof swapHands === 'boolean') this.swapHands = swapHands;
    if (Number.isFinite(zoom)) this.zoom = Math.max(1, Math.min(3, zoom));
    if (Number.isFinite(panX)) this.panX = Math.max(-0.5, Math.min(0.5, panX));
    if (Number.isFinite(panY)) this.panY = Math.max(-0.5, Math.min(0.5, panY));
  }

  /**
   * Draw the current oriented/zoomed/panned video frame into `workCanvas` (always landscape),
   * run hand detection, map fingertips via `invHomography`, and update the rolling buffer.
   */
  processFrame(invHomography) {
    if (!this.isRunning || this.video.readyState < 2 || this.video.videoWidth === 0) {
      return null;
    }

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const baseW = Math.max(vw, vh);
    const baseH = Math.min(vw, vh);
    const capScale = Math.min(1, 768 / baseW, 432 / baseH);
    const outW = Math.round(baseW * capScale);
    const outH = Math.round(baseH * capScale);
    if (this.workCanvas.width !== outW || this.workCanvas.height !== outH) {
      this.workCanvas.width = outW;
      this.workCanvas.height = outH;
    }
    this.lastFrameSize = { width: outW, height: outH };

    const ctx = this.workCtx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, outW, outH);

    // Match the exact framing of the full-resolution landscape canvas at zoom=1.0
    const fitScale = outW / baseW;
    ctx.translate(outW / 2 + this.panX * outW, outH / 2 + this.panY * outH);
    ctx.scale(
      (this.mirrorX ? -this.zoom : this.zoom) * fitScale,
      this.zoom * fitScale
    );
    ctx.rotate((this.rotation * Math.PI) / 180);
    ctx.drawImage(this.video, -vw / 2, -vh / 2, vw, vh);
    ctx.restore();

    const now = performance.now();
    this.fpsTimestamps.push(now);
    while (this.fpsTimestamps.length > 0 && now - this.fpsTimestamps[0] > 1000) {
      this.fpsTimestamps.shift();
    }
    this.fps = this.fpsTimestamps.length;

    let hands = [];
    if (this.handLandmarker) {
      const monotonicTs = Math.max(now, this.lastTimestamp + 1);
      this.lastTimestamp = monotonicTs;

      try {
        const result = this.handLandmarker.detectForVideo(this.workCanvas, monotonicTs);
        hands = this._extractHands(result, invHomography);
      } catch (err) {
        console.warn('Hand detection error on frame:', err);
      }
    }

    if (hands.length > 0) {
      this.lastValidHands = hands;
      this.lastValidHandsTs = now;
    } else if (this.lastValidHands.length > 0 && now - this.lastValidHandsTs <= 250) {
      hands = this.lastValidHands;
    }

    this.lastHands = hands;
    this.buffer.push({ ts: now, hands });
    if (this.buffer.length > this.maxBufferFrames) {
      this.buffer.shift();
    }

    return {
      canvas: this.workCanvas,
      width: outW,
      height: outH,
      hands,
      fps: this.fps,
    };
  }

  _extractHands(result, invHomography) {
    if (!result || !Array.isArray(result.landmarks)) return [];

    // Pre-assign handedness. When 2 hands are detected on an overhead keyboard view,
    // sort by wrist X so MediaPipe can never duplicate both as Left or both as Right.
    const count = result.landmarks.length;
    const assignedHands = new Array(count);

    if (count === 2 && result.landmarks[0]?.length >= 21 && result.landmarks[1]?.length >= 21) {
      const wx0 = result.landmarks[0][0]?.x ?? 0.5;
      const wx1 = result.landmarks[1][0]?.x ?? 0.5;
      const leftIdx = wx0 <= wx1 ? 0 : 1;
      const rightIdx = 1 - leftIdx;
      assignedHands[leftIdx] = this.swapHands ? 'Right' : 'Left';
      assignedHands[rightIdx] = this.swapHands ? 'Left' : 'Right';
    } else {
      for (let i = 0; i < count; i++) {
        const rawHandInfo =
          result.handednesses?.[i]?.[0] || result.handedness?.[i]?.[0] || null;
        const rawName = rawHandInfo?.categoryName === 'Left' ? 'Left' : 'Right';
        assignedHands[i] = this.swapHands ? (rawName === 'Left' ? 'Right' : 'Left') : rawName;
      }
    }

    const extracted = [];
    for (let i = 0; i < count; i++) {
      const landmarks = result.landmarks[i];
      if (!landmarks || landmarks.length < 21) continue;

      const rawHandInfo =
        result.handednesses?.[i]?.[0] || result.handedness?.[i]?.[0] || null;
      const hand = assignedHands[i];

      const tips = {};
      const tipDefs = HAND_TIP_MAP[hand];
      for (const def of tipDefs) {
        const lm = landmarks[def.tipIndex];
        if (!lm) continue;
        let kx = null;
        let ky = null;
        if (invHomography) {
          const mapped = applyHomography(invHomography, { x: lm.x, y: lm.y });
          if (mapped) {
            kx = mapped.x;
            ky = mapped.y;
          }
        }
        tips[def.id] = {
          nx: lm.x,
          ny: lm.y,
          kx,
          ky,
        };
      }

      extracted.push({
        hand,
        score: rawHandInfo?.score ?? 0,
        landmarks,
        tips,
        wrist: landmarks[0],
      });
    }

    return extracted;
  }

  predictFingerForKey(code) {
    return evaluateFingerMatch(code, this.buffer);
  }

  /**
   * Evaluate which finger pressed `code` using all buffered frames within
   * [startTs, endTs]. Falls back to the latest non-empty frame within 300ms
   * if the window contains only empty frames (e.g. brief motion blur).
   */
  predictFingerInWindow(code, startTs, endTs) {
    const windowFrames = this.buffer.filter(
      (f) => f.ts >= startTs && f.ts <= endTs && Array.isArray(f.hands) && f.hands.length > 0
    );

    if (windowFrames.length > 0) {
      return evaluateFingerMatch(code, windowFrames, { useAllFrames: true });
    }

    const fallback = [...this.buffer]
      .reverse()
      .find((f) => endTs - f.ts <= 300 && Array.isArray(f.hands) && f.hands.length > 0);

    if (fallback) {
      return evaluateFingerMatch(code, [fallback], { useAllFrames: true });
    }

    return evaluateFingerMatch(code, []);
  }

  /**
   * Return normalized { x, y } of the pointing index fingertip for guided
   * Tap-4-Keys calibration. Prefers L-Index for left anchors (Q, Z) and
   * R-Index for right anchors (P, /) when both hands are visible; falls back
   * to the single visible hand's index tip.
   */
  getCalibrationFingertip(anchorCode) {
    if (!Array.isArray(this.lastHands) || this.lastHands.length === 0) {
      return null;
    }

    const preferLeft = anchorCode === 'KeyQ' || anchorCode === 'KeyZ';
    const preferredTipId = preferLeft ? 'L-Index' : 'R-Index';
    const fallbackTipId = preferLeft ? 'R-Index' : 'L-Index';

    for (const hand of this.lastHands) {
      const tip = hand.tips?.[preferredTipId];
      if (tip && Number.isFinite(tip.nx) && Number.isFinite(tip.ny)) {
        return { x: tip.nx, y: tip.ny, fingerId: preferredTipId };
      }
    }

    for (const hand of this.lastHands) {
      const tip = hand.tips?.[fallbackTipId];
      if (tip && Number.isFinite(tip.nx) && Number.isFinite(tip.ny)) {
        return { x: tip.nx, y: tip.ny, fingerId: fallbackTipId };
      }
    }

    return null;
  }
}
