import { fitKeyboard } from './keyboard-fit.js';
import {
  ANCHOR_DRILLS,
  CALIBRATION_ANCHORS,
  CHAR_TO_CODE,
  FINGERS,
  FINGER_ORDER,
  KEY_ROWS,
  KEYS,
  PRACTICE_MODES,
} from './keyboard-map.js';
import { TimingAnalyzer, fusePredictions } from './timing-analyzer.js';
import { measureReachDelay, suggestedDelayMs, compareTrials } from './camera-sync.js';
import {
  applyHomography,
  buildSquareCornersFromQP,
  computeHomography,
  fitCornersFromHomeRow,
  invert3x3,
  transformCorners,
} from './homography.js';
import { HAND_CONNECTIONS, HandTracker } from './hand-tracker.js';
import { cameraGuidance } from './camera-diagnostics.js';
import {
  computeFingerStats,
  createEmptyStats,
  getKeySummary,
  getRecommendedKeyTargets,
  getSessionTotals,
  mergeStats,
  normalizeStats,
  recordKeyResult,
} from './stats-store.js';
import {
  buildPersonalizedSearchQueries,
  cleanExternalText,
  groupPromptWordIndices,
  indexArticles,
  isCleanEnglishProse,
  parseDoajSearchResults,
  parseWikipediaSearchPages,
  recommendArticles,
  selectBestOnlineCandidates,
  stripPromptSymbols,
} from './article-matcher.js';
import { initBridge } from './fingersense-bridge.js';
import { VideoCacheRecorder, formatRelTime } from './video-cache.js';

const STORAGE_KEY_CALIB = 'fingersense.calibration.v1';
const STORAGE_KEY_SETTINGS = 'fingersense.settings.v1';
const STORAGE_KEY_STATS = 'fingersense.lifetime-stats.v1';
const STORAGE_KEY_CUSTOM_ARTICLES = 'fingersense.custom-articles.v1';
const CAM_WINDOW_MS = 70;

// True 4.5:1 ANSI Q->P / Z->/ proportions for a 16:9 canvas
const DEFAULT_CORNERS = buildSquareCornersFromQP(
  { x: 0.14, y: 0.36 },
  { x: 0.74, y: 0.36 },
  16,
  9
);

const ANCHOR_DST = CALIBRATION_ANCHORS.map((a) => ({ x: a.kx, y: a.ky }));

// DOM refs
const els = {
  metricWpm: document.getElementById('metricWpm'),
  metricKeyAcc: document.getElementById('metricKeyAcc'),
  metricFingerAcc: document.getElementById('metricFingerAcc'),
  metricDelay: document.getElementById('metricDelay'),

  trackerStatus: document.getElementById('trackerStatus'),
  cameraSelect: document.getElementById('cameraSelect'),
  refreshCamerasBtn: document.getElementById('refreshCamerasBtn'),
  toggleCameraBtn: document.getElementById('toggleCameraBtn'),

  rotateBtn: document.getElementById('rotateBtn'),
  toggleMirror: document.getElementById('toggleMirror'),
  toggleSwapHands: document.getElementById('toggleSwapHands'),
  toggleShowGrid: document.getElementById('toggleShowGrid'),
  zoomSlider: document.getElementById('zoomSlider'),
  zoomValue: document.getElementById('zoomValue'),
  resetViewBtn: document.getElementById('resetViewBtn'),
  toggleVideoCacheBtn: document.getElementById('toggleVideoCacheBtn'),
  videoCacheMinutes: document.getElementById('videoCacheMinutes'),
  videoCacheOverlay: document.getElementById('videoCacheOverlay'),
  saveVideoClipBtn: document.getElementById('saveVideoClipBtn'),
  videoCacheStatus: document.getElementById('videoCacheStatus'),
  videoClipModal: document.getElementById('videoClipModal'),
  clipPreviewVideo: document.getElementById('clipPreviewVideo'),
  clipMeta: document.getElementById('clipMeta'),
  downloadClipVideoBtn: document.getElementById('downloadClipVideoBtn'),
  downloadClipEventsBtn: document.getElementById('downloadClipEventsBtn'),
  closeClipModalBtn: document.getElementById('closeClipModalBtn'),
  closeClipModalBtn2: document.getElementById('closeClipModalBtn2'),
  autoFitHandsBtn: document.getElementById('autoFitHandsBtn'),
  twoClickCalibBtn: document.getElementById('twoClickCalibBtn'),
  tapCalibBtn: document.getElementById('tapCalibBtn'),
  clickCalibBtn: document.getElementById('clickCalibBtn'),
  resetCornersBtn: document.getElementById('resetCornersBtn'),
  confirmGridBtn: document.getElementById('confirmGridBtn'),
  cameraDelay: document.getElementById('cameraDelay'),
  autoSyncDelayBtn: document.getElementById('autoSyncDelayBtn'),
  analysisWait: document.getElementById('analysisWait'),
  cameraGuidance: document.getElementById('cameraGuidance'),

  tuneWDown: document.getElementById('tuneWDown'),
  tuneWUp: document.getElementById('tuneWUp'),
  tuneHDown: document.getElementById('tuneHDown'),
  tuneHUp: document.getElementById('tuneHUp'),
  tuneTiltCCW: document.getElementById('tuneTiltCCW'),
  tuneTiltCW: document.getElementById('tuneTiltCW'),

  canvas: document.getElementById('cameraCanvas'),
  calibBanner: document.getElementById('calibBanner'),
  calibBannerText: document.getElementById('calibBannerText'),
  cancelCalibBtn: document.getElementById('cancelCalibBtn'),
  cameraPlaceholder: document.getElementById('cameraPlaceholder'),
  handsReadout: document.getElementById('handsReadout'),
  delegateReadout: document.getElementById('delegateReadout'),

  modePills: document.getElementById('modePills'),
  toggleLettersOnly: document.getElementById('toggleLettersOnly'),
  restartBtn: document.getElementById('restartBtn'),
  modeDescription: document.getElementById('modeDescription'),

  feedbackBanner: document.getElementById('feedbackBanner'),
  feedbackKey: document.getElementById('feedbackKey'),
  feedbackTitle: document.getElementById('feedbackTitle'),
  feedbackMeta: document.getElementById('feedbackMeta'),
  feedbackConfidence: document.getElementById('feedbackConfidence'),
  signalCamera: document.getElementById('signalCamera'),
  signalTiming: document.getElementById('signalTiming'),

  promptCard: document.getElementById('promptCard'),
  anchorBar: document.getElementById('anchorBar'),
  anchorInstruction: document.getElementById('anchorInstruction'),
  anchorStatusBadge: document.getElementById('anchorStatusBadge'),
  nextAnchorDrillBtn: document.getElementById('nextAnchorDrillBtn'),
  articleBar: document.getElementById('articleBar'),
  articleFocusSelect: document.getElementById('articleFocusSelect'),
  articleSelect: document.getElementById('articleSelect'),
  nextArticleBtn: document.getElementById('nextArticleBtn'),
  articleSearchInput: document.getElementById('articleSearchInput'),
  fetchWikiBtn: document.getElementById('fetchWikiBtn'),
  openPasteArticleBtn: document.getElementById('openPasteArticleBtn'),
  articleMeta: document.getElementById('articleMeta'),
  imePanel: document.getElementById('imePanel'),
  imeInput: document.getElementById('imeInput'),
  cangjieFrame: document.getElementById('cangjieFrame'),
  imeStatusBadge: document.getElementById('imeStatusBadge'),
  clearImeBtn: document.getElementById('clearImeBtn'),
  imeSessionSummary: document.getElementById('imeSessionSummary'),
  promptText: document.getElementById('promptText'),

  kbViewHeatmap: document.getElementById('kbViewHeatmap'),
  kbViewZones: document.getElementById('kbViewZones'),
  heatLegend: document.getElementById('heatLegend'),
  exportStatsBtn: document.getElementById('exportStatsBtn'),
  resetStatsBtn: document.getElementById('resetStatsBtn'),
  fingerLegend: document.getElementById('fingerLegend'),
  onscreenKeyboard: document.getElementById('onscreenKeyboard'),
  keyInspector: document.getElementById('keyInspector'),

  pasteArticleModal: document.getElementById('pasteArticleModal'),
  closePasteModalBtn: document.getElementById('closePasteModalBtn'),
  cancelPasteModalBtn: document.getElementById('cancelPasteModalBtn'),
  savePasteArticleBtn: document.getElementById('savePasteArticleBtn'),
  pasteArticleTitle: document.getElementById('pasteArticleTitle'),
  pasteArticleBody: document.getElementById('pasteArticleBody'),

  habitsTabs: document.getElementById('habitsTabs'),
  habitsList: document.getElementById('habitsList'),
  clearHabitsBtn: document.getElementById('clearHabitsBtn'),
  drillWeakBtn: document.getElementById('drillWeakBtn'),

  toggleConsoleBtn: document.getElementById('toggleConsoleBtn'),
  debugConsolePanel: document.getElementById('debugConsolePanel'),
  debugConsoleLog: document.getElementById('debugConsoleLog'),
  markGoodBtn: document.getElementById('markGoodBtn'),
  markBadBtn: document.getElementById('markBadBtn'),
  clearLogBtn: document.getElementById('clearLogBtn'),

  ipadModal: document.getElementById('ipadModal'),
  openIpadModalBtn: document.getElementById('openIpadModalBtn'),
  openIpadModalBtn2: document.getElementById('openIpadModalBtn2'),
  closeIpadModalBtn: document.getElementById('closeIpadModalBtn'),
  closeIpadModalBtn2: document.getElementById('closeIpadModalBtn2'),
};

const ctx = els.canvas.getContext('2d');
const tracker = new HandTracker();
const timing = new TimingAnalyzer();
const videoCache = new VideoCacheRecorder({ maxDurationMs: 180_000, nowFn: () => performance.now() });
let videoCacheStream = null;
let videoCacheUiTimer = null;
let lastClip = null;
let lastClipUrl = null;
let lastClipIncludeOverlay = true;

// State
const state = {
  corners: loadCorners(),
  settings: loadSettings(),
  H_keyToImg: null, // maps (kx, ky) -> normalized image (x, y)
  H_imgToKey: null, // maps normalized image (x, y) -> (kx, ky)
  calibrated: false, // verify saved alignment once per camera session/view
  hasSavedCalibration: hasSavedCorners(),
  lastKeyCameraTs: null,
  arrivalDeltas: [],

  dragIndex: -1,
  dragMode: null, // 'corner' | 'grid' | 'pan' | null
  dragStartNorm: null,
  dragStartCorners: null,
  dragStartPan: null,
  hoverIndex: -1,

  calibMode: null, // null | 'home-row' | 'two-click' | 'tap' | 'click'
  calibStep: 0,
  draftCorners: [],
  twoClickQ: null,

  hitRings: [], // { kx, ky, code, status, createdAt }
  keyEls: new Map(),
  anchorDrillIdx: 0,
  activeHabitsTab: 'fingers',
  kbView: 'heatmap', // 'heatmap' | 'zones'
  selectedKeyCode: null,
  lifetimeStats: loadLifetimeStats(),
  articles: [],
  customArticles: loadCustomArticles(),
  recommendedArticles: [],
  articleFocus: 'auto', // 'auto' | 'errors' | 'low-sample' | 'all' | 'a'..'z'
  selectedArticleId: null,
  completedArticleIds: new Set(),
  wikiSearchSeed: 0,
  imeComposing: false,
  promptGeneration: 0,
  pendingEvals: [],
  evalSeq: 0,
  lastEvalSeq: 0,

  mode: 'habits',
  promptIdx: 0,
  targetText: '',
  cursor: 0,
  currentCharErrored: false,
  erroredIndices: new Set(),
  creditedIndices: new Set(),
  results: [], // per-char in prompt mode OR tape items in sandbox
  startTime: null,

  totalTyped: 0,
  correctKeys: 0,
  cameraAttempts: 0,
  cameraMatches: 0,
  fingerEvaluated: 0,
  fingerCorrect: 0,

  activeShifts: new Set(),
  habitStats: new Map(), // code -> { wrongCount, wrongFingers: Map<fingerId, count> }
  lastFrameImage: null,
  rafId: null,
};

// Persistence helpers
function readSavedCorners() {
  try {
    const corners = JSON.parse(localStorage.getItem(STORAGE_KEY_CALIB));
    if (Array.isArray(corners) && corners.length === 4 &&
        corners.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) &&
          p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return corners;
  } catch { /* Invalid storage cannot confirm alignment. */ }
  return null;
}

function loadCorners() {
  return readSavedCorners() || DEFAULT_CORNERS.map(p => ({ ...p }));
}

// Restore coordinates for adjustment, but only reuse confirmation for that exact view.
function gridSignature(settings) {
  const {deviceId, rotation, mirrorX, swapHands, zoom, panX, panY} = settings;
  return JSON.stringify([deviceId, rotation, mirrorX, swapHands, zoom, panX, panY]);
}

function hasSavedCorners() {
  try {
    return Boolean(readSavedCorners()) &&
      localStorage.getItem(STORAGE_KEY_CALIB + '.view') === gridSignature(loadSettings());
  } catch { return false; }
}

function clearSyncSamples() {
  state.arrivalDeltas = [];
  state.lastKeyCameraTs = null;
  if (els.autoSyncDelayBtn) {
    els.autoSyncDelayBtn.disabled = true;
    els.autoSyncDelayBtn.textContent = 'Auto-Sync';
  }
}

function invalidateGrid() {
  if (state.calibMode) cancelCalibrationWizard();
  if (check) toggleCheck();
  clearSyncSamples();
  state.calibrated = false;
  state.hasSavedCalibration = false;
  try { localStorage.removeItem(STORAGE_KEY_CALIB + '.view'); } catch {}
  syncConfirmGridButton();
}

function syncConfirmGridButton() {
  const btn = els.confirmGridBtn;
  if (!btn) return;
  if (!tracker.isRunning) {
    if (btn.dataset) delete btn.dataset.confirmed;
    btn.textContent = 'Grid aligned';
    return;
  }
  if (btn.dataset) btn.dataset.confirmed = String(state.calibrated);
  btn.textContent = state.calibrated ? 'Grid Aligned ✓' : 'Confirm Grid!';
}

function saveCorners() {
  state.calibrated = Boolean(state.H_imgToKey);
  state.hasSavedCalibration = state.calibrated;
  syncConfirmGridButton();
  try {
    localStorage.removeItem(STORAGE_KEY_CALIB + '.view');
    localStorage.setItem(STORAGE_KEY_CALIB, JSON.stringify(state.corners));
    if (state.calibrated) localStorage.setItem(STORAGE_KEY_CALIB + '.view', gridSignature(state.settings));
  } catch {
    // ignore storage errors
  }
}

function loadSettings() {
  const defaults = {
    mirrorX: false,
    rotation: 0,
    zoom: 1.0,
    panX: 0,
    panY: 0,
    swapHands: false,
    showGrid: true,
    deviceId: '',
    cameraDelayMs: 120,
    analysisWaitMs: 300,
    lettersOnly: false,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const merged = { ...defaults, ...parsed };
    if (parsed.rotation === undefined && parsed.rotate180 === true) {
      merged.rotation = 180;
    }
    delete merged.rotate180;
    merged.rotation = ((Math.round((Number(merged.rotation) || 0) / 90) * 90) % 360 + 360) % 360;
    merged.zoom = Math.max(1, Math.min(3, Number(merged.zoom) || 1));
    merged.panX = Math.max(-0.45, Math.min(0.45, Number(merged.panX) || 0));
    merged.panY = Math.max(-0.45, Math.min(0.45, Number(merged.panY) || 0));
    merged.cameraDelayMs = Math.max(0, Math.min(1500, Number(merged.cameraDelayMs) || 0));
    merged.analysisWaitMs = Math.max(150, Math.min(2000, Number(merged.analysisWaitMs) || 300));
    merged.lettersOnly = Boolean(merged.lettersOnly);
    return merged;
  } catch {
    return defaults;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(state.settings));
  } catch {
    // ignore storage errors
  }
}

let sizePreview = null;
function clearSizePreview(message = '') {
  sizePreview = null;
  document.getElementById('applySize').hidden = true;
  document.getElementById('cancelSize').hidden = true;
  document.getElementById('sizeHint').textContent = message;
}

function initKeyboardSizing() {
  const hint = document.getElementById('sizeHint');
  document.getElementById('sizeKeyboard').onclick = (event) => {
    event.currentTarget.blur();
    clearSizePreview();
    if (!tracker.isRunning || tracker.video.readyState < 2 || !tracker.workCanvas.width) {
      hint.textContent = 'Start the camera and wait for a clear frame first.';
      return;
    }
    cancelCalibrationWizard();
    const {width, height} = tracker.workCanvas;
    const image = tracker.workCtx.getImageData(0, 0, width, height);
    const corners = fitKeyboard(image, state.corners);
    const H = corners && computeHomography(ANCHOR_DST, corners);
    if (!H) {
      hint.textContent = 'Key gaps unclear. Lift both hands, align Q and P with 2-Click Fit, then retry. Grid unchanged.';
      return;
    }
    sizePreview = { corners, H };
    document.getElementById('applySize').hidden = false;
    document.getElementById('cancelSize').hidden = false;
    hint.textContent = 'Check the white dots against the key centers. Apply Size saves the new grid.';
  };
  document.getElementById('cancelSize').onclick = () => clearSizePreview('Original grid kept.');
  document.getElementById('applySize').onclick = () => {
    if (!sizePreview || !tracker.isRunning) return;
    state.corners = sizePreview.corners;
    recomputeHomographies();
    saveCorners();
    hint.textContent = 'Keyboard size saved.';
  };
}

function recomputeHomographies() {
  if (sizePreview) clearSizePreview();
  tracker.resetTracking();
  clearSyncSamples();
  const imgToKey = computeHomography(state.corners, ANCHOR_DST);
  const keyToImg = imgToKey ? invert3x3(imgToKey) : null;
  state.H_imgToKey = imgToKey;
  state.H_keyToImg = keyToImg;
}

// View changes invalidate both cached positions and the confirmed key grid.
function applyTrackerOrientation(options, restoring = false) {
  if (sizePreview) clearSizePreview();
  const revision = tracker.revision;
  tracker.setOrientation(options);
  if (!restoring && tracker.revision !== revision) invalidateGrid();
}

// Status helper
function setStatus(text, kind = 'idle') {
  els.trackerStatus.textContent = text;
  els.trackerStatus.dataset.state = kind;
}

// Camera controls
async function populateCameraList(preferredId) {
  const devices = await tracker.listVideoDevices();
  const prev = preferredId || els.cameraSelect.value || state.settings.deviceId;
  els.cameraSelect.innerHTML = '';

  if (devices.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Default camera';
    els.cameraSelect.appendChild(opt);
    return;
  }

  for (const d of devices) {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = d.label;
    els.cameraSelect.appendChild(opt);
  }

  if (prev && devices.some((d) => d.deviceId === prev)) {
    els.cameraSelect.value = prev;
  }
}

async function handleToggleCamera() {
  if (sizePreview) clearSizePreview();
  els.toggleCameraBtn.blur();
  if (tracker.isRunning) {
    stopVideoCacheRecording();
    tracker.stopCamera();
    clearSyncSamples();
    state.lastFrameImage = null;
    els.toggleCameraBtn.textContent = 'Start Camera';
    els.cameraPlaceholder.hidden = false;
    els.handsReadout.textContent = 'Hands detected: 0';
    if (check) toggleCheck();
    if (state.calibMode) cancelCalibrationWizard();
    setStatus('Camera off', 'idle');
    updateMetrics();
    syncConfirmGridButton();
    return;
  }

  els.toggleCameraBtn.disabled = true;
  state.calibrated = Boolean(state.hasSavedCalibration && state.H_imgToKey);
  state.lastKeyCameraTs = null;
  try {
    setStatus('Requesting camera…', 'loading');
    const selectedId = els.cameraSelect.value || undefined;
    const devices = await tracker.startCamera(selectedId);
    clearSyncSamples();
    const deviceId = tracker.activeDeviceId || selectedId || '';
    if (!deviceId || deviceId !== state.settings.deviceId) invalidateGrid();
    state.settings.deviceId = deviceId;
    saveSettings();

    // Update dropdown with friendly labels now available after permission grant
    els.cameraSelect.innerHTML = '';
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label;
      els.cameraSelect.appendChild(opt);
    }
    if (tracker.activeDeviceId) {
      els.cameraSelect.value = tracker.activeDeviceId;
    }

    els.cameraPlaceholder.hidden = true;
    els.toggleCameraBtn.textContent = 'Stop Camera';

    // Load MediaPipe model if not yet loaded
    if (!tracker.handLandmarker) {
      setStatus('Loading hand model…', 'loading');
      const delegate = await tracker.initModel((msg) => setStatus(msg, 'loading'));
      if (delegate) {
        els.delegateReadout.textContent = `Model: MediaPipe (${delegate})`;
      }
    }

    setStatus('Tracking active', 'ready');
    syncConfirmGridButton();
  } catch (err) {
    console.error('Camera start failed:', err);
    tracker.stopCamera();
    els.cameraPlaceholder.hidden = false;
    els.toggleCameraBtn.textContent = 'Start Camera';
    setStatus(`Camera error: ${err?.name || 'unavailable'}`, 'error');
    syncConfirmGridButton();
  } finally {
    els.toggleCameraBtn.disabled = false;
    updateMetrics();
  }
}

async function handleCameraSwitch() {
  invalidateGrid();
  state.settings.deviceId = els.cameraSelect.value;
  saveSettings();
  els.cameraSelect.blur();
  if (tracker.isRunning) {
    stopVideoCacheRecording();
    tracker.stopCamera();
    await handleToggleCamera();
  }
}

// Calibration pointer handling
function pointerToNorm(ev) {
  const rect = els.canvas.getBoundingClientRect();
  return {
    x: Math.max(0.01, Math.min(0.99, (ev.clientX - rect.left) / rect.width)),
    y: Math.max(0.01, Math.min(0.99, (ev.clientY - rect.top) / rect.height)),
  };
}

function findNearestCorner(normPt) {
  const w = els.canvas.width;
  const h = els.canvas.height;
  let best = -1;
  let bestDist = 26; // px threshold
  for (let i = 0; i < state.corners.length; i++) {
    const c = state.corners[i];
    const dist = Math.hypot((c.x - normPt.x) * w, (c.y - normPt.y) * h);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

function isPointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function startCalibrationWizard(mode) {
  if (check) toggleCheck();
  if (sizePreview) clearSizePreview();
  state.calibMode = mode;
  state.calibStep = 0;
  state.draftCorners = [];
  state.twoClickQ = null;
  els.autoFitHandsBtn.classList.toggle('btn-active', mode === 'home-row');
  els.twoClickCalibBtn.classList.toggle('btn-active', mode === 'two-click');
  els.tapCalibBtn.classList.toggle('btn-active', mode === 'tap');
  els.clickCalibBtn.classList.toggle('btn-active', mode === 'click');
  els.calibBanner.hidden = false;
  els.canvas.style.cursor = mode === 'click' || mode === 'two-click' ? 'crosshair' : 'default';
  updateCalibrationBanner();
}

function updateCalibrationBanner(warningText = null) {
  if (!state.calibMode) return;
  if (warningText) {
    els.calibBannerText.textContent = warningText;
    return;
  }
  if (state.calibMode === 'home-row') {
    els.calibBannerText.textContent =
      'Rest hands on A S D F  J K L ; (feel bumps on F & J), then press Space (Esc to cancel)';
    return;
  }
  if (state.calibMode === 'two-click') {
    els.calibBannerText.textContent =
      state.calibStep === 0
        ? 'Step 1/2: Click the center of Q on the video (Esc to cancel)'
        : 'Step 2/2: Click the center of P on the video (Esc to cancel)';
    return;
  }
  const anchor = CALIBRATION_ANCHORS[state.calibStep];
  if (!anchor) return;
  const stepNum = state.calibStep + 1;
  if (state.calibMode === 'tap') {
    els.calibBannerText.textContent = `Step ${stepNum}/4: Put your finger on ${anchor.label} and press ${anchor.label} (Esc to cancel)`;
  } else {
    els.calibBannerText.textContent = `Step ${stepNum}/4: Click the center of ${anchor.label} on the video (Esc to cancel)`;
  }
}

function cancelCalibrationWizard(statusMsg = null) {
  state.calibMode = null;
  state.calibStep = 0;
  state.draftCorners = [];
  state.twoClickQ = null;
  els.autoFitHandsBtn.classList.remove('btn-active');
  els.twoClickCalibBtn.classList.remove('btn-active');
  els.tapCalibBtn.classList.remove('btn-active');
  els.clickCalibBtn.classList.remove('btn-active');
  els.calibBanner.hidden = true;
  els.canvas.style.cursor = 'default';
  if (statusMsg && tracker.isRunning) {
    setStatus(statusMsg, 'ready');
  }
}

function commitCalibrationStep(normPt) {
  state.draftCorners[state.calibStep] = {
    x: Math.max(0.01, Math.min(0.99, normPt.x)),
    y: Math.max(0.01, Math.min(0.99, normPt.y)),
  };
  state.calibStep += 1;
  if (state.calibStep >= CALIBRATION_ANCHORS.length) {
    // A partial or crossed quadrilateral must never replace a working grid.
    const points = state.draftCorners;
    const turns = points.map((a, i) => {
      const b = points[(i + 1) % 4], c = points[(i + 2) % 4];
      return (b.x-a.x)*(c.y-b.y) - (b.y-a.y)*(c.x-b.x);
    });
    if (!(turns.every(t => t > 0.0001) || turns.every(t => t < -0.0001)) ||
        !computeHomography(points, ANCHOR_DST)) {
      state.draftCorners = [];
      state.calibStep = 0;
      updateCalibrationBanner('Check corner order. Previous grid kept. Start again with Q.');
      return;
    }
    state.corners = points;
    recomputeHomographies();
    saveCorners();
    cancelCalibrationWizard('Calibration saved');
  } else {
    updateCalibrationBanner();
  }
}

function setupCanvasInteractions() {
  els.canvas.addEventListener('pointerdown', (ev) => {
    const pt = pointerToNorm(ev);

    if (state.calibMode === 'two-click') {
      if (state.calibStep === 0) {
        state.twoClickQ = pt;
        state.calibStep = 1;
        updateCalibrationBanner();
      } else if (state.twoClickQ) {
        const distPx = Math.hypot(
          (pt.x - state.twoClickQ.x) * els.canvas.width,
          (pt.y - state.twoClickQ.y) * els.canvas.height
        );
        if (distPx < 20) {
          updateCalibrationBanner('Click P further away from Q (Esc to cancel)');
          return;
        }
        state.corners = buildSquareCornersFromQP(
          state.twoClickQ,
          pt,
          els.canvas.width,
          els.canvas.height
        );
        recomputeHomographies();
        saveCorners();
        cancelCalibrationWizard('Square grid fitted!');
      }
      return;
    }

    if (state.calibMode === 'click') {
      commitCalibrationStep(pt);
      return;
    }

    const idx = findNearestCorner(pt);
    if (idx !== -1) {
      state.dragMode = 'corner';
      state.dragIndex = idx;
      els.canvas.setPointerCapture(ev.pointerId);
      els.canvas.style.cursor = 'grabbing';
      return;
    }

    if (isPointInPolygon(pt, state.corners)) {
      state.dragMode = 'grid';
      state.dragStartNorm = pt;
      state.dragStartCorners = state.corners.map((c) => ({ ...c }));
      els.canvas.setPointerCapture(ev.pointerId);
      els.canvas.style.cursor = 'grabbing';
      return;
    }

    if (state.settings.zoom > 1.0) {
      state.dragMode = 'pan';
      state.dragStartNorm = pt;
      state.dragStartPan = { x: state.settings.panX, y: state.settings.panY };
      els.canvas.setPointerCapture(ev.pointerId);
      els.canvas.style.cursor = 'grabbing';
    }
  });

  els.canvas.addEventListener('pointermove', (ev) => {
    const pt = pointerToNorm(ev);

    if (state.calibMode === 'click' || state.calibMode === 'two-click') {
      els.canvas.style.cursor = 'crosshair';
      return;
    }

    if (state.dragMode === 'corner' && state.dragIndex !== -1) {
      state.corners[state.dragIndex] = pt;
      recomputeHomographies();
      return;
    }

    if (state.dragMode === 'grid' && state.dragStartNorm && state.dragStartCorners) {
      const dx = pt.x - state.dragStartNorm.x;
      const dy = pt.y - state.dragStartNorm.y;
      state.corners = state.dragStartCorners.map((c) => ({
        x: Math.max(0.01, Math.min(0.99, c.x + dx)),
        y: Math.max(0.01, Math.min(0.99, c.y + dy)),
      }));
      recomputeHomographies();
      return;
    }

    if (state.dragMode === 'pan' && state.dragStartNorm && state.dragStartPan) {
      const dx = pt.x - state.dragStartNorm.x;
      const dy = pt.y - state.dragStartNorm.y;
      state.settings.panX = Math.max(-0.45, Math.min(0.45, state.dragStartPan.x + dx));
      state.settings.panY = Math.max(-0.45, Math.min(0.45, state.dragStartPan.y + dy));
      applyTrackerOrientation({ panX: state.settings.panX, panY: state.settings.panY });
      return;
    }

    const hover = findNearestCorner(pt);
    state.hoverIndex = hover;
    if (hover !== -1) {
      els.canvas.style.cursor = 'grab';
    } else if (isPointInPolygon(pt, state.corners)) {
      els.canvas.style.cursor = 'move';
    } else if (state.settings.zoom > 1.0) {
      els.canvas.style.cursor = 'grab';
    } else {
      els.canvas.style.cursor = 'default';
    }
  });

  const endDrag = (ev) => {
    if (!state.dragMode) return;
    if (state.dragMode === 'corner' || state.dragMode === 'grid') {
      saveCorners();
    } else if (state.dragMode === 'pan') {
      saveSettings();
    }
    state.dragMode = null;
    state.dragIndex = -1;
    state.dragStartNorm = null;
    state.dragStartCorners = null;
    state.dragStartPan = null;
    if (els.canvas.hasPointerCapture?.(ev.pointerId)) {
      els.canvas.releasePointerCapture(ev.pointerId);
    }
    els.canvas.style.cursor = state.hoverIndex !== -1 ? 'grab' : 'default';
  };

  els.canvas.addEventListener('pointerup', endDrag);
  els.canvas.addEventListener('pointercancel', endDrag);
  els.canvas.addEventListener('pointerleave', () => {
    if (!state.dragMode) {
      state.hoverIndex = -1;
      els.canvas.style.cursor =
        state.calibMode === 'click' || state.calibMode === 'two-click' ? 'crosshair' : 'default';
    }
  });

  els.canvas.addEventListener(
    'wheel',
    (ev) => {
      if (state.calibMode === 'click' || state.calibMode === 'two-click') return;
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.04 : 0.96;
      state.corners = transformCorners(state.corners, els.canvas.width, els.canvas.height, {
        scaleX: factor,
        scaleY: factor,
      });
      recomputeHomographies();
      saveCorners();
    },
    { passive: false }
  );
}

// Rendering loop
function renderLoop() {
  const frame = tracker.processFrame(state.H_imgToKey);
  if (frame) {
    state.lastFrameImage = frame;
    if (els.canvas.width !== frame.width || els.canvas.height !== frame.height) {
      els.canvas.width = frame.width;
      els.canvas.height = frame.height;
    }
    els.handsReadout.textContent = `Hands detected: ${frame.hands.length} · ${frame.fps} tracking fps`;
  }

  const hint = cameraGuidance({
    running: tracker.isRunning,
    modelReady: Boolean(tracker.handLandmarker),
    calibrated: state.calibrated,
    hands: frame?.hands || [],
    fps: frame?.fps || 0,
    ageMs: frame ? performance.now() - frame.ts : 0,
    zoom: state.settings.zoom,
  });
  els.cameraGuidance.textContent = hint.text;
  els.cameraGuidance.dataset.state = hint.state;

  resolvePendingEvals(performance.now());
  drawScene(frame);
  state.rafId = requestAnimationFrame(renderLoop);
}

function emitTelemetry(kind, payload, lineText, lineClass = 'unknown') {
  if (typeof console !== 'undefined' && console.log) {
    console.log(`[FingerSense] ${lineText}`);
  }

  const logEl = els.debugConsoleLog;
  if (logEl && typeof logEl.appendChild === 'function' && typeof document !== 'undefined') {
    const line = document.createElement('div');
    line.className = `log-line ${lineClass}`;
    line.textContent = lineText;
    logEl.appendChild(line);
    while (logEl.children && logEl.children.length > 150) {
      logEl.removeChild(logEl.firstChild);
    }
    logEl.scrollTop = logEl.scrollHeight || 0;
  }

  if (typeof fetch === 'function') {
    fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, ...payload, line: lineText }),
    }).catch(() => {});
  }
}

function commitEvaluation(job, camPred) {
  if (job.usedCamera) {
    state.cameraAttempts++;
    if (camPred.predictedFinger) state.cameraMatches++;
  }
  const fused = fusePredictions(camPred, job.timingPred, job.keyInfo);
  if (job.anchorLiftedMsg) {
    fused.status = 'wrong';
    fused.source = camPred.status === 'wrong' ? 'both' : 'timing';
    fused.headline = job.anchorLiftedMsg;
    fused.badge = 'Anchor lifted';
  }

  const isCorrected =
    job.mode !== 'sandbox' &&
    job.mode !== 'ime' &&
    (Boolean(job.wasCorrected) ||
      (job.resultIdx !== null && job.resultIdx !== undefined && state.erroredIndices.has(job.resultIdx)));

  if (tracker.isRunning) {
    state.hitRings.push({
      kx: job.keyInfo.kx,
      ky: job.keyInfo.ky,
      code: job.code,
      status: camPred.status,
      createdAt: performance.now(),
    });
  }

  // Modifier and anchor rules describe technique, not camera evidence.
  if (camPred.status === 'correct' && !isCorrected) {
    state.fingerEvaluated++;
    state.fingerCorrect++;
  } else if (camPred.status === 'wrong') {
    state.fingerEvaluated++;
    recordWrongFinger(job.code, camPred.predictedFinger);
  }
  if (state.activeHabitsTab === 'delays') renderHabits();

  // Persist verified accuracy verdict ('correct' | 'wrong') for heatmap & cross-project bridge.
  // Do not credit backspaced retries as correct so weak-key stats & article recommendations stay honest.
  const sessionType = job.mode === 'ime' ? 'zh' : 'en';
  const shouldPersistStats = !(isCorrected && camPred.status === 'correct');
  if (
    shouldPersistStats &&
    recordKeyResult(state.lifetimeStats, {
      code: job.code,
      status: camPred.status,
      predictedFinger: camPred.predictedFinger || null,
      sessionType,
    })
  ) {
    saveLifetimeStats();
    renderKeyboardHeatmap();
    updateImeSummary();
    notifyBridgeKeypress({
      code: job.code,
      key: job.keyInfo.label,
      status: camPred.status,
      predictedFinger: camPred.predictedFinger || null,
      expectedFingers: job.keyInfo.expectedFingers,
      sessionType,
      ts: Date.now(),
    });
  }

  const promptClass = isCorrected ? 'corrected'
    : camPred.status === 'correct' ? 'ok' : camPred.status === 'wrong' ? 'warn' : 'unknown';
  const bannerStatus = isCorrected || fused.status === 'wrong' ? 'wrong'
    : camPred.status === 'correct' ? 'correct' : 'idle';

  if (job.mode === 'sandbox' || job.mode === 'ime') {
    if (job.resultRef) {
      job.resultRef.cls = promptClass;
    }
  } else if (job.resultIdx !== null && job.resultIdx !== undefined) {
    state.results[job.resultIdx] = promptClass;
  }

  if (job.seq === state.lastEvalSeq) {
    updateSignalChips(camPred, job.timingPred);
    els.feedbackBanner.dataset.status = bannerStatus;
    els.feedbackKey.textContent = job.keyInfo.label === 'Space' ? '␣' : job.keyInfo.label;
    els.feedbackTitle.textContent = isCorrected
      ? fused.status === 'correct'
        ? `Corrected "${job.keyInfo.label}" (original error kept in stats)`
        : fused.status === 'unknown'
          ? `Corrected "${job.keyInfo.label}" (still counts as wrong)`
          : fused.headline
      : fused.headline;
    els.feedbackMeta.textContent = fused.detail;
    els.feedbackConfidence.textContent = isCorrected
      ? fused.status === 'unknown'
        ? 'Corrected'
        : 'Corrected (wrong)'
      : fused.badge;
  }

  if (camPred.status === 'wrong') {
    flashKey(job.code, 'flash-wrong');
  } else if (camPred.status === 'correct') {
    flashKey(job.code, 'flash-ok');
  }

  const diag = job.usedCamera && job.trackingRevision === tracker.revision
    ? tracker.inspectPressWindow?.(job.code, job.t0, job.startTs, job.endTs) ?? null : null;
  for (const record of job.clipRecords || []) {
    Object.assign(record, {
      fusedStatus: fused.status,
      verdictDelayMs: Math.round(performance.now() - job.t0),
      evidence: camPred.evidence ?? null,
      predictedFinger: camPred.predictedFinger || null,
      status: camPred.status,
      camStatus: camPred.status,
      confidence: camPred.confidence ?? null,
      distance: camPred.distance !== undefined ? +camPred.distance.toFixed(2) : null,
      reason: camPred.reason || null,
    });
  }
  const delaySample = state.calibrated && job.trackingRevision === tracker.revision
    ? measureReachDelay(tracker.buffer, job, camPred) : null;
  if (delaySample !== null) {
    state.arrivalDeltas.push(delaySample);
    if (state.arrivalDeltas.length > 31) state.arrivalDeltas.shift();
    const suggested = suggestedDelayMs(state.arrivalDeltas);
    if (els.autoSyncDelayBtn) {
      els.autoSyncDelayBtn.disabled = suggested === null;
      els.autoSyncDelayBtn.textContent = suggested !== null ? `Auto-Sync (${suggested}ms)` : 'Auto-Sync';
    }
  }
  const payload = {
    seq: job.seq, pressTs: job.t0, usedCamera: job.usedCamera,
    delaySample, timingKind: job.timingPred?.kind ?? null, boundary: job.timingPred?.boundary ?? false,
    mode: job.mode,
    chinese: job.chinese,
    code: job.code,
    expected: job.keyInfo.expectedFingers,
    fusedStatus: fused.status,
    camStatus: camPred.status,
    predictedFinger: camPred.predictedFinger || null,
    evidence: camPred.evidence ?? null,
    confidence: camPred.confidence ?? null,
    distance: camPred.distance !== undefined ? +camPred.distance.toFixed(2) : null,
    reason: camPred.reason || null,
    timingStatus: job.timingPred?.status || null,
    flightMs: job.timingPred?.flightMs ?? null,
    rhythmBaselineMs: job.timingPred?.baseline ?? null,
    iki: job.timingPred?.iki ?? null,
    calibrated: state.calibrated,
    cameraDelayMs: Math.round(job.targetTs - job.t0),
    analysisWaitMs: state.settings.analysisWaitMs,
    zoom: state.settings.zoom,
    rotation: state.settings.rotation,
    diag,
  };
  const winText = diag ? `win=${diag.windowValidFrames}/${diag.windowFrames} fps=${diag.fps} h=${diag.handsNow}` : '';
  const topText = diag?.top3Window?.length
    ? `top=[${diag.top3Window.map((t) => `${t.fingerId}:${t.dist}`).join(',')}]`
    : 'top=[]';
  const arrText = diag?.bestArrival
    ? `best=@${diag.bestArrival.deltaMs >= 0 ? '+' : ''}${diag.bestArrival.deltaMs}ms(${diag.bestArrival.fingerId}:${diag.bestArrival.dist})`
    : 'best=none';
  const label = job.keyInfo.label === 'Space' ? 'SPACE' : job.keyInfo.label;
  const camSummary =
    camPred.status === 'unknown'
      ? `UNVERIFIED(${camPred.reason || 'unknown'})`
      : `${camPred.status.toUpperCase()}:${camPred.predictedFinger}(d=${payload.distance},c=${payload.confidence}%)`;
  const lineText = `[${label}] ${camSummary} | ${winText} | ${topText} | ${arrText}`;
  const lineClass =
    camPred.status === 'correct' ? 'ok' : camPred.status === 'wrong' ? 'warn' : 'unknown';
  emitTelemetry('eval', payload, lineText, lineClass);
  if (job.chinese) {
    try { els.cangjieFrame?.contentWindow?.recordCangjieFinger?.(payload); } catch {}
  }

  renderPrompt();
  updateMetrics();
}

function resolvePendingEvals(now) {
  if (state.pendingEvals.length === 0) return;
  const remaining = [];
  for (const job of state.pendingEvals) {
    if (job.promptGeneration !== state.promptGeneration) {
      continue;
    }
    if (now >= job.deadline) {
      const camPred = !tracker.isRunning
        ? { status: 'unknown', reason: 'Camera off' }
        : !state.calibrated
          ? { status: 'unknown', reason: 'Check calibration and confirm Grid aligned before finger scoring' }
          : job.trackingRevision !== tracker.revision
            ? { status: 'unknown', reason: 'Camera view or grid changed during this press; try again' }
            : tracker.predictFingerInWindow(job.code, job.startTs, job.endTs, job.targetTs);
      commitEvaluation(job, camPred);
    } else {
      remaining.push(job);
    }
  }
  state.pendingEvals = remaining;
}

function drawScene(frame) {
  const w = els.canvas.width;
  const h = els.canvas.height;

  ctx.clearRect(0, 0, w, h);

  if (frame) {
    ctx.drawImage(frame.canvas, 0, 0, w, h);
  } else {
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, w, h);
  }

  if (state.settings.showGrid && state.H_keyToImg) {
    drawProjectedKeyboard(w, h, frame);
  }

  if (frame && frame.hands.length > 0) {
    drawHands(frame.hands, w, h);
  }

  drawHitRings(w, h);
  drawCalibrationPins(w, h);
  if (sizePreview) {
    ctx.save();
    ctx.fillStyle = 'white';
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 1.5;
    for (const [y, offset] of [0, .25, .75].entries()) {
      for (let i=0; i<10; i++) {
        const pt = applyHomography(sizePreview.H, {x:i+offset, y});
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt.x*w, pt.y*h, 3, 0, Math.PI*2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Draw crisp REC timer badge when recording with overlay so Astra 6.3 can sync frames to JSON relTime
  if (videoCache.active && els.videoCacheOverlay?.checked) {
    const label = `● REC ${formatRelTime(videoCache.getSessionElapsedMs())}`;
    ctx.save();
    ctx.font = 'bold 13px Consolas, monospace';
    const textW = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(11, 15, 23, 0.78)';
    ctx.fillRect(10, 10, textW + 18, 24);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(10, 10, textW + 18, 24);
    ctx.fillStyle = '#fecaca';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 19, 22.5);
    ctx.restore();
  }
}

function getHoveredKeyCodes(frame) {
  const hovered = new Set();
  if (!frame || !Array.isArray(frame.hands) || frame.hands.length === 0) return hovered;

  const keyList = Object.values(KEYS);
  for (const hand of frame.hands) {
    if (!hand.tips) continue;
    for (const tip of Object.values(hand.tips)) {
      if (!tip || !Number.isFinite(tip.kx) || !Number.isFinite(tip.ky)) continue;
      let bestCode = null;
      let bestDist = 0.65;
      for (const k of keyList) {
        let d;
        if (k.code === 'Space') {
          const cx = Math.max(2.0, Math.min(7.5, tip.kx));
          d = Math.hypot(tip.kx - cx, tip.ky - 3.1);
        } else {
          d = Math.hypot(tip.kx - k.kx, tip.ky - k.ky);
        }
        if (d < bestDist) {
          bestDist = d;
          bestCode = k.code;
        }
      }
      if (bestCode) hovered.add(bestCode);
    }
  }
  return hovered;
}

function drawProjectedKeyboard(w, h, frame) {
  const nextChar =
    state.mode !== 'sandbox' && state.cursor < state.targetText.length
      ? state.targetText[state.cursor].toLowerCase()
      : null;
  const nextCode = nextChar ? CHAR_TO_CODE[nextChar] : null;
  const hoveredCodes = getHoveredKeyCodes(frame);

  ctx.save();
  ctx.lineWidth = 1.25;
  ctx.font = `600 ${Math.max(10, Math.round(h * 0.022))}px Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const key of Object.values(KEYS)) {
    const hw = key.code === 'Space' ? 2.75 : 0.44;
    const hh = 0.42;
    const quadKey = [
      { x: key.kx - hw, y: key.ky - hh },
      { x: key.kx + hw, y: key.ky - hh },
      { x: key.kx + hw, y: key.ky + hh },
      { x: key.kx - hw, y: key.ky + hh },
    ];
    const quadImg = quadKey.map((pt) => applyHomography(state.H_keyToImg, pt));
    if (quadImg.some((p) => !p)) continue;

    const fingerId = key.expectedFingers[0];
    const color = FINGERS[fingerId]?.color || '#94a3b8';
    const isTarget = key.code === nextCode;
    const isHovered = hoveredCodes.has(key.code);

    ctx.beginPath();
    ctx.moveTo(quadImg[0].x * w, quadImg[0].y * h);
    for (let i = 1; i < 4; i++) {
      ctx.lineTo(quadImg[i].x * w, quadImg[i].y * h);
    }
    ctx.closePath();

    if (isHovered) {
      ctx.fillStyle = isTarget ? hexToRgba(color, 0.48) : 'rgba(224, 242, 254, 0.24)';
      ctx.strokeStyle = isTarget ? '#ffffff' : 'rgba(186, 230, 253, 0.95)';
      ctx.lineWidth = 2.6;
    } else {
      ctx.fillStyle = isTarget ? hexToRgba(color, 0.36) : hexToRgba(color, 0.14);
      ctx.strokeStyle = isTarget ? color : hexToRgba(color, 0.72);
      ctx.lineWidth = isTarget ? 2.5 : 1.6;
    }
    ctx.fill();
    ctx.stroke();

    const center = applyHomography(state.H_keyToImg, { x: key.kx, y: key.ky });
    if (center) {
      const label = key.label === 'Space' ? 'SPACE' : key.label;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(7, 10, 16, 0.85)';
      ctx.strokeText(label, center.x * w, center.y * h);
      ctx.fillStyle = isTarget || isHovered ? '#ffffff' : 'rgba(241, 245, 249, 0.92)';
      ctx.fillText(label, center.x * w, center.y * h);
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawHands(hands, w, h) {
  ctx.save();
  for (const hand of hands) {
    const lms = hand.landmarks;
    // Draw subtle skeleton
    ctx.strokeStyle = hand.hand === 'Left' ? 'rgba(74, 222, 128, 0.55)' : 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const p1 = lms[a];
      const p2 = lms[b];
      if (!p1 || !p2) continue;
      ctx.moveTo(p1.x * w, p1.y * h);
      ctx.lineTo(p2.x * w, p2.y * h);
    }
    ctx.stroke();

    // Draw fingertip dots
    for (const [fingerId, tip] of Object.entries(hand.tips)) {
      const color = FINGERS[fingerId]?.color || '#ffffff';
      const px = tip.nx * w;
      const py = tip.ny * h;
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0b0f17';
      ctx.stroke();
    }

    // Wrist L/R badge
    if (hand.wrist) {
      const wx = hand.wrist.x * w;
      const wy = hand.wrist.y * h;
      ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
      ctx.strokeStyle = hand.hand === 'Left' ? '#4ade80' : '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(wx, wy, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hand.hand === 'Left' ? 'L' : 'R', wx, wy + 0.5);
    }
  }
  ctx.restore();
}

function drawHitRings(w, h) {
  if (!state.H_keyToImg || state.hitRings.length === 0) return;
  const now = performance.now();
  const duration = 650;

  ctx.save();
  state.hitRings = state.hitRings.filter((ring) => {
    const age = now - ring.createdAt;
    if (age > duration) return false;

    const t = age / duration;
    const center = applyHomography(state.H_keyToImg, { x: ring.kx, y: ring.ky });
    if (!center) return false;

    const radius = 12 + t * 28;
    const alpha = 1 - t;
    const rgb =
      ring.status === 'correct'
        ? '74, 222, 128'
        : ring.status === 'wrong'
          ? '248, 113, 113'
          : '148, 163, 184';

    ctx.beginPath();
    ctx.arc(center.x * w, center.y * h, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 4 * (1 - t * 0.5);
    ctx.stroke();
    return true;
  });
  ctx.restore();
}

function drawCalibrationPins(w, h) {
  ctx.save();
  // Outline polygon connecting Q -> P -> / -> Z
  ctx.beginPath();
  ctx.moveTo(state.corners[0].x * w, state.corners[0].y * h);
  for (let i = 1; i < 4; i++) {
    ctx.lineTo(state.corners[i].x * w, state.corners[i].y * h);
  }
  ctx.closePath();
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < 4; i++) {
    const c = state.draftCorners[i] || state.corners[i];
    const anchor = CALIBRATION_ANCHORS[i];
    const px = c.x * w;
    const py = c.y * h;
    const active = Boolean(state.draftCorners[i]) || i === state.dragIndex || i === state.hoverIndex;

    ctx.beginPath();
    ctx.arc(px, py, active ? 16 : 13, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(14, 165, 233, 0.92)' : 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = active ? '#ffffff' : '#38bdf8';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(anchor.label, px, py + 0.5);
  }

  // Preview marker for Q during 2-Click Fit step 2/2
  if (state.calibMode === 'two-click' && state.calibStep === 1 && state.twoClickQ) {
    const qx = state.twoClickQ.x * w;
    const qy = state.twoClickQ.y * h;
    ctx.beginPath();
    ctx.arc(qx, qy, 16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(74, 222, 128, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#070a10';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Q', qx, qy + 0.5);
  }
  ctx.restore();
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

let statsSaveTimer = null;

function loadLifetimeStats() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_STATS);
    if (!raw) return createEmptyStats();
    return normalizeStats(JSON.parse(raw));
  } catch {
    return createEmptyStats();
  }
}

function saveLifetimeStats() {
  try {
    localStorage.setItem(STORAGE_KEY_STATS, JSON.stringify(state.lifetimeStats));
  } catch {
    // ignore storage errors
  }
  if (typeof fetch === 'function' && typeof setTimeout === 'function') {
    if (statsSaveTimer && typeof clearTimeout === 'function') clearTimeout(statsSaveTimer);
    statsSaveTimer = setTimeout(() => {
      fetch('/api/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.lifetimeStats),
      }).catch(() => {});
    }, 350);
  }
}

async function syncStatsFromServer() {
  if (typeof fetch !== 'function') return;
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const remote = await res.json();
    state.lifetimeStats = mergeStats(state.lifetimeStats, remote);
    try {
      localStorage.setItem(STORAGE_KEY_STATS, JSON.stringify(state.lifetimeStats));
    } catch {
      // ignore storage errors
    }
    renderKeyboardHeatmap();
    renderHabits();
    updateImeSummary();
    if (state.articles.length > 0) refreshArticleRecommendations(false);
  } catch {
    // ignore when offline / static preview
  }
}

function resetLifetimeStats() {
  if (statsSaveTimer) clearTimeout(statsSaveTimer);
  state.lifetimeStats = createEmptyStats();
  state.habitStats.clear();
  renderHabits();
  try {
    localStorage.removeItem(STORAGE_KEY_STATS);
  } catch {
    // ignore storage errors
  }
  if (typeof fetch === 'function') {
    fetch('/api/stats', { method: 'DELETE' }).catch(() => {});
  }
  renderKeyboardHeatmap();
  updateImeSummary();
  if (state.selectedKeyCode) renderKeyInspector(state.selectedKeyCode);
  if (state.articles.length > 0) refreshArticleRecommendations(false);
}

function loadCustomArticles() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_ARTICLES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a) => a && (!String(a.id || '').startsWith('doaj-') || isCleanEnglishProse(a.text))
    );
  } catch {
    return [];
  }
}

function saveCustomArticles() {
  try {
    localStorage.setItem(STORAGE_KEY_CUSTOM_ARTICLES, JSON.stringify(state.customArticles));
  } catch {
    // ignore storage errors
  }
}

function updateImeSummary() {
  if (!els.imeSessionSummary) return;
  const totals = getSessionTotals(state.lifetimeStats);
  els.imeSessionSummary.textContent = `ZH/IME tracked: ${totals.zh.total} keys (${totals.zh.wrong} wrong) • EN tracked: ${totals.en.total} keys (${totals.en.wrong} wrong)`;
}

function populateFocusSelect() {
  if (!els.articleFocusSelect || !els.articleFocusSelect.appendChild) return;
  els.articleFocusSelect.innerHTML = '';

  const fixedOptions = [
    ['auto', 'Auto: Error (75%) + Low-Sample (25%)'],
    ['errors', 'Errors Only (Weak Keys)'],
    ['low-sample', 'Low-Sample Keys (Need Data)'],
    ['all', 'All Articles'],
  ];
  for (const [val, label] of fixedOptions) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    els.articleFocusSelect.appendChild(opt);
  }

  for (let code = 97; code <= 122; code++) {
    const ch = String.fromCharCode(code);
    const opt = document.createElement('option');
    opt.value = ch;
    opt.textContent = `Focus: ${ch.toUpperCase()}`;
    els.articleFocusSelect.appendChild(opt);
  }
  els.articleFocusSelect.value = state.articleFocus;
}

function getActiveArticleTargets() {
  if (state.articleFocus === 'auto') {
    return {
      targets: getRecommendedKeyTargets(state.lifetimeStats, { mode: 'auto', limit: 8 }),
      focusChar: null,
    };
  }
  if (state.articleFocus === 'errors') {
    return {
      targets: getRecommendedKeyTargets(state.lifetimeStats, { mode: 'errors', limit: 8 }),
      focusChar: null,
    };
  }
  if (state.articleFocus === 'low-sample') {
    return {
      targets: getRecommendedKeyTargets(state.lifetimeStats, {
        mode: 'low-sample',
        limit: 8,
        includeUntestedWhenEmpty: true,
      }),
      focusChar: null,
    };
  }
  if (state.articleFocus === 'all') {
    return { targets: [], focusChar: null };
  }
  return { targets: [], focusChar: state.articleFocus };
}

function refreshArticleRecommendations(selectBest = false) {
  const { targets, focusChar } = getActiveArticleTargets();

  state.recommendedArticles = recommendArticles(state.articles, targets, {
    focusChar,
    limit: 500,
  });

  if (els.articleSelect && els.articleSelect.appendChild) {
    els.articleSelect.innerHTML = '';
    for (const a of state.recommendedArticles) {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.summary ? `${a.title} — ${a.summary}` : a.title;
      els.articleSelect.appendChild(opt);
    }
    if (
      !selectBest &&
      state.selectedArticleId &&
      state.recommendedArticles.some((a) => a.id === state.selectedArticleId)
    ) {
      els.articleSelect.value = state.selectedArticleId;
    } else if (state.recommendedArticles.length > 0) {
      state.selectedArticleId = state.recommendedArticles[0].id;
      els.articleSelect.value = state.selectedArticleId;
    }
  }

  renderArticleMeta();
}

function advanceToNextRecommendedArticle() {
  const finishedId = state.selectedArticleId;
  if (finishedId) {
    state.completedArticleIds.add(finishedId);
  }
  refreshArticleRecommendations(false);
  if (state.recommendedArticles.length === 0) return null;

  let next = state.recommendedArticles.find((a) => !state.completedArticleIds.has(a.id));
  if (!next) {
    state.completedArticleIds.clear();
    if (state.recommendedArticles.length > 1 && finishedId) {
      state.completedArticleIds.add(finishedId);
    }
    next =
      state.recommendedArticles.find((a) => !state.completedArticleIds.has(a.id)) ||
      state.recommendedArticles[0];
  }

  if (next) {
    state.selectedArticleId = next.id;
    if (els.articleSelect) els.articleSelect.value = next.id;
  }
  return next;
}

function getSelectedArticle() {
  return (
    state.recommendedArticles.find((a) => a.id === state.selectedArticleId) ||
    state.recommendedArticles[0] ||
    null
  );
}

function renderArticleMeta() {
  if (!els.articleMeta) return;
  const a = getSelectedArticle();
  if (!a) {
    els.articleMeta.textContent = 'No articles loaded yet. Use Find Personalized (Web) or + Paste to add one.';
    return;
  }
  const tags = (a.matchedKeys || [])
    .map((m) => {
      const reason = m.reason || '';
      const cls =
        reason === 'both'
          ? 'article-tag tag-both'
          : reason === 'low-sample'
            ? 'article-tag tag-low-sample'
            : reason === 'error'
              ? 'article-tag tag-error'
              : 'article-tag';
      const suffix =
        reason === 'both'
          ? ' err+low'
          : reason === 'low-sample'
            ? ' low'
            : reason === 'error'
              ? ' err'
              : '';
      return `<span class="${cls}">${escapeHtml(m.char.toUpperCase())}${suffix}: ${m.count}× (${m.pct}%)</span>`;
    })
    .join('');
  els.articleMeta.innerHTML = `${tags}<span><strong>${escapeHtml(a.author || 'Open Source')}</strong> · ${escapeHtml(a.license || 'Public Domain')} · ${a.stats?.wordCount || 0} words · ${state.articles.length} articles</span>`;
}

async function loadArticlesLibrary() {
  let builtIn = [];
  if (typeof fetch === 'function') {
    try {
      const res = await fetch('./data/articles.json');
      if (res.ok) {
        builtIn = await res.json();
      }
    } catch {
      // ignore offline errors
    }
  }
  state.articles = indexArticles([...state.customArticles, ...(Array.isArray(builtIn) ? builtIn : [])]);
  refreshArticleRecommendations(true);
  if (state.mode === 'articles') {
    const a = getSelectedArticle();
    if (a) {
      state.targetText = formatPromptText(a.text);
      renderPrompt();
      highlightTargetKey();
    }
  }
}

function addCustomArticle(title, rawText, author = 'Custom Article', license = 'User Supplied') {
  const cleaned = cleanExternalText(rawText, 650);
  if (cleaned.length < 20) return null;
  const entry = {
    id: `custom-${Date.now()}`,
    title: String(title || 'Custom Article').trim().slice(0, 80),
    author,
    license,
    category: 'Custom',
    text: cleaned,
  };
  state.customArticles.unshift(entry);
  if (state.customArticles.length > 100) state.customArticles.length = 100;
  saveCustomArticles();

  const indexed = indexArticles([entry])[0];
  state.articles.unshift(indexed);
  state.selectedArticleId = indexed.id;
  refreshArticleRecommendations(false);
  if (els.articleSelect) els.articleSelect.value = indexed.id;
  setMode('articles');
  return indexed;
}

function addCustomArticlesBatch(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  const existingIds = new Set(state.articles.map((a) => String(a.id)));
  const existingTitles = new Set(state.articles.map((a) => String(a.title || '').trim().toLowerCase()));
  const fresh = [];

  for (const raw of entries) {
    if (!raw || typeof raw.text !== 'string' || raw.text.length < 20) continue;
    const id = String(raw.id || `custom-${Date.now()}-${fresh.length}`);
    const title = String(raw.title || 'Custom Article').trim().slice(0, 80);
    const titleKey = title.toLowerCase();
    if (existingIds.has(id) || existingTitles.has(titleKey)) continue;
    existingIds.add(id);
    existingTitles.add(titleKey);
    fresh.push({
      id,
      title,
      author: raw.author || 'Wikipedia (CC BY-SA 4.0)',
      license: raw.license || 'CC BY-SA 4.0',
      category: raw.category || 'Wikipedia',
      text: raw.text,
    });
  }

  if (fresh.length === 0) return 0;
  state.customArticles = [...fresh, ...state.customArticles].slice(0, 100);
  saveCustomArticles();

  const indexed = indexArticles(fresh);
  state.articles = [...indexed, ...state.articles];
  state.selectedArticleId = indexed[0].id;
  refreshArticleRecommendations(false);
  if (els.articleSelect) els.articleSelect.value = state.selectedArticleId;
  setMode('articles');
  return fresh.length;
}

const notifyBridgeKeypress = initBridge({
  getStats: () => state.lifetimeStats,
  resetStats: () => resetLifetimeStats(),
  getMode: () => state.mode,
});

function renderKeyInspector(code) {
  if (!els.keyInspector) return;
  const key = KEYS[code];
  if (!key) return;
  const summary = getKeySummary(state.lifetimeStats, code, heatmapScope());
  const expected = key.expectedFingers.map((id) => FINGERS[id]?.label || id).join(' / ');
  const pctText = summary.rate !== null ? `${Math.round(summary.rate * 100)}%` : '—';
  const wrongText = summary.topWrongFinger
    ? ` · Most common mistake: <strong>${escapeHtml(FINGERS[summary.topWrongFinger]?.label || summary.topWrongFinger)}</strong> (${summary.topWrongCount}×)`
    : '';
  const zhInfo = !heatmapScope() && summary.sessions.zh.total > 0 ? ` · ZH: ${summary.sessions.zh.total}` : '';
  const trainBtn =
    /^[a-z]$/.test(key.char)
      ? `<button type="button" class="btn btn-secondary btn-sm" id="trainInspectedKeyBtn" data-char="${key.char}">Train "${key.label}" Articles</button>`
      : '';

  els.keyInspector.innerHTML = `
    <div>
      <strong>${escapeHtml(key.label === 'Space' ? 'Space' : key.label)}</strong> (${escapeHtml(expected)})
      <span class="inspector-badge ${summary.tier}">${escapeHtml(summary.tierLabel)} · ${pctText}</span>
      <span class="muted">${summary.correct}✓ / ${summary.wrong}✗${zhInfo}</span>${wrongText}
    </div>
    ${trainBtn}
  `;

  const btn = document.getElementById('trainInspectedKeyBtn');
  if (btn && btn.addEventListener) {
    btn.addEventListener('click', () => {
      state.articleFocus = btn.dataset.char;
      if (els.articleFocusSelect) els.articleFocusSelect.value = state.articleFocus;
      refreshArticleRecommendations(true);
      setMode('articles');
      btn.blur();
    });
  }
}

function heatmapScope() {
  const value = document.getElementById('heatmapScope')?.value || 'auto';
  if (value === 'auto') return state.mode === 'ime' ? 'zh' : 'en';
  return value === 'all' ? undefined : value;
}

function renderKeyboardHeatmap() {
  if (!els.fingerLegend || !els.fingerLegend.appendChild) return;
  const isHeatmap = state.kbView === 'heatmap';

  if (els.kbViewHeatmap?.classList) els.kbViewHeatmap.classList.toggle('active', isHeatmap);
  if (els.kbViewZones?.classList) els.kbViewZones.classList.toggle('active', !isHeatmap);
  if (els.heatLegend) els.heatLegend.hidden = !isHeatmap;

  // Both thumbs share Space. Legacy saves cannot credit one thumb individually.
  const fingerStats = computeFingerStats(state.lifetimeStats, heatmapScope());
  els.fingerLegend.innerHTML = '';
  for (const fs of fingerStats) {
    if (fs.fingerId === 'R-Thumb') continue;
    const shared = fs.fingerId === 'L-Thumb';
    const chip = document.createElement('span');
    chip.className = isHeatmap && fs.tier !== 'nodata' ? `finger-chip tier-${fs.tier}` : 'finger-chip';
    const pct = isHeatmap && fs.rate !== null ? ` ${Math.round(fs.rate * 100)}%` : '';
    const dotColor =
      isHeatmap && fs.tier === 'good'
        ? '#22c55e'
        : isHeatmap && fs.tier === 'little'
          ? '#eab308'
          : isHeatmap && fs.tier === 'bad'
            ? '#ef4444'
            : fs.color;
    chip.innerHTML = `<i style="background:${dotColor}"></i>${shared ? 'Either thumb' : fs.shortLabel}${pct}`;
    chip.title =
      fs.total > 0
        ? `${fs.label}: ${Math.round(fs.rate * 100)}% (${fs.correct}✓ / ${fs.wrong}✗)`
        : `${fs.label}: No verified data yet`;
    if (shared) chip.title = 'Space · both thumbs combined · ' + fs.total + ' presses';
    els.fingerLegend.appendChild(chip);
  }

  // Update every keycap on the on-screen keyboard
  for (const [code, keyEl] of state.keyEls.entries()) {
    const k = KEYS[code];
    const summary = getKeySummary(state.lifetimeStats, code, heatmapScope());
    keyEl.classList.remove('heat-good', 'heat-little', 'heat-bad', 'heat-nodata', 'selected-key');
    if (isHeatmap) {
      keyEl.classList.add(`heat-${summary.tier}`);
    }
    if (code === state.selectedKeyCode) {
      keyEl.classList.add('selected-key');
    }
    const labelText = k.label === 'Space' ? 'SPACE' : k.label;
    if (isHeatmap && summary.rate !== null) {
      keyEl.innerHTML = `<span>${escapeHtml(labelText)}</span><span class="kb-pct">${Math.round(summary.rate * 100)}%</span>`;
    } else {
      keyEl.textContent = labelText;
    }
    keyEl.title =
      summary.total > 0
        ? `${k.label}: ${Math.round(summary.rate * 100)}% (${summary.correct}✓ / ${summary.wrong}✗) — ${summary.tierLabel}`
        : `${k.label}: ${k.expectedFingers.map((id) => FINGERS[id].label).join(' or ')}`;
  }

  if (state.selectedKeyCode) {
    renderKeyInspector(state.selectedKeyCode);
  }
}

// On-screen keyboard & legend
function buildKeyboardUI() {
  els.onscreenKeyboard.innerHTML = '';
  state.keyEls.clear();

  KEY_ROWS.forEach((rowCodes, rowIdx) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'kb-row';
    rowEl.dataset.row = String(rowIdx);

    for (const code of rowCodes) {
      const k = KEYS[code];
      const keyEl = document.createElement('div');
      keyEl.className = `kb-key${code === 'Space' ? ' space' : ''}`;
      keyEl.style.setProperty('--finger-color', FINGERS[k.expectedFingers[0]].color);
      keyEl.textContent = k.label === 'Space' ? 'SPACE' : k.label;
      keyEl.dataset.code = code;
      keyEl.dataset.symbol = k.char !== ' ' && !/^[a-z]$/.test(k.char) ? 'true' : 'false';
      if (keyEl.addEventListener) {
        keyEl.addEventListener('mouseenter', () => {
          if (!state.selectedKeyCode) renderKeyInspector(code);
        });
        keyEl.addEventListener('click', () => {
          state.selectedKeyCode = state.selectedKeyCode === code ? null : code;
          renderKeyboardHeatmap();
          renderKeyInspector(code);
        });
      }
      rowEl.appendChild(keyEl);
      state.keyEls.set(code, keyEl);
    }

    els.onscreenKeyboard.appendChild(rowEl);
  });

  renderKeyboardHeatmap();
}

function flashKey(code, cls) {
  const el = state.keyEls.get(code);
  if (!el) return;
  el.classList.remove('flash-ok', 'flash-wrong', 'flash-err');
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 260);
}

function highlightTargetKey() {
  for (const el of state.keyEls.values()) {
    el.classList.remove('target');
  }
  if (state.mode === 'sandbox' || state.mode === 'ime' || state.cursor >= state.targetText.length) return;
  const ch = state.targetText[state.cursor].toLowerCase();
  const code = CHAR_TO_CODE[ch];
  const el = code ? state.keyEls.get(code) : null;
  if (el) el.classList.add('target');
}

function getCurrentAnchorDrill() {
  return ANCHOR_DRILLS[state.anchorDrillIdx % ANCHOR_DRILLS.length];
}

function updateAnchorStatusBadge() {
  if (state.mode !== 'anchor') {
    els.anchorBar.hidden = true;
    return;
  }
  const drill = getCurrentAnchorDrill();
  const held = timing.isKeyHeld(drill.anchorCode);
  els.anchorBar.hidden = false;
  els.anchorInstruction.innerHTML = `<strong>${escapeHtml(drill.title)}:</strong> Hold <strong>${escapeHtml(drill.anchorLabel)}</strong> with ${escapeHtml(drill.anchorFinger)}, tap ${escapeHtml(drill.targetFinger)} keys`;
  els.anchorStatusBadge.dataset.held = String(held);
  els.anchorStatusBadge.textContent = held ? `${drill.anchorLabel} HELD ✓` : `Hold ${drill.anchorLabel}`;
}

function updateSignalChips(cameraPred, timingPred) {
  if (!tracker.isRunning) {
    els.signalCamera.textContent = 'Camera: Off';
    els.signalCamera.dataset.state = 'idle';
  } else if (cameraPred.status === 'correct') {
    els.signalCamera.textContent = `Camera: ✓ ${FINGERS[cameraPred.predictedFinger]?.shortLabel || ''}`;
    els.signalCamera.dataset.state = 'ok';
  } else if (cameraPred.status === 'wrong') {
    els.signalCamera.textContent = `Camera: ✗ ${FINGERS[cameraPred.predictedFinger]?.shortLabel || ''}`;
    els.signalCamera.dataset.state = 'err';
  } else {
    els.signalCamera.textContent = 'Camera: Low conf';
    els.signalCamera.dataset.state = 'idle';
  }

  if (!timingPred) {
    els.signalTiming.textContent = 'Timing: Ready';
    els.signalTiming.dataset.state = 'idle';
    return;
  }

  const msLabel = timingPred.boundary ? 'boundary' : timingPred.iki !== null && timingPred.iki !== undefined ? `${timingPred.iki}ms` : 'ready';
  if (timingPred.status === 'violation') {
    els.signalTiming.textContent = `Timing: ✗ ${timingPred.kind === 'shift' ? 'Shift' : 'Overlap'}`;
    els.signalTiming.dataset.state = 'err';
  } else if (timingPred.status === 'suspicious') {
    els.signalTiming.textContent = `Timing: ⚠ ${msLabel}`;
    els.signalTiming.dataset.state = 'warn';
  } else {
    els.signalTiming.textContent = `Timing: ${msLabel}`;
    els.signalTiming.dataset.state = 'ok';
  }
}

function formatPromptText(text) {
  return state.settings.lettersOnly ? stripPromptSymbols(text) : String(text || '');
}

function syncLettersOnlyUI() {
  const enabled = Boolean(state.settings.lettersOnly);
  if (els.toggleLettersOnly) {
    els.toggleLettersOnly.checked = enabled;
    els.toggleLettersOnly.closest?.('.letters-only-toggle')?.classList?.toggle('active', enabled);
  }
  els.onscreenKeyboard?.classList?.toggle('letters-only', enabled);
}

function setLettersOnly(enabled) {
  state.settings.lettersOnly = Boolean(enabled);
  saveSettings();
  syncLettersOnlyUI();
  if (state.mode !== 'ime') {
    setMode(state.mode);
  }
}

// Practice mode & prompt rendering
function setMode(modeId, customPrompt = null) {
  if (check) toggleCheck();
  if (state.mode !== modeId) {
    timing.reset();
    state.habitStats.clear();
  } else timing.interrupt();
  state.activeShifts.clear();
  // Complete pending IME reports before leaving the mode. Do not grade stale frames.
  for (const job of state.pendingEvals) {
    if (job.chinese) commitEvaluation(job, { status: 'unknown', reason: 'Practice restarted' });
  }
  state.mode = modeId;
  renderHabits();
  renderKeyboardHeatmap();
  for (const btn of els.modePills.querySelectorAll('.mode-pill')) {
    btn.classList.toggle('active', btn.dataset.mode === modeId);
  }

  const mode = PRACTICE_MODES[modeId];
  const baseDesc = customPrompt
    ? 'Custom drill generated from your weakest keys.'
    : mode.description;
  els.modeDescription.textContent =
    state.settings.lettersOnly && modeId !== 'ime'
      ? `${baseDesc} • Letters Only (A–Z + Space)`
      : baseDesc;

  state.promptGeneration += 1;
  state.pendingEvals = [];
  state.lastKeyCameraTs = null;
  state.cursor = 0;
  state.currentCharErrored = false;
  state.erroredIndices = new Set();
  state.creditedIndices = new Set();
  state.results = [];
  state.startTime = null;
  state.totalTyped = 0;
  state.correctKeys = 0;
  state.cameraAttempts = 0;
  state.cameraMatches = 0;
  state.fingerEvaluated = 0;
  state.fingerCorrect = 0;
  state.imeComposing = false;
  if (els.imeStatusBadge) {
    els.imeStatusBadge.dataset.composing = 'false';
    els.imeStatusBadge.textContent = 'IME Ready';
  }
  document.getElementById('metricSpeedLabel').textContent = modeId === 'ime' ? 'Keys / min' : 'WPM';

  if (modeId === 'sandbox' || modeId === 'ime') {
    state.targetText = '';
  } else if (modeId === 'articles') {
    if (state.articles.length > 0) refreshArticleRecommendations(false);
    const a = getSelectedArticle();
    state.targetText = a
      ? formatPromptText(a.text)
      : 'Open-source article library is loading. You can also click + Wikipedia or + Paste.';
  } else if (modeId === 'anchor') {
    state.targetText = formatPromptText(getCurrentAnchorDrill().prompt);
  } else if (customPrompt) {
    state.targetText = formatPromptText(customPrompt);
  } else {
    state.targetText = formatPromptText(mode.prompts[state.promptIdx % mode.prompts.length]);
  }

  if (els.articleBar) els.articleBar.hidden = modeId !== 'articles';
  if (els.imePanel) els.imePanel.hidden = modeId !== 'ime';
  if (modeId === 'articles') renderArticleMeta();
  if (modeId === 'ime') {
    updateImeSummary();
    // Load on first use. Do not steal focus from the V2 preparation field.
    if (els.cangjieFrame?.getAttribute && !els.cangjieFrame.getAttribute('src')) {
      els.cangjieFrame.src = './training-v2/index.html?embedded=1';
    }
  }

  syncLettersOnlyUI();
  updateAnchorStatusBadge();
  renderPrompt();
  highlightTargetKey();
  updateMetrics();
}

function renderPrompt() {
  if (state.mode === 'sandbox' || state.mode === 'ime') {
    if (state.results.length === 0) {
      els.promptText.innerHTML =
        state.mode === 'ime'
          ? '<span class="muted">Physical keystroke grades will appear here as you type Chinese above…</span>'
          : state.settings.lettersOnly
            ? '<span class="muted">Type any letters (A–Z) or Space…</span>'
            : '<span class="muted">Type any letters, punctuation, or Space…</span>';
      return;
    }
    const tail = state.results.slice(-48);
    const groups = groupPromptWordIndices(tail.length, (i) => tail[i].char);
    els.promptText.innerHTML = groups
      .map((indices) => {
        const inner = indices
          .map((i) => {
            const item = tail[i];
            const isSpace = item.char === ' ';
            const display = isSpace ? '·' : escapeHtml(item.char);
            const cls = item.cls || 'unknown';
            return `<span class="ch${isSpace ? ' ch-space' : ''} ${cls}">${display}</span>`;
          })
          .join('');
        return `<span class="prompt-word">${inner}</span>`;
      })
      .join('');
    return;
  }

  const chars = state.targetText.split('');
  const groups = groupPromptWordIndices(chars.length, (i) => chars[i]);
  els.promptText.innerHTML = groups
    .map((indices) => {
      const inner = indices
        .map((idx) => {
          const ch = chars[idx];
          const isSpace = ch === ' ';
          const spaceCls = isSpace ? ' ch-space' : '';
          const display = isSpace ? '·' : escapeHtml(ch);
          if (idx < state.cursor) {
            const res = state.results[idx] || (state.erroredIndices.has(idx) ? 'corrected' : 'unknown');
            return `<span class="ch${spaceCls} ${res}">${display}</span>`;
          }
          if (idx === state.cursor) {
            return `<span class="ch${spaceCls} current${state.currentCharErrored ? ' current-err' : ''}">${display}</span>`;
          }
          return `<span class="ch${spaceCls}">${display}</span>`;
        })
        .join('');
      return `<span class="prompt-word">${inner}</span>`;
    })
    .join('');
}

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function updateMetrics() {
  if (state.startTime && state.correctKeys > 0) {
    const minutes = Math.max((performance.now() - state.startTime) / 60000, 1 / 60);
    const wpm = Math.round(state.correctKeys / (state.mode === 'ime' ? 1 : 5) / minutes);
    els.metricWpm.textContent = String(wpm);
  } else {
    els.metricWpm.textContent = '0';
  }

  els.metricKeyAcc.textContent =
    state.mode !== 'ime' && state.totalTyped > 0 ? `${Math.round((state.correctKeys / state.totalTyped) * 100)}%` : '—';

  const cameraCount = state.cameraMatches + '/' + state.cameraAttempts;
  const coverage = state.cameraAttempts
    ? 'Camera identified a finger on ' + cameraCount + ' presses. Unverified presses are excluded from Finger Acc.'
    : tracker.isRunning ? 'Waiting for camera samples.' : 'Camera off. Finger accuracy is unavailable.';
  document.getElementById('coverage').textContent = coverage;
  els.metricFingerAcc.title = coverage;
  document.getElementById('metricCoverage').textContent = state.cameraAttempts
    ? cameraCount + (tracker.isRunning ? ' seen' : ' · off') : tracker.isRunning ? 'Waiting' : 'Camera off';
  els.metricFingerAcc.textContent =
    state.fingerEvaluated > 0
      ? `${Math.round((state.fingerCorrect / state.fingerEvaluated) * 100)}%`
      : '—';

  const baselineMs = timing.getBaselineMs();
  els.metricDelay.textContent = baselineMs !== null ? `${baselineMs}ms` : '—';
}

// Bad-habit tracker
function recordWrongFinger(code, reasonLabel) {
  let entry = state.habitStats.get(code);
  if (!entry) {
    entry = { wrongCount: 0, wrongFingers: new Map() };
    state.habitStats.set(code, entry);
  }
  entry.wrongCount += 1;
  entry.wrongFingers.set(
    reasonLabel,
    (entry.wrongFingers.get(reasonLabel) || 0) + 1
  );
  renderHabits();
}

function renderHabits() {
  const fingerEntries = Array.from(state.habitStats.entries())
    .sort((a, b) => b[1].wrongCount - a[1].wrongCount)
    .slice(0, 6);

  els.drillWeakBtn.disabled = !weakDrillKeys().length;

  if (state.activeHabitsTab === 'delays') {
    const delays = timing.getSuspiciousDelays(6);
    if (delays.length === 0) {
      els.habitsList.innerHTML =
        '<li class="habits-empty">No repeated pauses or key overlaps yet. Spaces and IME character boundaries are excluded.</li>';
      return;
    }

    els.habitsList.innerHTML = delays
      .map((stat) => {
        const prev = KEYS[stat.prevCode];
        const curr = KEYS[stat.currCode];
        const tag = stat.overlaps ? `${stat.overlaps}× overlap` : `${stat.pauses}× pause`;
        return `
          <li class="habit-item">
            <div>
              <span class="habit-key-badge">${escapeHtml(prev.label === 'Space' ? '␣' : prev.label)}→${escapeHtml(curr.label === 'Space' ? '␣' : curr.label)}</span>
              Median <strong>${stat.medianIki}ms</strong> <span class="muted">(${stat.count} samples)</span>
            </div>
            <span class="habit-count">${tag}</span>
          </li>
        `;
      })
      .join('');
    return;
  }

  if (fingerEntries.length === 0) {
    els.habitsList.innerHTML =
      '<li class="habits-empty">No finger mismatches detected in this mode. Practise with the camera on.</li>';
    return;
  }

  els.habitsList.innerHTML = fingerEntries
    .map(([code, stat]) => {
      const key = KEYS[code];
      const topWrong = Array.from(stat.wrongFingers.entries()).sort((a, b) => b[1] - a[1])[0];
      const wrongLabel = FINGERS[topWrong[0]]?.label || topWrong[0];
      const expectedLabel = key.expectedFingers.map((id) => FINGERS[id].label).join(' / ');
      return `
        <li class="habit-item">
          <div>
            <span class="habit-key-badge">${escapeHtml(key.label === 'Space' ? '␣' : key.label)}</span>
            Used <strong>${escapeHtml(wrongLabel)}</strong> instead of <strong>${escapeHtml(expectedLabel)}</strong>
          </div>
          <span class="habit-count">${stat.wrongCount}×</span>
        </li>
      `;
    })
    .join('');
}

function weakDrillKeys() {
  const history = getRecommendedKeyTargets(state.lifetimeStats, {
    mode: 'errors', sessionType: state.mode === 'ime' ? 'zh' : 'en', limit: 5,
  });
  const recent = Array.from(state.habitStats.entries())
    .sort((a, b) => b[1].wrongCount - a[1].wrongCount)
    .slice(0, 5)
    .map(([code]) => KEYS[code].char)
    .filter((ch) => (state.settings.lettersOnly ? /^[a-z]$/.test(ch) : ch !== ' '));

  return [...new Set([...recent, ...history.map(k => k.char)])].slice(0, 5);
}

function buildWeakKeyDrill() {
  const topKeys = weakDrillKeys();
  if (topKeys.length === 0) return;

  const chunks = [];
  for (let i = 0; i < 8; i++) {
    let chunk = '';
    for (let j = 0; j < 4; j++) {
      chunk += topKeys[(i * 3 + j) % topKeys.length];
    }
    chunks.push(chunk);
  }
  setMode('habits', chunks.join(' '));
}

const trials = [
  ['KeyP', 'R-Pinky'], ['KeyY', 'L-Index'], ['KeyC', 'L-Middle'],
  ['KeyP', 'R-Ring'], ['KeyY', 'R-Index'], ['KeyC', 'L-Index'],
];
const checkButton = document.getElementById('checkFingers');
const checkPrompt = document.getElementById('checkPrompt');
const checkResults = document.getElementById('checkResults');
let check = null;

const reachTrials = [
  ['KeyU', 'R-Index'], ['KeyL', 'R-Pinky'], ['KeyP', 'R-Pinky'],
  ['KeyU', 'R-Middle'], ['KeyL', 'R-Ring'], ['KeyP', 'R-Ring'],
];
const adjacentTrials = [
  ['KeyI', 'R-Middle'], ['KeyK', 'R-Ring'], ['KeyM', 'R-Index'],
  ['KeyI', 'R-Ring'], ['KeyK', 'R-Middle'], ['KeyM', 'R-Middle'],
];
const trialGroup = document.getElementById('trialGroup');

function showTrial() {
  const [code, finger] = check.keys[check.index % check.keys.length];
  checkPrompt.textContent = ' Tap ' + KEYS[code].label + ' with your ' + FINGERS[finger].label +
    ' (' + (check.index + 1) + '/12). Return to home row after each tap.';
}

function toggleCheck() {
  if (check) {
    check = null;
    trialGroup.disabled = false;
    timing.clearActive();
    checkButton.textContent = 'Check finger accuracy';
    checkPrompt.textContent = ' Check stopped.';
    return;
  }
  if (!tracker.isRunning || !state.calibrated || tracker.lastHands.length !== 2 || state.calibMode) {
    checkPrompt.textContent = ' Start camera, align the grid and show both hands, then try again.';
    return;
  }
  check = { index: 0, rows: [], revision: tracker.revision, keys: trialGroup.value === 'reach' ? reachTrials : trialGroup.value === 'adjacent' ? adjacentTrials : trials };
  trialGroup.disabled = true;
  checkButton.textContent = 'Stop check';
  checkResults.textContent = '';
  showTrial();
}

function trialPress(ev) {
  const run = check;
  const [code, requested] = run.keys[run.index % run.keys.length];
  if (run.waiting || ev.code !== code) return;
  run.waiting = true;
  const ts = pressTime(ev);
  const delay = state.settings.cameraDelayMs;
  const target = ts + delay;
  checkPrompt.textContent = ' Checking… return to home row.';
  setTimeout(() => {
    if (check !== run) return;
    if (!tracker.isRunning || tracker.revision !== run.revision || !state.calibrated) {
      toggleCheck();
      checkPrompt.textContent = ' Camera or grid changed. Restart the check.';
      return;
    }
    const pred = tracker.predictFingerInWindow(code, target - CAM_WINDOW_MS, target + CAM_WINDOW_MS, target);
    const seen = pred.predictedFinger;
    run.index++;
    const line = KEYS[code].label + ' requested ' + requested + ' → ' + (seen || 'unverified');
    const offsets = Array.from({ length: 16 }, (_, i) => {
      const t = ts + i * 20;
      return tracker.predictFingerInWindow(code, t - 70, t + 70, t).predictedFinger || null;
    });
    const row = { code, requested, seen: seen || null, delay, offsets, trial: run.index };
    run.rows.push(row);
    emitTelemetry('trial', { ...row,
      reason: pred.reason, diag: tracker.inspectPressWindow(code, ts, target - 70, target + 70) }, line);
    const { matches, unknown, suggestion } = compareTrials(run.rows);
    checkResults.textContent = line + ' · ' + matches + ' matched · ' +
      (run.index - matches - unknown) + ' mismatched · ' + unknown + ' unverified';
    run.waiting = false;
    if (run.index < 12) showTrial();
    else {
      toggleCheck();
      checkPrompt.textContent = ' Finished. Results assume you used each requested finger.' +
        (suggestion === null ? ' No consistent delay change found.'
          : ' Both passes improved. Try ' + suggestion + ' ms camera delay and repeat.');
    }
  }, Math.max(700, delay + 100));
}

function pressTime(ev) {
  const now = performance.now();
  return ev.timeStamp > 0 && ev.timeStamp <= now && now - ev.timeStamp < 1000 ? ev.timeStamp : now;
}

// Keystroke handler
function isChinesePracticeTarget(target) {
  if (target === els.imeInput) return true;
  if (target?.id !== 'entry' || !target.ownerDocument || target.disabled) return false;
  try { return target.ownerDocument === els.cangjieFrame?.contentDocument; }
  catch { return false; }
}

// Same-origin embedding lets physical presses share the camera's clock while
// V2 retains sole ownership of native IME selection and Chinese correctness.
function getChineseFingerContext() {
  try {
    return state.mode === 'ime' ? els.cangjieFrame?.contentWindow?.getCangjieFingerContext?.() || null : null;
  } catch { return null; }
}

function attachCangjieFrame() {
  let frameDoc;
  try { frameDoc = els.cangjieFrame?.contentDocument; } catch { return; }
  if (!frameDoc || frameDoc.fingerSenseAttached) return;
  frameDoc.fingerSenseAttached = true;
  frameDoc.documentElement?.classList.add('embedded');
  const frameMain = frameDoc.querySelector?.('main');
  if (frameMain && typeof ResizeObserver !== 'undefined') {
    const resize = new ResizeObserver(() => {
      const height = Math.max(660, Math.ceil(frameMain.getBoundingClientRect().height) + 24);
      if (els.cangjieFrame.style.height !== height + 'px') els.cangjieFrame.style.height = height + 'px';
    });
    resize.observe(frameMain);
    els.cangjieFrame.addEventListener('load', () => resize.disconnect(), {once:true});
  }

  frameDoc.addEventListener('cangjie-character', ev => {
    if (state.mode !== 'ime' || !ev.detail?.runId) return;
    const detail = {...ev.detail};
    emitTelemetry('chinese-character', detail,
      'Chinese character ' + detail.char + ' (' + detail.seconds.toFixed(2) + 's)');
    if (videoCache.active) videoCache.recordEvent({type:'chinese-character', ...detail});
  });
  const relay = handler => ev => {
    if (state.mode !== 'ime' || (handler === handleKeyDown && !isChinesePracticeTarget(ev.target))) return;
    handler({
      code: ev.code, key: ev.key, keyCode: ev.keyCode, isComposing: ev.isComposing,
      ctrlKey: ev.ctrlKey, altKey: ev.altKey, metaKey: ev.metaKey, repeat: ev.repeat,
      target: ev.target, timeStamp: performance.now(), preventDefault() {},
    });
  };
  frameDoc.addEventListener('keydown', relay(handleKeyDown));
  frameDoc.addEventListener('keyup', relay(handleKeyUp));
}

function handleKeyDown(ev) {
  const isImeCapture = state.mode === 'ime' && isChinesePracticeTarget(ev.target);
  // Native composition must not score Latin drills. In the dedicated IME
  // textarea, observe physical codes without consuming OS candidate controls.
  if (!isImeCapture && (ev.isComposing || state.imeComposing || ev.keyCode === 229 || ev.key === 'Process')) return;
  if (state.mode === 'ime' && !isImeCapture && !check && !state.calibMode && ev.key !== 'Escape') return;
  // An embedded input can be focused before Enter, during skip review, or after completion.
  const chinese = isImeCapture && ev.target !== els.imeInput ? getChineseFingerContext() : null;
  if (isImeCapture && ev.target !== els.imeInput && !chinese) return;
  if (isImeCapture && (check || state.calibMode)) return;
  if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') {
    state.activeShifts.add(ev.code);
    return;
  }

  // Close modal or cancel calibration with Escape
  if (ev.key === 'Escape') {
    if (els.videoClipModal && !els.videoClipModal.hidden) {
      closeVideoClipModal();
      return;
    }
    if (els.pasteArticleModal && !els.pasteArticleModal.hidden) {
      els.pasteArticleModal.hidden = true;
      return;
    }
    if (!els.ipadModal.hidden) {
      closeModal();
      return;
    }
    if (state.calibMode) {
      cancelCalibrationWizard();
      return;
    }
  }

  if (isImeCapture && (ev.code === 'Escape' || ev.code === 'Enter' || /^Digit/.test(ev.code))) {
    timing.interrupt();
    return;
  }
  // Ignore shortcuts or when modal/form control is focused
  if (ev.ctrlKey || ev.altKey || ev.metaKey || ev.repeat) return;
  if (!els.ipadModal.hidden) return;
  if (els.pasteArticleModal && !els.pasteArticleModal.hidden) return;
  if (els.videoClipModal && !els.videoClipModal.hidden) return;

  const tag = ev.target?.tagName;
  const inputType = ev.target?.type;
  if (
    !isImeCapture &&
    (tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      (tag === 'INPUT' && !['range', 'checkbox', 'button'].includes(inputType)))
  ) {
    return;
  }

  if (!isImeCapture && (ev.code === 'Space' || ev.code === 'Slash')) {
    ev.preventDefault();
  }

  if (check) {
    if (ev.key === 'Escape') toggleCheck();
    else trialPress(ev);
    return;
  }

  // Guided Auto-Fit Hands (Home Row ASDF JKL; + Space)
  if (state.calibMode === 'home-row') {
    if (ev.code === 'Space') {
      const res = fitCornersFromHomeRow(tracker.lastHands, els.canvas.width, els.canvas.height);
      if (!res) {
        updateCalibrationBanner(
          'No hands detected — keep both hands visible on ASDF JKL; and press Space again'
        );
        return;
      }
      if (res.shouldSwapHands) {
        state.settings.swapHands = !state.settings.swapHands;
        els.toggleSwapHands.checked = state.settings.swapHands;
        applyTrackerOrientation({ swapHands: state.settings.swapHands });
        saveSettings();
      }
      state.corners = res.corners;
      recomputeHomographies();
      saveCorners();
      cancelCalibrationWizard(
        `Auto-fitted from ${res.handCount} ${res.handCount === 1 ? 'hand' : 'hands'}!`
      );
    }
    return;
  }

  // Guided Tap-4-Keys calibration intercepts anchor presses
  if (state.calibMode === 'tap') {
    const anchor = CALIBRATION_ANCHORS[state.calibStep];
    if (anchor && ev.code === anchor.code) {
      const tip = tracker.getCalibrationFingertip(anchor.code);
      if (tip) {
        commitCalibrationStep({ x: tip.x, y: tip.y });
      } else {
        updateCalibrationBanner(
          `No hand detected — keep your hand visible over ${anchor.label} and press ${anchor.label} again`
        );
      }
    }
    return;
  }

  if (ev.key === 'Backspace') {
    timing.interrupt();
    if (isImeCapture) return; // let native OS IME handle Backspace inside textarea
    ev.preventDefault();
    if (state.mode === 'sandbox') {
      const removed = state.results.pop();
      state.pendingEvals = state.pendingEvals.filter((job) => job.resultRef !== removed);
      renderPrompt();
      return;
    }
    if (state.currentCharErrored) {
      state.currentCharErrored = false;
      state.erroredIndices.add(state.cursor);
    } else if (state.cursor > 0) {
      state.cursor -= 1;
      state.erroredIndices.add(state.cursor);
      if (state.creditedIndices.delete(state.cursor)) {
        state.correctKeys = Math.max(0, state.correctKeys - 1);
      }
      delete state.results[state.cursor];
      state.currentCharErrored = false;
    }
    state.pendingEvals = state.pendingEvals.filter((job) => job.resultIdx < state.cursor);
    renderPrompt();
    highlightTargetKey();
    return;
  }

  const keyInfo = KEYS[ev.code];
  if (!keyInfo) return;
  if (
    state.mode === 'sandbox' &&
    state.settings.lettersOnly &&
    keyInfo.char !== ' ' &&
    !/^[a-z]$/.test(keyInfo.char)
  ) {
    return;
  }
  if (state.calibMode) return;
  if (state.mode !== 'sandbox' && state.mode !== 'ime' && state.cursor >= state.targetText.length) return;

  // In Anchor Drill mode, ignore the anchor key itself so holding it doesn't count as a typo
  if (state.mode === 'anchor') {
    const drill = getCurrentAnchorDrill();
    if (ev.code === drill.anchorCode) {
      timing.activeDown.set(ev.code, { downTs: performance.now(), keyInfo });
      updateAnchorStatusBadge();
      return;
    }
  }

  if (!state.startTime) {
    state.startTime = performance.now();
  }

  const now = pressTime(ev);
  const targetTs = now + state.settings.cameraDelayMs;
  const previousTargetTs = state.lastKeyCameraTs;
  // A camera frame belongs to the nearest key event, including mistyped keys.
  // Do not let a later press contaminate an earlier press's look-ahead window.
  if (previousTargetTs !== null) {
    const boundary = (previousTargetTs + targetTs) / 2;
    for (const pending of state.pendingEvals) pending.endTs = Math.min(pending.endTs, boundary);
  }
  state.lastKeyCameraTs = targetTs;
  const timingPred = timing.recordKeyDown(ev.code, now, state.activeShifts, chinese);

  // Anchor enforcement check
  let anchorLiftedMsg = null;
  if (state.mode === 'anchor' && ev.code !== 'Space') {
    const drill = getCurrentAnchorDrill();
    if (!timing.isKeyHeld(drill.anchorCode)) {
      anchorLiftedMsg = `Lifted anchor ${drill.anchorLabel} — keep ${drill.anchorLabel} held with ${drill.anchorFinger}!`;
    }
  }

  const keyChar = keyInfo.char;
  const seq = ++state.evalSeq;
  state.lastEvalSeq = seq;

  const scheduleOrCommit = (resultIdx, resultRef, extra = {}) => {
    const job = {
      seq,
      code: ev.code,
      keyInfo,
      timingPred,
      anchorLiftedMsg,
      mode: state.mode,
      chinese,
      promptGeneration: state.promptGeneration,
      resultIdx,
      resultRef,
      t0: now,
      targetTs,
      startTs: Math.max(targetTs - CAM_WINDOW_MS, previousTargetTs === null ? -Infinity : (previousTargetTs + targetTs) / 2),
      endTs: targetTs + CAM_WINDOW_MS,
      deadline: now + Math.max(state.settings.analysisWaitMs, state.settings.cameraDelayMs + CAM_WINDOW_MS),
      usedCamera: tracker.isRunning,
      trackingRevision: tracker.revision,
      ...extra,
    };

    if (job.chinese) {
      try {
        els.cangjieFrame?.contentWindow?.queueCangjieFinger?.({
          chinese: job.chinese, code: job.code, seq: job.seq, pressTs: job.t0, usedCamera: job.usedCamera,
        });
      } catch { /* the frame may have navigated */ }
    }
    // Keep keydown order even when an IME commit precedes the camera verdict.
    if (videoCache.active) {
      job.clipRecords = videoCache.recordEvent({
        code: job.code, key: keyInfo.label, expectedFingers: keyInfo.expectedFingers,
        seq, usedCamera: job.usedCamera, timingKind: timingPred?.kind, boundary: timingPred?.boundary,
        mode: job.mode, chinese: job.chinese, timingStatus: timingPred?.status ?? null,
        iki: timingPred?.iki ?? null, cameraDelayMs: Math.round(targetTs - now),
        predictedFinger: null, status: 'unknown', camStatus: 'unknown',
        reason: 'No completed evaluation at export',
      }, now);
    }
    if (tracker.isRunning) {
      // Delay only finger feedback; the key event advances practice immediately.
      state.pendingEvals.push(job);
      const preliminaryCam = { status: 'unknown', reason: 'Checking camera…' };
      updateSignalChips(preliminaryCam, timingPred);
      els.signalCamera.textContent = 'Camera: Checking…';
      els.feedbackBanner.dataset.status =
        anchorLiftedMsg || timingPred?.status === 'violation'
          ? 'wrong'
          : 'idle';
      els.feedbackKey.textContent = keyInfo.label === 'Space' ? '␣' : keyInfo.label;
      els.feedbackTitle.textContent =
        anchorLiftedMsg || timingPred?.message || `Pressed ${keyInfo.label}`;
      els.feedbackMeta.textContent = `Checking cached frames around this press (about ${((job.deadline - now) / 1000).toFixed(1)}s)…`;
      els.feedbackConfidence.textContent = 'Tracking…';
      return;
    }

    commitEvaluation(job, { status: 'unknown', reason: 'Camera off' });
  };

  if (state.mode === 'sandbox' || state.mode === 'ime') {
    state.totalTyped += 1;
    state.correctKeys += 1;
    const item = { char: keyChar, cls: 'unknown' };
    state.results.push(item);
    scheduleOrCommit(null, item);
  } else {
    const idx = state.cursor;
    const expectedChar = state.targetText[idx]?.toLowerCase();
    const isRightKey = keyChar === expectedChar;
    const alreadyErrored = state.erroredIndices.has(idx);

    if (isRightKey) {
      if (!alreadyErrored) {
        state.totalTyped += 1;
        state.correctKeys += 1;
        state.creditedIndices.add(idx);
        state.results[idx] = 'unknown';
      } else {
        // Backspaced or previously mistyped: mark with corrected color and keep it counted as wrong.
        state.results[idx] = 'corrected';
      }
      state.currentCharErrored = false;
      state.cursor += 1;
      scheduleOrCommit(idx, null, { wasCorrected: alreadyErrored });
    } else if (keyChar === ' ' && expectedChar !== ' ') {
      // Space mid-word: skip only the rest of this word and stay aligned to the next word
      state.totalTyped += 1;
      const nextSpace = state.targetText.indexOf(' ', state.cursor);
      const endOfWord = nextSpace === -1 ? state.targetText.length : nextSpace;
      for (let i = state.cursor; i < endOfWord; i++) {
        state.results[i] = 'err';
        state.erroredIndices.add(i);
      }
      if (nextSpace !== -1) {
        state.results[nextSpace] = 'unknown';
        state.cursor = nextSpace + 1;
      } else {
        state.cursor = state.targetText.length;
      }
      state.currentCharErrored = false;
      // No aligned frame exists yet. Keep a key miss separate from camera verdicts.
      updateSignalChips({ status: 'unknown' }, timingPred);
      if (tracker.isRunning) els.signalCamera.textContent = 'Camera: Not graded';
      els.feedbackBanner.dataset.status = 'key-error';
      els.feedbackKey.textContent = keyInfo.label === 'Space' ? '␣' : keyInfo.label;
      els.feedbackTitle.textContent = 'Skipped rest of word — aligned to next word';
      els.feedbackMeta.textContent = 'Keep typing from the next word.';
      els.feedbackConfidence.textContent = 'Next word';
      flashKey(ev.code, 'flash-err');
    } else {
      // Wrong key: stay on the current character so the rest of the sentence never shifts out of sync
      state.totalTyped += 1;
      state.erroredIndices.add(idx);
      state.currentCharErrored = true;
      // No aligned frame exists yet. Keep a key miss separate from camera verdicts.
      updateSignalChips({ status: 'unknown' }, timingPred);
      if (tracker.isRunning) els.signalCamera.textContent = 'Camera: Not graded';
      els.feedbackBanner.dataset.status = 'key-error';
      els.feedbackKey.textContent = keyInfo.label === 'Space' ? '␣' : keyInfo.label;
      els.feedbackTitle.textContent = `Wrong key: pressed "${keyInfo.label}", expected "${expectedChar === ' ' ? 'Space' : expectedChar.toUpperCase()}"`;
      els.feedbackMeta.textContent = expectedChar === ' ' ? 'Press Space to continue.'
        : `Press ${expectedChar.toUpperCase()} to continue or Space to skip the word.`;
      els.feedbackConfidence.textContent = 'Key miss';
      flashKey(ev.code, 'flash-err');
    }

    if (state.cursor >= state.targetText.length) {
      state.promptIdx += 1;
      const doneGen = state.promptGeneration;
      setTimeout(() => {
        if (
          state.mode !== 'sandbox' &&
          state.promptGeneration === doneGen &&
          state.cursor >= state.targetText.length
        ) {
          if (state.mode === 'articles') {
            advanceToNextRecommendedArticle();
          }
          setMode(state.mode);
        }
      }, Math.max(320, state.settings.analysisWaitMs, state.settings.cameraDelayMs + CAM_WINDOW_MS) + 60);
    }
  }

  renderPrompt();
  highlightTargetKey();
  updateMetrics();
}

function handleKeyUp(ev) {
  if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') {
    state.activeShifts.delete(ev.code);
    return;
  }
  timing.recordKeyUp(ev.code, pressTime(ev));
  if (state.mode === 'anchor') {
    updateAnchorStatusBadge();
  }
}

function updateVideoCacheUI() {
  const status = videoCache.getStatus();
  const mins = Number(els.videoCacheMinutes?.value) || 3;
  if (els.toggleVideoCacheBtn) {
    els.toggleVideoCacheBtn.textContent = status.active ? 'Stop Cache' : `Start ${mins}m Cache`;
    els.toggleVideoCacheBtn.classList?.toggle?.('btn-active', status.active);
  }
  if (els.saveVideoClipBtn) {
    els.saveVideoClipBtn.disabled = !status.active;
  }
  if (els.videoCacheStatus) {
    els.videoCacheStatus.dataset.recording = String(status.active);
    if (status.active) {
      const mb = (status.approxBytes / (1024 * 1024)).toFixed(1);
      els.videoCacheStatus.textContent = `● ${formatRelTime(status.durationMs).slice(0, 5)} / ${formatRelTime(status.maxDurationMs).slice(0, 5)} · ${mb} MB`;
    } else {
      els.videoCacheStatus.textContent = 'Cache off';
    }
  }
}

function stopVideoCacheRecording() {
  videoCache.stop();
  if (videoCacheUiTimer !== null && typeof clearInterval === 'function') {
    clearInterval(videoCacheUiTimer);
    videoCacheUiTimer = null;
  }
  if (videoCacheStream) {
    for (const track of videoCacheStream.getTracks()) {
      track.stop();
    }
    videoCacheStream = null;
  }
  updateVideoCacheUI();
}

function closeVideoClipModal() {
  if (els.clipPreviewVideo) {
    els.clipPreviewVideo.pause?.();
  }
  if (els.videoClipModal) {
    els.videoClipModal.hidden = true;
  }
}

function buildAstraKeylogJson() {
  if (!lastClip) return null;
  return {
    format: 'fingersense-clip-v1',
    note: 'Times are relative to clip start. Add cameraDelayMs to keydown relMs to estimate the corresponding video frame. Add overlayStartMs for the REC clock.',
    timestampBasis: 'keydown',
    overlayStartMs: lastClip.overlayStartMs,
    exportedAt: new Date().toISOString(),
    durationMs: lastClip.durationMs,
    durationText: formatRelTime(lastClip.durationMs),
    mimeType: lastClip.mimeType,
    includeOverlay: lastClipIncludeOverlay,
    camera: {
      width: els.canvas.width,
      height: els.canvas.height,
      rotation: state.settings.rotation,
      mirrorX: state.settings.mirrorX,
      swapHands: state.settings.swapHands,
      zoom: state.settings.zoom,
      cameraDelayMs: state.settings.cameraDelayMs,
      fps: tracker.fps,
    },
    calibrationCorners: state.corners,
    eventsCount: lastClip.events.length,
    events: lastClip.events,
  };
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Modal helpers
function openModal() {
  els.ipadModal.hidden = false;
}

function closeModal() {
  els.ipadModal.hidden = true;
}

function syncViewControls() {
  els.rotateBtn.textContent = `Rotate: ${state.settings.rotation}°`;
  els.zoomSlider.value = String(state.settings.zoom);
  els.zoomValue.textContent = `${state.settings.zoom.toFixed(1)}×`;
}

function initCameraPanelToggle() {
  const button = document.getElementById('toggleCameraPanelBtn');
  const panel = document.getElementById('cameraPanel');
  const content = document.getElementById('cameraPanelContent');
  const workspace = document.querySelector('.workspace');
  function setCollapsed(collapsed) {
    content.hidden = collapsed;
    panel.classList.toggle('is-collapsed', collapsed);
    workspace.classList.toggle('camera-collapsed', collapsed);
    button.setAttribute('aria-expanded', String(!collapsed));
    button.textContent = collapsed ? 'Show Camera Panel' : 'Hide Camera Panel';
    try { localStorage.setItem('fingersense.cameraCollapsed', String(collapsed)); } catch {}
  }
  let collapsed = false;
  try { collapsed = localStorage.getItem('fingersense.cameraCollapsed') === 'true'; } catch {}
  setCollapsed(collapsed);
  button.addEventListener('click', () => {
    setCollapsed(!content.hidden);
    button.blur();
  });
}

// Boot
function init() {
  initCameraPanelToggle();
  initKeyboardSizing();
  trialGroup.addEventListener('change', () => {
    checkPrompt.textContent = '12 guided taps. Use the requested finger, including the alternate fingers.';
    checkResults.textContent = '';
    trialGroup.blur();
  });
  checkButton.addEventListener('click', () => {
    checkButton.blur();
    toggleCheck();
  });
  // Apply saved settings
  els.toggleMirror.checked = state.settings.mirrorX;
  els.toggleSwapHands.checked = state.settings.swapHands;
  els.toggleShowGrid.checked = state.settings.showGrid;
  syncViewControls();
  applyTrackerOrientation({
    mirrorX: state.settings.mirrorX,
    rotation: state.settings.rotation,
    zoom: state.settings.zoom,
    panX: state.settings.panX,
    panY: state.settings.panY,
    swapHands: state.settings.swapHands,
  }, true);

  recomputeHomographies();
  syncConfirmGridButton();
  buildKeyboardUI();
  syncLettersOnlyUI();
  setupCanvasInteractions();
  setMode('habits');
  renderHabits();
  populateCameraList(state.settings.deviceId);

  // Wire controls
  els.toggleCameraBtn.addEventListener('click', handleToggleCamera);
  els.refreshCamerasBtn.addEventListener('click', () => {
    els.refreshCamerasBtn.blur();
    populateCameraList();
  });
  els.cameraSelect.addEventListener('change', handleCameraSwitch);
  els.cameraDelay.value = String(state.settings.cameraDelayMs);
  els.cameraDelay.addEventListener('change', () => {
    state.settings.cameraDelayMs = Math.max(0, Math.min(1500, Number(els.cameraDelay.value) || 0));
    els.cameraDelay.value = String(state.settings.cameraDelayMs);
    tracker.resetTracking();
    clearSyncSamples();
    saveSettings();
    els.cameraDelay.blur();
  });
  els.analysisWait.value = String(state.settings.analysisWaitMs);
  els.analysisWait.addEventListener('change', () => {
    state.settings.analysisWaitMs = Math.max(150, Math.min(2000, Number(els.analysisWait.value) || 300));
    els.analysisWait.value = String(state.settings.analysisWaitMs);
    saveSettings();
    els.analysisWait.blur();
  });
  if (els.autoSyncDelayBtn) {
    els.autoSyncDelayBtn.addEventListener('click', () => {
      const suggested = suggestedDelayMs(state.arrivalDeltas);
      if (suggested === null) return;
      state.settings.cameraDelayMs = suggested;
      els.cameraDelay.value = String(suggested);
      tracker.resetTracking();
      saveSettings();
      emitTelemetry(
        'sync',
        { cameraDelayMs: suggested, samples: state.arrivalDeltas.length },
        `=== AUTO-SYNCED CAMERA DELAY: ${suggested}ms (median of ${state.arrivalDeltas.length} reaches) ===`,
        'good'
      );
      clearSyncSamples();
      els.autoSyncDelayBtn.blur();
    });
  }
  els.confirmGridBtn.addEventListener('click', () => {
    if (tracker.isRunning && state.H_imgToKey) {
      tracker.resetTracking();
      clearSyncSamples();
      saveCorners();
    }
    els.confirmGridBtn.blur();
  });

  els.rotateBtn.addEventListener('click', () => {
    state.settings.rotation = (state.settings.rotation + 90) % 360;
    applyTrackerOrientation({ rotation: state.settings.rotation });
    syncViewControls();
    saveSettings();
    els.rotateBtn.blur();
  });
  els.toggleMirror.addEventListener('change', () => {
    state.settings.mirrorX = els.toggleMirror.checked;
    applyTrackerOrientation({ mirrorX: state.settings.mirrorX });
    saveSettings();
    els.toggleMirror.blur();
  });
  els.toggleSwapHands.addEventListener('change', () => {
    state.settings.swapHands = els.toggleSwapHands.checked;
    applyTrackerOrientation({ swapHands: state.settings.swapHands });
    saveSettings();
    els.toggleSwapHands.blur();
  });
  els.toggleShowGrid.addEventListener('change', () => {
    state.settings.showGrid = els.toggleShowGrid.checked;
    saveSettings();
    els.toggleShowGrid.blur();
  });
  els.zoomSlider.addEventListener('input', () => {
    state.settings.zoom = Number(els.zoomSlider.value);
    els.zoomValue.textContent = `${state.settings.zoom.toFixed(1)}×`;
    applyTrackerOrientation({ zoom: state.settings.zoom });
  });
  els.zoomSlider.addEventListener('change', () => {
    saveSettings();
    els.zoomSlider.blur();
  });
  els.zoomSlider.addEventListener('pointerup', () => {
    els.zoomSlider.blur();
  });
  els.promptCard.addEventListener('click', () => {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
      active.blur?.();
    }
  });
  els.resetViewBtn.addEventListener('click', () => {
    state.settings.rotation = 0;
    state.settings.zoom = 1.0;
    state.settings.panX = 0;
    state.settings.panY = 0;
    applyTrackerOrientation({ rotation: 0, zoom: 1.0, panX: 0, panY: 0 });
    syncViewControls();
    saveSettings();
    els.resetViewBtn.blur();
  });

  // Rolling 3-minute video cache controls
  if (els.videoCacheMinutes) {
    els.videoCacheMinutes.addEventListener('change', () => {
      const mins = Number(els.videoCacheMinutes.value) || 3;
      videoCache.setMaxDurationMs(mins * 60_000);
      updateVideoCacheUI();
      els.videoCacheMinutes.blur();
    });
  }
  if (els.toggleVideoCacheBtn) {
    els.toggleVideoCacheBtn.addEventListener('click', () => {
      els.toggleVideoCacheBtn.blur();
      if (videoCache.active) {
        stopVideoCacheRecording();
        return;
      }
      if (!tracker.isRunning) {
        setStatus('Start camera before caching video', 'error');
        return;
      }
      try {
        const mins = Number(els.videoCacheMinutes?.value) || 3;
        videoCache.setMaxDurationMs(mins * 60_000);
        lastClipIncludeOverlay = Boolean(els.videoCacheOverlay?.checked);
        const sourceCanvas = lastClipIncludeOverlay ? els.canvas : tracker.workCanvas;
        if (!sourceCanvas?.captureStream) {
          throw new Error('canvas.captureStream not supported in this browser');
        }
        videoCacheStream = sourceCanvas.captureStream(24);
        videoCache.start(videoCacheStream);
        videoCacheUiTimer = setInterval(updateVideoCacheUI, 500);
        updateVideoCacheUI();
      } catch (err) {
        console.error('Failed to start video cache:', err);
        setStatus(`Cache error: ${err?.message || 'unsupported'}`, 'error');
        stopVideoCacheRecording();
      }
    });
  }
  if (els.saveVideoClipBtn) {
    els.saveVideoClipBtn.addEventListener('click', async () => {
      els.saveVideoClipBtn.blur();
      els.saveVideoClipBtn.disabled = true;
      els.saveVideoClipBtn.textContent = 'Saving…';
      try {
        const clip = await videoCache.exportClip();
        if (!clip || !clip.blob) return;
        lastClip = clip;
        if (lastClipUrl) URL.revokeObjectURL(lastClipUrl);
        lastClipUrl = URL.createObjectURL(clip.blob);
        if (els.clipPreviewVideo) {
          els.clipPreviewVideo.src = lastClipUrl;
        }
        if (els.clipMeta) {
          const mb = (clip.approxBytes / (1024 * 1024)).toFixed(2);
          els.clipMeta.textContent = `Duration: ${formatRelTime(clip.durationMs)} · Size: ${mb} MB · Synced keypresses: ${clip.events.length} · ${lastClipIncludeOverlay ? 'With overlay + REC timer' : 'Clean raw video'}`;
        }
        if (els.videoClipModal) {
          els.videoClipModal.hidden = false;
        }
        // Auto-save .webm + synced .json into clips/ and log paths in session-log.jsonl
        if (typeof fetch === 'function') {
          const clipId = `clip-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
          const keylogDoc = buildAstraKeylogJson();
          Promise.all([
            fetch(`/api/clip-video?name=${encodeURIComponent(clipId)}`, {
              method: 'POST',
              headers: { 'Content-Type': clip.mimeType || 'video/webm' },
              body: clip.blob,
            }),
            fetch(`/api/clip-keylog?name=${encodeURIComponent(clipId)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(keylogDoc),
            }),
          ])
            .then(([vRes, kRes]) => {
              if (!vRes.ok || !kRes.ok) return;
              const videoPath = `clips/${clipId}.webm`;
              const keylogPath = `clips/${clipId}.json`;
              if (els.clipMeta) {
                els.clipMeta.textContent += ` · Saved to ${videoPath} + .json`;
              }
              emitTelemetry(
                'clip',
                {
                  clipId,
                  videoPath,
                  keylogPath,
                  durationMs: clip.durationMs,
                  eventsCount: clip.events.length,
                  includeOverlay: lastClipIncludeOverlay,
                },
                `=== SAVED CLIP: ${videoPath} + ${keylogPath} (${formatRelTime(clip.durationMs)}, ${clip.events.length} keys) ===`,
                'good'
              );
            })
            .catch(() => {
              // ignore when served statically without server.mjs
            });
        }
      } catch (err) {
        console.error('Failed to export video clip:', err);
        setStatus(`Save clip failed: ${err?.message || 'error'}`, 'error');
      } finally {
        els.saveVideoClipBtn.textContent = 'Save Clip';
        updateVideoCacheUI();
      }
    });
  }
  els.closeClipModalBtn?.addEventListener('click', closeVideoClipModal);
  els.closeClipModalBtn2?.addEventListener('click', closeVideoClipModal);
  els.videoClipModal?.addEventListener('click', (ev) => {
    if (ev.target === els.videoClipModal) closeVideoClipModal();
  });
  els.downloadClipVideoBtn?.addEventListener('click', () => {
    if (!lastClip?.blob) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    triggerBlobDownload(lastClip.blob, `fingersense-clip-${stamp}.webm`);
  });
  els.downloadClipEventsBtn?.addEventListener('click', () => {
    const doc = buildAstraKeylogJson();
    if (!doc) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, `fingersense-keylog-${stamp}.json`);
  });

  els.autoFitHandsBtn.addEventListener('click', () => {
    els.autoFitHandsBtn.blur();
    if (state.calibMode === 'home-row') {
      cancelCalibrationWizard();
    } else {
      startCalibrationWizard('home-row');
    }
  });
  els.twoClickCalibBtn.addEventListener('click', () => {
    els.twoClickCalibBtn.blur();
    if (state.calibMode === 'two-click') {
      cancelCalibrationWizard();
    } else {
      startCalibrationWizard('two-click');
    }
  });
  els.tapCalibBtn.addEventListener('click', () => {
    els.tapCalibBtn.blur();
    if (state.calibMode === 'tap') {
      cancelCalibrationWizard();
    } else {
      startCalibrationWizard('tap');
    }
  });
  els.clickCalibBtn.addEventListener('click', () => {
    els.clickCalibBtn.blur();
    if (state.calibMode === 'click') {
      cancelCalibrationWizard();
    } else {
      startCalibrationWizard('click');
    }
  });
  els.cancelCalibBtn.addEventListener('click', () => {
    els.cancelCalibBtn.blur();
    cancelCalibrationWizard();
  });
  els.resetCornersBtn.addEventListener('click', () => {
    state.corners = DEFAULT_CORNERS.map((p) => ({ ...p }));
    recomputeHomographies();
    invalidateGrid();
    try { localStorage.removeItem(STORAGE_KEY_CALIB); } catch {}
    els.resetCornersBtn.blur();
  });

  const applyFineTune = (btn, opts) => {
    btn.addEventListener('click', () => {
      state.corners = transformCorners(state.corners, els.canvas.width, els.canvas.height, opts);
      recomputeHomographies();
      saveCorners();
      btn.blur();
    });
  };
  applyFineTune(els.tuneWDown, { scaleX: 0.97 });
  applyFineTune(els.tuneWUp, { scaleX: 1.03 });
  applyFineTune(els.tuneHDown, { scaleY: 0.97 });
  applyFineTune(els.tuneHUp, { scaleY: 1.03 });
  applyFineTune(els.tuneTiltCCW, { rotateDeg: -1 });
  applyFineTune(els.tuneTiltCW, { rotateDeg: 1 });

  els.modePills.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.mode-pill');
    if (!btn) return;
    btn.blur();
    setMode(btn.dataset.mode);
  });

  els.toggleLettersOnly?.addEventListener('change', () => {
    setLettersOnly(els.toggleLettersOnly.checked);
    els.toggleLettersOnly.blur();
  });

  els.restartBtn.addEventListener('click', () => {
    els.restartBtn.blur();
    timing.reset();
    setMode(state.mode);
    renderHabits();
  });

  els.nextAnchorDrillBtn.addEventListener('click', () => {
    els.nextAnchorDrillBtn.blur();
    state.anchorDrillIdx = (state.anchorDrillIdx + 1) % ANCHOR_DRILLS.length;
    setMode('anchor');
  });

  els.habitsTabs.addEventListener('click', (ev) => {
    const tab = ev.target.closest('.habit-tab');
    if (!tab) return;
    tab.blur();
    state.activeHabitsTab = tab.dataset.tab;
    for (const el of els.habitsTabs.querySelectorAll('.habit-tab')) {
      el.classList.toggle('active', el.dataset.tab === state.activeHabitsTab);
    }
    renderHabits();
  });

  els.clearHabitsBtn.addEventListener('click', () => {
    state.habitStats.clear();
    timing.reset();
    renderHabits();
    updateMetrics();
    els.clearHabitsBtn.blur();
  });

  els.drillWeakBtn.addEventListener('click', () => {
    els.drillWeakBtn.blur();
    buildWeakKeyDrill();
  });

  if (els.toggleConsoleBtn && els.debugConsolePanel) {
    els.toggleConsoleBtn.addEventListener('click', () => {
      els.debugConsolePanel.hidden = !els.debugConsolePanel.hidden;
      els.toggleConsoleBtn.setAttribute('aria-expanded', String(!els.debugConsolePanel.hidden));
      if (!els.debugConsolePanel.hidden) els.debugConsolePanel.scrollIntoView({behavior:'smooth', block:'start'});
      els.toggleConsoleBtn.blur();
    });
  }
  if (els.markGoodBtn) {
    els.markGoodBtn.addEventListener('click', () => {
      emitTelemetry(
        'feedback',
        {
          verdict: 'GOOD',
          cameraDelayMs: state.settings.cameraDelayMs,
          analysisWaitMs: state.settings.analysisWaitMs,
          zoom: state.settings.zoom,
          rotation: state.settings.rotation,
          fps: tracker.fps,
          handsNow: tracker.lastHands.length,
        },
        `=== USER MARKED: GOOD (delay=${state.settings.cameraDelayMs}ms, wait=${state.settings.analysisWaitMs}ms, zoom=${state.settings.zoom.toFixed(1)}x, fps=${tracker.fps}) ===`,
        'good'
      );
      els.markGoodBtn.blur();
    });
  }
  if (els.markBadBtn) {
    els.markBadBtn.addEventListener('click', () => {
      emitTelemetry(
        'feedback',
        {
          verdict: 'BAD',
          cameraDelayMs: state.settings.cameraDelayMs,
          analysisWaitMs: state.settings.analysisWaitMs,
          zoom: state.settings.zoom,
          rotation: state.settings.rotation,
          fps: tracker.fps,
          handsNow: tracker.lastHands.length,
        },
        `=== USER MARKED: BAD (delay=${state.settings.cameraDelayMs}ms, wait=${state.settings.analysisWaitMs}ms, zoom=${state.settings.zoom.toFixed(1)}x, fps=${tracker.fps}) ===`,
        'bad'
      );
      els.markBadBtn.blur();
    });
  }
  if (els.clearLogBtn) {
    els.clearLogBtn.addEventListener('click', () => {
      if (els.debugConsoleLog) els.debugConsoleLog.innerHTML = '';
      if (typeof fetch === 'function') {
        fetch('/api/log/clear', { method: 'POST' }).catch(() => {});
      }
      els.clearLogBtn.blur();
    });
  }

  els.openIpadModalBtn.addEventListener('click', () => {
    els.openIpadModalBtn.blur();
    openModal();
  });
  els.openIpadModalBtn2.addEventListener('click', () => {
    els.openIpadModalBtn2.blur();
    openModal();
  });
  els.closeIpadModalBtn.addEventListener('click', closeModal);
  els.closeIpadModalBtn2.addEventListener('click', closeModal);
  els.ipadModal.addEventListener('click', (ev) => {
    if (ev.target === els.ipadModal) closeModal();
  });

  document.getElementById('heatmapScope').addEventListener('change', (ev) => {
    renderKeyboardHeatmap();
    ev.target.blur();
  });
  // Keyboard Heatmap / Finger Zones toggle & stats buttons
  if (els.kbViewHeatmap) {
    els.kbViewHeatmap.addEventListener('click', () => {
      state.kbView = 'heatmap';
      renderKeyboardHeatmap();
      els.kbViewHeatmap.blur();
    });
  }
  if (els.kbViewZones) {
    els.kbViewZones.addEventListener('click', () => {
      state.kbView = 'zones';
      renderKeyboardHeatmap();
      els.kbViewZones.blur();
    });
  }
  if (els.exportStatsBtn) {
    els.exportStatsBtn.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state.lifetimeStats, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fingersense-stats-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      els.exportStatsBtn.blur();
    });
  }
  if (els.resetStatsBtn) {
    els.resetStatsBtn.addEventListener('click', () => {
      if (window.confirm('Clear saved finger statistics for English AND Chinese? This cannot be undone.')) {
        resetLifetimeStats();
      }
      els.resetStatsBtn.blur();
    });
  }

  // Open-source article recommender & custom article controls
  populateFocusSelect();
  if (els.articleFocusSelect) {
    els.articleFocusSelect.addEventListener('change', () => {
      state.articleFocus = els.articleFocusSelect.value;
      refreshArticleRecommendations(true);
      if (state.mode === 'articles') setMode('articles');
      els.articleFocusSelect.blur();
    });
  }
  if (els.articleSelect) {
    els.articleSelect.addEventListener('change', () => {
      state.selectedArticleId = els.articleSelect.value;
      if (state.mode === 'articles') setMode('articles');
      els.articleSelect.blur();
    });
  }
  if (els.nextArticleBtn) {
    els.nextArticleBtn.addEventListener('click', () => {
      if (state.recommendedArticles.length > 0) {
        const curIdx = state.recommendedArticles.findIndex((a) => a.id === state.selectedArticleId);
        const next = state.recommendedArticles[(curIdx + 1) % state.recommendedArticles.length];
        state.selectedArticleId = next.id;
        if (els.articleSelect) els.articleSelect.value = next.id;
        setMode('articles');
      }
      els.nextArticleBtn.blur();
    });
  }
  const runPersonalizedWikiSearch = async () => {
    if (!els.fetchWikiBtn) return;
    els.fetchWikiBtn.disabled = true;
    els.fetchWikiBtn.textContent = 'Searching…';
    try {
      const { targets, focusChar } = getActiveArticleTargets();
      const seed = state.wikiSearchSeed++;
      const queries = buildPersonalizedSearchQueries(targets, {
        focusChar,
        userQuery: els.articleSearchInput?.value || '',
        seed,
      });

      const doajPage = (seed % 3) + 1;
      const candidates = [];
      for (const q of queries) {
        const doajQuery = `bibjson.journal.language:EN AND ${q}`;
        const doajUrl = `https://doaj.org/api/search/articles/${encodeURIComponent(doajQuery)}?pageSize=25&page=${doajPage}`;
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=20&prop=extracts&exintro=1&explaintext=1&exchars=750`;

        const [doajRes, wikiRes] = await Promise.allSettled([
          fetch(doajUrl, { headers: { Accept: 'application/json' } }),
          fetch(wikiUrl),
        ]);

        if (doajRes.status === 'fulfilled' && doajRes.value.ok) {
          const doajData = await doajRes.value.json();
          candidates.push(...parseDoajSearchResults(doajData, { maxChars: 650, minChars: 160 }));
        }
        if (wikiRes.status === 'fulfilled' && wikiRes.value.ok) {
          const wikiData = await wikiRes.value.json();
          candidates.push(...parseWikipediaSearchPages(wikiData, { maxChars: 650, minChars: 120 }));
        }
      }

      if (candidates.length < 2) {
        const randUrl =
          'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=random&grnnamespace=0&grnlimit=12&prop=extracts&exintro=1&explaintext=1&exchars=750';
        const randRes = await fetch(randUrl);
        if (randRes.ok) {
          const randData = await randRes.json();
          candidates.push(...parseWikipediaSearchPages(randData, { maxChars: 650, minChars: 120 }));
        }
      }

      const best = selectBestOnlineCandidates(candidates, state.articles, targets, {
        focusChar,
        maxAdd: 5,
      });
      const addedCount = addCustomArticlesBatch(best);
      if (els.articleMeta) {
        if (addedCount > 0) {
          const note = document.createElement('span');
          note.textContent = ` · Added ${addedCount} from DOAJ + Wiki for "${queries.join(', ')}"`;
          els.articleMeta.appendChild?.(note);
        } else {
          els.articleMeta.textContent = `No new matching passages found for "${queries.join(', ')}" — try another topic or click again.`;
        }
      }
    } catch (err) {
      if (els.articleMeta) {
        els.articleMeta.textContent = `Could not search DOAJ/Wikipedia (${err?.message || 'offline'}). Use the ${state.articles.length} built-in articles or + Paste.`;
      }
    } finally {
      els.fetchWikiBtn.disabled = false;
      els.fetchWikiBtn.textContent = 'Find More (DOAJ + Wiki)';
      els.fetchWikiBtn.blur();
    }
  };

  if (els.fetchWikiBtn) {
    els.fetchWikiBtn.addEventListener('click', runPersonalizedWikiSearch);
  }
  if (els.articleSearchInput) {
    els.articleSearchInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        runPersonalizedWikiSearch();
      }
    });
  }
  const closePasteModal = () => {
    if (els.pasteArticleModal) els.pasteArticleModal.hidden = true;
  };
  if (els.openPasteArticleBtn && els.pasteArticleModal) {
    els.openPasteArticleBtn.addEventListener('click', () => {
      els.pasteArticleModal.hidden = false;
      els.pasteArticleTitle?.focus?.();
      els.openPasteArticleBtn.blur();
    });
  }
  els.closePasteModalBtn?.addEventListener('click', closePasteModal);
  els.cancelPasteModalBtn?.addEventListener('click', closePasteModal);
  els.pasteArticleModal?.addEventListener('click', (ev) => {
    if (ev.target === els.pasteArticleModal) closePasteModal();
  });
  if (els.savePasteArticleBtn) {
    els.savePasteArticleBtn.addEventListener('click', () => {
      const added = addCustomArticle(
        els.pasteArticleTitle?.value || 'Custom Article',
        els.pasteArticleBody?.value || ''
      );
      if (added) {
        if (els.pasteArticleTitle) els.pasteArticleTitle.value = '';
        if (els.pasteArticleBody) els.pasteArticleBody.value = '';
        closePasteModal();
      }
    });
  }

  if (els.cangjieFrame) {
    els.cangjieFrame.addEventListener('load', attachCangjieFrame);
    attachCangjieFrame();
  }

  // Chinese / IME composition badge & clear
  if (els.imeInput) {
    els.imeInput.addEventListener('compositionstart', () => {
      state.imeComposing = true;
      if (els.imeStatusBadge) {
        els.imeStatusBadge.dataset.composing = 'true';
        els.imeStatusBadge.textContent = 'Composing…';
      }
    });
    els.imeInput.addEventListener('compositionend', () => {
      state.imeComposing = false;
      if (els.imeStatusBadge) {
        els.imeStatusBadge.dataset.composing = 'false';
        els.imeStatusBadge.textContent = 'IME Ready';
      }
    });
  }
  if (els.clearImeBtn && els.imeInput) {
    els.clearImeBtn.addEventListener('click', () => {
      els.imeInput.value = '';
      if (state.mode === 'ime') {
        setMode('ime');
      }
      els.imeInput.focus();
    });
  }

  // Support ?embed=1 and ?mode=ime|articles|... for Improve Training V2 Project integration
  if (typeof window !== 'undefined' && typeof URLSearchParams === 'function') {
    const params = new URLSearchParams(window.location?.search || '');
    if (params.get('embed') === '1' && document.body?.classList) {
      document.body.classList.add('embed-mode');
    }
    const reqMode = params.get('mode');
    if (reqMode && PRACTICE_MODES[reqMode]) {
      setMode(reqMode);
    }
  }

  syncStatsFromServer();
  loadArticlesLibrary();

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', () => {
    state.activeShifts.clear();
    timing.clearActive();
    if (state.mode === 'anchor') updateAnchorStatusBadge();
  });

  renderLoop();
}

init();
