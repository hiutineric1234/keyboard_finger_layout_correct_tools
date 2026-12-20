/**
 * Ping-pong double-buffered rolling video cache recorder using MediaRecorder.
 *
 * Keeps two staggered slots so dropping old video past `maxDurationMs` (e.g.
 * 3 minutes) never strips the WebM EBML header — every exported clip is a
 * valid, playable `.webm` accompanied by frame-aligned keypress timestamps
 * (`relMs` / `relTime`) ready for Astra 6.3 or other video-analysis models.
 */

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

/**
 * Format elapsed milliseconds as `MM:SS.cc` (e.g. `12450` -> `'00:12.45'`).
 */
export function formatRelTime(ms) {
  const clamped = Math.max(0, Math.round(Number(ms) || 0));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const hundredths = Math.floor((clamped % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function pickSupportedMimeType(RecorderClass = globalThis.MediaRecorder) {
  if (!RecorderClass || typeof RecorderClass.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of MIME_CANDIDATES) {
    try {
      if (RecorderClass.isTypeSupported(mime)) return mime;
    } catch {
      // ignore unsupported query errors
    }
  }
  return '';
}

export class VideoCacheRecorder {
  constructor({
    maxDurationMs = 180_000,
    videoBitsPerSecond = 1_200_000,
    timesliceMs = 1000,
    RecorderClass = null,
    nowFn = () => Date.now(),
  } = {}) {
    this.maxDurationMs = Math.max(10_000, Number(maxDurationMs) || 180_000);
    this.videoBitsPerSecond = videoBitsPerSecond;
    this.timesliceMs = timesliceMs;
    this._RecorderClass = RecorderClass;
    this.nowFn = nowFn;

    this.stream = null;
    this.active = false;
    this.mimeType = '';
    this.slots = []; // ordered oldest -> newest
    this._tickTimer = null;
    this._exporting = false;
  }

  _getRecorderClass() {
    return this._RecorderClass || globalThis.MediaRecorder;
  }

  setMaxDurationMs(ms) {
    this.maxDurationMs = Math.max(10_000, Number(ms) || 180_000);
  }

  start(stream) {
    this.stop();
    const RecorderClass = this._getRecorderClass();
    if (!RecorderClass) {
      throw new Error('MediaRecorder is not supported in this browser.');
    }
    if (!stream) {
      throw new Error('No video stream available to record.');
    }

    this.stream = stream;
    this.mimeType = pickSupportedMimeType(RecorderClass);
    this.active = true;
    this.sessionStart = this.nowFn();
    this._openSlot();

    if (typeof setInterval === 'function') {
      this._tickTimer = setInterval(() => this.tick(), 1000);
    }
  }

  _openSlot() {
    if (!this.stream) return null;
    const RecorderClass = this._getRecorderClass();
    const options = { videoBitsPerSecond: this.videoBitsPerSecond };
    if (this.mimeType) options.mimeType = this.mimeType;

    const recorder = new RecorderClass(this.stream, options);
    const slot = {
      recorder,
      startedAt: this.nowFn(),
      chunks: [],
      approxBytes: 0,
      events: [],
      retired: false,
      stoppedPromise: null,
    };

    slot.stoppedPromise = new Promise((resolve) => {
      recorder.onstop = () => resolve();
    });

    recorder.ondataavailable = (ev) => {
      if (slot.retired) return;
      const chunk = ev?.data;
      if (chunk && chunk.size > 0) {
        slot.chunks.push(chunk);
        slot.approxBytes += chunk.size;
      }
    };

    recorder.start(this.timesliceMs);
    this.slots.push(slot);
    return slot;
  }

  _discardSlot(slot) {
    slot.retired = true;
    slot.chunks = [];
    slot.events = [];
    slot.approxBytes = 0;
    try {
      if (slot.recorder.state !== 'inactive') slot.recorder.stop();
    } catch {
      // ignore stop errors on retired recorders
    }
  }

  /**
   * Maintain staggered ping-pong slots:
   * - Start a second slot once the oldest reaches half of `maxDurationMs`.
   * - Retire the oldest slot once it exceeds `maxDurationMs`, keeping memory bounded.
   */
  tick() {
    if (!this.active || this._exporting || this.slots.length === 0) return;
    const now = this.nowFn();
    const half = this.maxDurationMs / 2;

    // Retire expired slots (always keeping the youngest healthy)
    while (this.slots.length > 0 && now - this.slots[0].startedAt >= this.maxDurationMs) {
      const expired = this.slots.shift();
      this._discardSlot(expired);
    }

    // Ensure at least one active slot exists
    if (this.slots.length === 0) {
      this._openSlot();
      return;
    }

    // Start staggered backup slot at the halfway mark
    if (this.slots.length === 1 && now - this.slots[0].startedAt >= half) {
      this._openSlot();
    }
  }

  /**
   * Attach a timestamped keypress/verdict event to every active recording slot.
   */
  recordEvent(evt, eventTs = this.nowFn()) {
    const records = [];
    if (!this.active) return records;
    for (const slot of this.slots) {
      if (slot.retired || eventTs < slot.startedAt) continue;
      const relMs = Math.round(eventTs - slot.startedAt);
      const record = {
        ...evt,
        relMs,
        relTime: formatRelTime(relMs),
      };
      slot.events.push(record);
      records.push(record);
    }
    return records;
  }

  getStatus() {
    if (!this.active || this.slots.length === 0) {
      return {
        active: false,
        durationMs: 0,
        maxDurationMs: this.maxDurationMs,
        approxBytes: 0,
        slotCount: 0,
        mimeType: this.mimeType,
      };
    }
    const now = this.nowFn();
    const oldest = this.slots[0];
    const approxBytes = this.slots.reduce((sum, s) => sum + s.approxBytes, 0);
    return {
      active: true,
      durationMs: Math.min(this.maxDurationMs, Math.max(0, now - oldest.startedAt)),
      maxDurationMs: this.maxDurationMs,
      approxBytes,
      slotCount: this.slots.length,
      mimeType: this.mimeType,
    };
  }

  getSessionElapsedMs() {
    if (!this.active || this.slots.length === 0) return 0;
    return Math.max(0, this.nowFn() - this.sessionStart);
  }

  /**
   * Flush and export the oldest active slot (longest valid history up to `maxDurationMs`)
   * as a playable `.webm` Blob with frame-aligned keypress events, while keeping
   * the rolling cache alive.
   */
  async exportClip() {
    if (this.slots.length === 0) {
      return null;
    }
    this._exporting = true;
    try {
      const target = this.slots.shift();
      const endTs = this.nowFn();
      // Freeze any pending grades at the cut, even during async recorder flush.
      const events = target.events.map(event => ({ ...event }));

      // Guarantee a live replacement slot continues caching while flushing
      if (this.active && this.slots.length === 0) {
        this._openSlot();
      }

      if (target.recorder.state !== 'inactive') {
        try {
          if (typeof target.recorder.requestData === 'function') {
            target.recorder.requestData();
          }
        } catch {
          // ignore requestData errors if unsupported
        }
        try {
          target.recorder.stop();
        } catch {
          // ignore if already stopped
        }
        await target.stoppedPromise;
      }

      const outMime = target.recorder.mimeType || this.mimeType || 'video/webm';
      const BlobClass = globalThis.Blob;
      const blob = BlobClass ? new BlobClass(target.chunks, { type: outMime }) : null;
      const durationMs = Math.max(0, Math.round(endTs - target.startedAt));
      const clip = {
        blob,
        mimeType: outMime,
        startedAt: target.startedAt,
        durationMs,
        approxBytes: blob?.size ?? target.approxBytes,
        overlayStartMs: Math.round(target.startedAt - this.sessionStart),
        events,
      };

      target.chunks = [];
      target.events = [];
      return clip;
    } finally {
      this._exporting = false;
    }
  }

  stop() {
    this.active = false;
    if (this._tickTimer !== null && typeof clearInterval === 'function') {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
    while (this.slots.length > 0) {
      this._discardSlot(this.slots.pop());
    }
    this.stream = null;
  }
}
