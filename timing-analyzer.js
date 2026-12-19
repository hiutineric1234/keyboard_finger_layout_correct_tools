/**
 * Pure keystroke timing analyzer (same-finger overlap proof, Shift-hand rule,
 * adaptive inter-key delay / flight-time finger-hop prediction) plus sensor
 * fusion helper combining Webcam Hand Tracking + Timing Analysis.
 */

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
    this.bigramStats = new Map();
  }

  reset() {
    this.activeDown.clear();
    this.lastDown = null;
    this.lastUp = null;
    this.diffFingerIkis = [];
    this.bigramStats.clear();
  }

  clearActive() {
    this.activeDown.clear();
  }

  isKeyHeld(code) {
    return this.activeDown.has(code);
  }

  getBaselineMs() {
    if (this.diffFingerIkis.length < MIN_BASELINE_SAMPLES) return null;
    const med = median(this.diffFingerIkis);
    if (med === null) return null;
    return Math.round(Math.max(60, Math.min(450, med)));
  }

  recordKeyUp(code, ts = performance.now()) {
    this.activeDown.delete(code);
    this.lastUp = { code, ts };
  }

  /**
   * Analyze a keydown event and update internal state.
   *
   * @param {string} code - KeyboardEvent.code
   * @param {number} ts - Monotonic timestamp in ms
   * @param {Set<string>} [activeShifts] - Currently held Shift codes ('ShiftLeft' / 'ShiftRight')
   */
  recordKeyDown(code, ts = performance.now(), activeShifts = new Set()) {
    const keyInfo = KEYS[code];
    if (!keyInfo) return null;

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
        if (heldCode === code) continue;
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

    // 3. Inter-key delay & flight-time prediction (adaptive heuristic)
    const prev = this.lastDown;
    const prevKey = prev?.keyInfo || null;
    const iki = prev ? Math.round(ts - prev.ts) : null;

    let flightMs = null;
    if (prev) {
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

    // Update personal baseline using different-finger transitions
    if (
      isDifferentKey &&
      !sameFinger &&
      iki !== null &&
      iki >= MIN_VALID_IKI &&
      iki <= MAX_BASELINE_IKI
    ) {
      this.diffFingerIkis.push(iki);
      if (this.diffFingerIkis.length > MAX_IKI_SAMPLES) {
        this.diffFingerIkis.shift();
      }
    }

    const baselineMs = this.getBaselineMs();
    const hasBaseline = baselineMs !== null;
    const baseline = baselineMs ?? 165;
    let ratio = null;

    if (status === 'ok' && isDifferentKey && iki !== null && iki <= MAX_TRANSITION_IKI) {
      // Suspected finger-hop: slow same-hand different-finger reach with no overlap
      if (
        sameHandDiffFinger &&
        (flightMs === null || flightMs > 0) &&
        hasBaseline &&
        iki > Math.max(baseline * 1.65, baseline + 95)
      ) {
        ratio = +(iki / baseline).toFixed(1);
        status = 'suspicious';
        kind = 'slow-hop';
        message = `Slow reach ${prevKey.label} → ${keyInfo.label} (${iki}ms vs ${baseline}ms avg, no overlap) — possible finger-hopping`;
      } else if (sameFinger && iki < Math.min(85, baseline * 0.72)) {
        ratio = +(iki / baseline).toFixed(1);
        status = 'suspicious';
        kind = 'fast-same-finger';
        message = `Very fast same-finger ${prevKey.label} → ${keyInfo.label} (${iki}ms) — likely using two fingers`;
      }
    }

    // Track bigram stats
    if (isDifferentKey && iki !== null && iki >= 0 && iki <= MAX_TRANSITION_IKI) {
      const pairKey = `${prevKey.code}->${code}`;
      let stat = this.bigramStats.get(pairKey);
      if (!stat) {
        stat = {
          prevCode: prevKey.code,
          currCode: code,
          count: 0,
          totalIki: 0,
          maxIki: 0,
          sameHandDiffFinger,
          suspectedHops: 0,
          overlaps: 0,
        };
        this.bigramStats.set(pairKey, stat);
      }
      stat.count += 1;
      stat.totalIki += iki;
      if (iki > stat.maxIki) stat.maxIki = iki;
      if (kind === 'slow-hop' || kind === 'fast-same-finger') stat.suspectedHops += 1;
      if (kind === 'overlap') stat.overlaps += 1;
    }

    // Update active state
    this.activeDown.set(code, { downTs: ts, keyInfo });
    this.lastDown = { code, ts, keyInfo };

    return {
      status,
      kind,
      iki,
      flightMs,
      baseline,
      hasBaseline,
      ratio,
      message,
      otherCode,
      fingerId,
    };
  }

  getSuspiciousDelays(limit = 6) {
    const baseline = this.getBaselineMs() ?? 165;
    const rows = [];

    for (const stat of this.bigramStats.values()) {
      const avgIki = Math.round(stat.totalIki / Math.max(1, stat.count));
      if (avgIki > baseline * 1.35 || stat.suspectedHops > 0 || stat.overlaps > 0) {
        rows.push({
          ...stat,
          avgIki,
          baseline,
          ratio: +(avgIki / baseline).toFixed(1),
        });
      }
    }

    rows.sort((a, b) => {
      const aFlag = a.overlaps > 0 ? 2 : a.suspectedHops > 0 ? 1 : 0;
      const bFlag = b.overlaps > 0 ? 2 : b.suspectedHops > 0 ? 1 : 0;
      if (bFlag !== aFlag) return bFlag - aFlag;
      return b.ratio - a.ratio;
    });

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
  const ikiText = timingPred?.iki !== null && timingPred?.iki !== undefined ? `${timingPred.iki}ms` : null;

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
        badge: 'Timing proof',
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
      badge: 'Timing proof',
    };
  }

  if (timStatus === 'suspicious') {
    return {
      status: 'suspicious',
      source: 'timing',
      headline:
        timingPred.kind === 'fast-same-finger'
          ? 'Possible two-finger substitution'
          : timingPred.kind === 'overlap'
            ? 'Key overlap — check finger use'
            : 'Possible finger-hopping (slow reach)',
      detail: `${timingPred.message}. Expected ${expectedLabels}.`,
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
