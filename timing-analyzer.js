// Physical key rhythm and modifier feedback. Only the camera estimates finger identity.
import { FINGERS, KEYS } from './keyboard-map.js';

const MAX_IKI_SAMPLES = 60;
const MIN_BASELINE_SAMPLES = 5;
const MIN_VALID_IKI = 20;
const MAX_BASELINE_IKI = 1200;
const MAX_TRANSITION_IKI = 1400;

function median(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export class TimingAnalyzer {
  constructor() {
    this.activeDown = new Map(); // code -> { downTs, keyInfo }
    this.lastDown = null; // { code, ts, keyInfo }
    this.lastUp = null; // { code, ts }
    this.diffFingerIkis = [];
    this.sameHandIkis = [];
    this.bigramStats = new Map();
  }

  reset() {
    this.activeDown.clear();
    this.lastDown = null;
    this.lastUp = null;
    this.diffFingerIkis = [];
    this.sameHandIkis = [];
    this.bigramStats.clear();
  }

  clearActive() {
    this.activeDown.clear();
    this.interrupt();
  }

  interrupt() {
    this.lastDown = null;
    this.lastUp = null;
    // An anchor key is intentionally held across words. Retain held keys,
    // while excluding presses from the prior sequence from overlap warnings.
    for (const held of this.activeDown.values()) held.interrupted = true;
  }

  isKeyHeld(code) {
    return this.activeDown.has(code);
  }

  getBaselineMs() {
    if (this.diffFingerIkis.length < MIN_BASELINE_SAMPLES) return null;
    const med = median(this.diffFingerIkis);
    if (med === null) return null;
    return Math.round(med);
  }

  recordKeyUp(code, ts = performance.now()) {
    if (!this.activeDown.delete(code)) return;
    this.lastUp = { code, ts };
  }

  /**
   * Analyze a keydown event and update internal state.
   *
   * @param {string} code - KeyboardEvent.code
   * @param {number} ts - Monotonic timestamp in ms
   * @param {Set<string>} [activeShifts] - Currently held Shift codes ('ShiftLeft' / 'ShiftRight')
   */
  recordKeyDown(code, ts = performance.now(), activeShifts = new Set(), chinese = null) {
    const keyInfo = KEYS[code];
    if (!keyInfo) return null;

    const prev = this.lastDown;
    const boundary = Boolean(prev && (
      code === 'Space' || prev.code === 'Space' ||
      prev.runId !== chinese?.runId || prev.index !== chinese?.index
    ));
    if (boundary) this.interrupt();
    let status = 'ok';
    let kind = null;
    let message = null;
    let otherCode = null;
    let fingerId = null;

    // 1. Same-finger overlap is a warning: one finger can bridge adjacent keys,
    // and switches/browser delivery can overlap during a normal release.
    if (keyInfo.expectedFingers.length === 1 && code !== 'Space') {
      const targetFinger = keyInfo.expectedFingers[0];
      for (const [heldCode, heldEntry] of this.activeDown.entries()) {
        if (heldEntry.interrupted || heldCode === code) continue;
        const otherKey = heldEntry.keyInfo;
        if (
          otherKey &&
          otherKey.expectedFingers.length === 1 &&
          otherKey.expectedFingers[0] === targetFinger
        ) {
          const fingerLabel = FINGERS[targetFinger]?.label || targetFinger;
          status = 'suspicious';
          kind = 'overlap';
          otherCode = heldCode;
          fingerId = targetFinger;
          message = `Key overlap: held ${otherKey.label} while pressing ${keyInfo.label} (both assigned to ${fingerLabel}). Check finger use; overlap alone cannot identify the finger.`;
          break;
        }
      }
    }

    // 2. Wrong Shift hand detection (100% certain rule)
    if (status !== 'violation' && activeShifts && activeShifts.size === 1 && keyInfo.hand !== 'Either') {
      const heldShift = Array.from(activeShifts)[0];
      const expectedShift = keyInfo.hand === 'Left' ? 'ShiftRight' : 'ShiftLeft';
      if (heldShift !== expectedShift) {
        status = 'violation';
        kind = 'shift';
        message = `Wrong Shift hand: used ${heldShift} for ${keyInfo.hand.toLowerCase()}-hand key "${keyInfo.label}" (use ${expectedShift}).`;
      }
    }

    // Preserve the raw gap in the log even when excluded from rhythm training.
    const prevKey = prev?.keyInfo || null;
    const iki = prev ? Math.round(ts - prev.ts) : null;

    let flightMs = null;
    if (prev && !boundary) {
      if (this.lastUp && this.lastUp.code === prev.code) {
        flightMs = Math.round(ts - this.lastUp.ts);
      } else if (this.activeDown.has(prev.code)) {
        flightMs = -1;
      }
    }

    const isDifferentKey = Boolean(prevKey && prevKey.code !== code);
    const sameFinger =
      isDifferentKey &&
      prevKey.expectedFingers.length === 1 &&
      keyInfo.expectedFingers.length === 1 &&
      prevKey.expectedFingers[0] === keyInfo.expectedFingers[0];
    const sameHandDiffFinger =
      isDifferentKey &&
      !sameFinger &&
      prevKey.hand !== 'Either' &&
      prevKey.hand === keyInfo.hand;

    // Learn from earlier transitions only. A single hesitation, a candidate
    // selection or an unusually fast roll says nothing about finger identity.
    const eligible = isDifferentKey && !boundary && iki >= MIN_VALID_IKI && iki <= MAX_TRANSITION_IKI;
    const history = sameHandDiffFinger ? this.sameHandIkis : this.diffFingerIkis;
    const baseline = history.length >= MIN_BASELINE_SAMPLES ? Math.round(median(history)) : null;
    let ratio = null;
    if (eligible) {
      const pairKey = prev.code + '->' + code;
      let stat = this.bigramStats.get(pairKey);
      if (!stat) {
        stat = { prevCode: prev.code, currCode: code, samples: [] };
        this.bigramStats.set(pairKey, stat);
      }
      const mad = baseline && median(history.map(value => Math.abs(value - baseline)));
      const slow = Boolean(sameHandDiffFinger && baseline && status === 'ok' &&
        (flightMs === null || flightMs > 0) &&
        iki > baseline + Math.max(95, baseline * 0.65, 3 * mad));
      stat.samples.push({ iki, slow, overlap: kind === 'overlap', baseline });
      if (stat.samples.length > 12) stat.samples.shift();
      if (slow && stat.samples.slice(-3).filter(s => s.slow).length >= 2) {
        ratio = +(iki / baseline).toFixed(1);
        status = 'suspicious';
        kind = 'rhythm';
        message = `Repeated pause on ${prevKey.label} → ${keyInfo.label} (${iki}ms, usual same-hand interval ${baseline}ms).`;
      }
      if (!sameFinger && iki <= MAX_BASELINE_IKI) {
        for (const list of sameHandDiffFinger ? [this.diffFingerIkis, this.sameHandIkis] : [this.diffFingerIkis]) {
          list.push(iki);
          if (list.length > MAX_IKI_SAMPLES) list.shift();
        }
      }
    }

    // Update active state
    this.activeDown.set(code, { downTs: ts, keyInfo });
    this.lastDown = { code, ts, keyInfo, runId: chinese?.runId, index: chinese?.index };

    return {
      status,
      kind,
      iki,
      flightMs,
      baseline,
      hasBaseline: baseline !== null,
      boundary,
      ratio,
      message,
      otherCode,
      fingerId,
    };
  }

  getSuspiciousDelays(limit = 6) {
    const rows = [];
    for (const { prevCode, currCode, samples } of this.bigramStats.values()) {
      const recent = samples.slice(-3);
      const pauses = recent.filter(s => s.slow).length;
      const overlaps = recent.filter(s => s.overlap).length;
      if (!overlaps && pauses < 2) continue;
      const baseline = recent.at(-1).baseline;
      const medianIki = Math.round(median(recent.map(s => s.iki)));
      rows.push({ prevCode, currCode, pauses, overlaps, medianIki, baseline, count: recent.length });
    }
    rows.sort((a, b) => b.overlaps - a.overlaps || b.pauses - a.pauses || b.medianIki - a.medianIki);
    return rows.slice(0, limit);
  }
}

/**
 * Fuse Webcam Hand Tracking prediction + Keystroke Timing prediction into one verdict.
 */
export function fusePredictions(cameraPred, timingPred, keyInfo) {
  const expectedLabels = keyInfo
    ? keyInfo.expectedFingers.map((id) => FINGERS[id]?.label || id).join(' or ')
    : 'expected finger';
  const camStatus = cameraPred?.status || 'unknown';
  const timStatus = timingPred?.status || 'ok';
  const ikiText = !timingPred?.boundary && timingPred?.iki != null ? `${timingPred.iki}ms` : null;

  if (camStatus === 'wrong') {
    const detectedLabel = FINGERS[cameraPred.predictedFinger]?.label || cameraPred.predictedFinger;
    if (timStatus === 'violation' || timStatus === 'suspicious') {
      return {
        status: 'wrong',
        source: 'both',
        headline: `Wrong finger: detected ${detectedLabel}`,
        detail: `${timingPred.message || 'Confirmed by timing.'} Expected ${expectedLabels}.`,
        badge: 'Camera + Timing',
      };
    }
    return {
      status: 'wrong',
      source: 'camera',
      headline: `Wrong finger: detected ${detectedLabel}`,
      detail: `Expected ${expectedLabels}.${ikiText ? ` (${ikiText})` : ''}`,
      badge: `${cameraPred.confidence}% conf`,
    };
  }

  if (camStatus === 'correct') {
    const detectedLabel = FINGERS[cameraPred.predictedFinger]?.label || cameraPred.predictedFinger;
    if (timStatus === 'violation') {
      return {
        status: 'wrong',
        source: 'timing',
        headline: timingPred.kind === 'shift' ? 'Wrong Shift hand detected' : 'Overlap violation detected',
        detail: timingPred.message,
        badge: 'Shift rule',
      };
    }
    if (timStatus === 'suspicious') {
      return {
        status: 'correct',
        source: 'both',
        headline: `Right finger: ${detectedLabel}`,
        detail: timingPred.message || 'Timing warning; camera matched the expected finger.',
        badge: `${cameraPred.confidence}% · timing alert`,
      };
    }
    return {
      status: 'correct',
      source: 'camera',
      headline: `Right finger: ${detectedLabel}`,
      detail: `Expected ${expectedLabels}.${ikiText ? ` • ${ikiText}` : ''}`,
      badge: `${cameraPred.confidence}% conf`,
    };
  }

  // Camera is off / obscured -> rely on Timing Analyzer
  if (timStatus === 'violation') {
    return {
      status: 'wrong',
      source: 'timing',
      headline: timingPred.kind === 'shift' ? 'Wrong Shift hand detected' : 'Same-finger overlap proof!',
      detail: timingPred.message,
      badge: 'Shift rule',
    };
  }

  if (timStatus === 'suspicious') {
    return {
      status: 'suspicious',
      source: 'timing',
      headline: timingPred.kind === 'overlap' ? 'Key overlap' : 'Repeated pause',
      detail: `${timingPred.message} Expected ${expectedLabels}.`,
      badge: timingPred.kind === 'overlap' ? 'Overlap warning' : 'Delay alert',
    };
  }

  return {
    status: 'unknown',
    source: ikiText ? 'timing' : 'none',
    headline: `Pressed ${keyInfo?.label || ''}`,
    detail: `${cameraPred?.reason || 'Camera off'}. Expected ${expectedLabels}.`,
    badge: ikiText || 'No camera',
  };
}
