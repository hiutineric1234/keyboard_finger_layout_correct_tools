/**
 * Standard touch-typing finger metadata, physical QWERTY key coordinates,
 * calibration anchors, practice drills, and pure finger-matching evaluation.
 */

export const FINGERS = {
  'L-Pinky': {
    id: 'L-Pinky',
    label: 'Left Pinky',
    shortLabel: 'L-Pinky',
    hand: 'Left',
    tipIndex: 20,
    color: '#f472b6',
  },
  'L-Ring': {
    id: 'L-Ring',
    label: 'Left Ring',
    shortLabel: 'L-Ring',
    hand: 'Left',
    tipIndex: 16,
    color: '#fb923c',
  },
  'L-Middle': {
    id: 'L-Middle',
    label: 'Left Middle',
    shortLabel: 'L-Mid',
    hand: 'Left',
    tipIndex: 12,
    color: '#facc15',
  },
  'L-Index': {
    id: 'L-Index',
    label: 'Left Index',
    shortLabel: 'L-Idx',
    hand: 'Left',
    tipIndex: 8,
    color: '#4ade80',
  },
  'L-Thumb': {
    id: 'L-Thumb',
    label: 'Left Thumb',
    shortLabel: 'L-Thm',
    hand: 'Left',
    tipIndex: 4,
    color: '#94a3b8',
  },
  'R-Thumb': {
    id: 'R-Thumb',
    label: 'Right Thumb',
    shortLabel: 'R-Thm',
    hand: 'Right',
    tipIndex: 4,
    color: '#cbd5e1',
  },
  'R-Index': {
    id: 'R-Index',
    label: 'Right Index',
    shortLabel: 'R-Idx',
    hand: 'Right',
    tipIndex: 8,
    color: '#22d3ee',
  },
  'R-Middle': {
    id: 'R-Middle',
    label: 'Right Middle',
    shortLabel: 'R-Mid',
    hand: 'Right',
    tipIndex: 12,
    color: '#60a5fa',
  },
  'R-Ring': {
    id: 'R-Ring',
    label: 'Right Ring',
    shortLabel: 'R-Ring',
    hand: 'Right',
    tipIndex: 16,
    color: '#a78bfa',
  },
  'R-Pinky': {
    id: 'R-Pinky',
    label: 'Right Pinky',
    shortLabel: 'R-Pinky',
    hand: 'Right',
    tipIndex: 20,
    color: '#e879f9',
  },
};

export const FINGER_ORDER = [
  'L-Pinky',
  'L-Ring',
  'L-Middle',
  'L-Index',
  'L-Thumb',
  'R-Thumb',
  'R-Index',
  'R-Middle',
  'R-Ring',
  'R-Pinky',
];

export const HAND_TIP_MAP = {
  Left: [
    { id: 'L-Thumb', tipIndex: 4 },
    { id: 'L-Index', tipIndex: 8 },
    { id: 'L-Middle', tipIndex: 12 },
    { id: 'L-Ring', tipIndex: 16 },
    { id: 'L-Pinky', tipIndex: 20 },
  ],
  Right: [
    { id: 'R-Thumb', tipIndex: 4 },
    { id: 'R-Index', tipIndex: 8 },
    { id: 'R-Middle', tipIndex: 12 },
    { id: 'R-Ring', tipIndex: 16 },
    { id: 'R-Pinky', tipIndex: 20 },
  ],
};

function makeKey(code, label, char, kx, ky, fingerOrFingers, hand, width = 1) {
  const expectedFingers = Array.isArray(fingerOrFingers)
    ? fingerOrFingers
    : [fingerOrFingers];
  return { code, label, char, kx, ky, expectedFingers, hand, width };
}

/**
 * Physical ANSI QWERTY coordinates in key-pitch units (1.0 = center-to-center pitch).
 * English letters/words only (number row excluded so numbers & IME candidates aren't graded).
 * Q = (0, 0), P = (9, 0)
 * A = (0.25, 1), ; = (9.25, 1)
 * Z = (0.75, 2), / = (9.75, 2)
 * Space = (4.75, 3.1), horizontal span [2.0, 7.5]
 */
export const KEYS = {
  // Top alpha row
  KeyQ: makeKey('KeyQ', 'Q', 'q', 0, 0, 'L-Pinky', 'Left'),
  KeyW: makeKey('KeyW', 'W', 'w', 1, 0, 'L-Ring', 'Left'),
  KeyE: makeKey('KeyE', 'E', 'e', 2, 0, 'L-Middle', 'Left'),
  KeyR: makeKey('KeyR', 'R', 'r', 3, 0, 'L-Index', 'Left'),
  KeyT: makeKey('KeyT', 'T', 't', 4, 0, 'L-Index', 'Left'),
  KeyY: makeKey('KeyY', 'Y', 'y', 5, 0, 'R-Index', 'Right'),
  KeyU: makeKey('KeyU', 'U', 'u', 6, 0, 'R-Index', 'Right'),
  KeyI: makeKey('KeyI', 'I', 'i', 7, 0, 'R-Middle', 'Right'),
  KeyO: makeKey('KeyO', 'O', 'o', 8, 0, 'R-Ring', 'Right'),
  KeyP: makeKey('KeyP', 'P', 'p', 9, 0, 'R-Pinky', 'Right'),

  // Home row
  KeyA: makeKey('KeyA', 'A', 'a', 0.25, 1, 'L-Pinky', 'Left'),
  KeyS: makeKey('KeyS', 'S', 's', 1.25, 1, 'L-Ring', 'Left'),
  KeyD: makeKey('KeyD', 'D', 'd', 2.25, 1, 'L-Middle', 'Left'),
  KeyF: makeKey('KeyF', 'F', 'f', 3.25, 1, 'L-Index', 'Left'),
  KeyG: makeKey('KeyG', 'G', 'g', 4.25, 1, 'L-Index', 'Left'),
  KeyH: makeKey('KeyH', 'H', 'h', 5.25, 1, 'R-Index', 'Right'),
  KeyJ: makeKey('KeyJ', 'J', 'j', 6.25, 1, 'R-Index', 'Right'),
  KeyK: makeKey('KeyK', 'K', 'k', 7.25, 1, 'R-Middle', 'Right'),
  KeyL: makeKey('KeyL', 'L', 'l', 8.25, 1, 'R-Ring', 'Right'),
  Semicolon: makeKey('Semicolon', ';', ';', 9.25, 1, 'R-Pinky', 'Right'),

  // Bottom row
  KeyZ: makeKey('KeyZ', 'Z', 'z', 0.75, 2, 'L-Pinky', 'Left'),
  KeyX: makeKey('KeyX', 'X', 'x', 1.75, 2, 'L-Ring', 'Left'),
  KeyC: makeKey('KeyC', 'C', 'c', 2.75, 2, 'L-Middle', 'Left'),
  KeyV: makeKey('KeyV', 'V', 'v', 3.75, 2, 'L-Index', 'Left'),
  KeyB: makeKey('KeyB', 'B', 'b', 4.75, 2, 'L-Index', 'Left'),
  KeyN: makeKey('KeyN', 'N', 'n', 5.75, 2, 'R-Index', 'Right'),
  KeyM: makeKey('KeyM', 'M', 'm', 6.75, 2, 'R-Index', 'Right'),
  Comma: makeKey('Comma', ',', ',', 7.75, 2, 'R-Middle', 'Right'),
  Period: makeKey('Period', '.', '.', 8.75, 2, 'R-Ring', 'Right'),
  Slash: makeKey('Slash', '/', '/', 9.75, 2, 'R-Pinky', 'Right'),

  // Space bar
  Space: makeKey('Space', 'Space', ' ', 4.75, 3.1, ['L-Thumb', 'R-Thumb'], 'Either', 5.5),
};

export const KEY_ROWS = [
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
  ['Space'],
];

export const CHAR_TO_CODE = Object.values(KEYS).reduce((acc, k) => {
  acc[k.char] = k.code;
  return acc;
}, {});

/**
 * 4 corner calibration anchors matching physical key centers in QWERTY units.
 * Order: Top-Left (Q), Top-Right (P), Bottom-Right (/), Bottom-Left (Z).
 */
export const CALIBRATION_ANCHORS = [
  { code: 'KeyQ', label: 'Q', kx: 0, ky: 0 },
  { code: 'KeyP', label: 'P', kx: 9, ky: 0 },
  { code: 'Slash', label: '/', kx: 9.75, ky: 2 },
  { code: 'KeyZ', label: 'Z', kx: 0.75, ky: 2 },
];

export const ANCHOR_DRILLS = [
  {
    id: 'r-pinky',
    title: 'Right Pinky Drill',
    anchorCode: 'KeyL',
    anchorLabel: 'L',
    anchorFinger: 'Right Ring',
    targetFinger: 'Right Pinky',
    prompt: 'p; p; pp ;; p;p ;p; p; pp ;p p;',
  },
  {
    id: 'l-pinky',
    title: 'Left Pinky Drill',
    anchorCode: 'KeyS',
    anchorLabel: 'S',
    anchorFinger: 'Left Ring',
    targetFinger: 'Left Pinky',
    prompt: 'qa qz az qa az qz aq za qaz aqz',
  },
  {
    id: 'r-ring',
    title: 'Right Ring Drill',
    anchorCode: 'KeyK',
    anchorLabel: 'K',
    anchorFinger: 'Right Middle',
    targetFinger: 'Right Ring',
    prompt: 'ol o. l. ol l. o. lo .o ol. lo.',
  },
  {
    id: 'l-ring',
    title: 'Left Ring Drill',
    anchorCode: 'KeyD',
    anchorLabel: 'D',
    anchorFinger: 'Left Middle',
    targetFinger: 'Left Ring',
    prompt: 'ws wx sx ws sx wx sw xs wsx swx',
  },
];

export const PRACTICE_MODES = {
  articles: {
    id: 'articles',
    label: 'Articles',
    description: 'Open-source passages ranked automatically by your weakest finger keys.',
    prompts: [],
  },
  ime: {
    id: 'ime',
    label: 'Chinese / IME',
    description: 'Type with your Chinese IME (Cangjie / Pinyin / Zhuyin) — physical keys are tracked into your heatmap.',
    prompts: [],
  },
  sandbox: {
    id: 'sandbox',
    label: 'Free Typing',
    description: 'Type any keys freely and see which finger is predicted for each press.',
    prompts: [],
  },
  habits: {
    id: 'habits',
    label: 'Bad-Habit Keys',
    description: 'Targets commonly cheated keys: b, t, y, c, p, q, z, n, g, v.',
    prompts: [
      'by try cap quiz van big toy gym cup zap bring type calm quick nerve glove point zip',
      'tv bg ny cp qz vb tg yn cv pq zb nt back to very crazy purple young giant zone',
      'top box pay zip cup quit van gym buy try quick brown jump crazy point glove never',
    ],
  },
  flow: {
    id: 'flow',
    label: '60+ WPM Flow',
    description: 'Longer smooth lines designed for steady 60 to 80 WPM touch-typing rhythm.',
    prompts: [
      'keep your wrists relaxed and let each finger return smoothly to the home row after every reach across the keyboard',
      'steady typing rhythm beats raw bursts of speed when retraining muscle memory for your pinky and ring fingers every day',
      'practice clean transitions from o to p and from b to n so both hands stay balanced across long everyday sentences',
      'the quick brown fox jumps over the lazy dog while calm fingers glide smoothly between common english words and spaces',
    ],
  },
  anchor: {
    id: 'anchor',
    label: 'Anchor Drills',
    description: 'Hold the anchor key down so only the target weak finger can reach the keys.',
    prompts: [],
  },
  homerow: {
    id: 'homerow',
    label: 'Home Row',
    description: 'Builds anchor muscle memory on a s d f j k l ;',
    prompts: [
      'asdf jkl; fdsa ;lkj adsf jlk; fj dk sl a;',
      'fad lad sad dad ask fall lass flask dash',
      'all fall dad ask sad lad flask salad alfalfa',
      'jf kd ls ;a ff jj dd kk ss ll aa ;;',
    ],
  },
  words: {
    id: 'words',
    label: 'Common Words',
    description: 'Smooth everyday words to test real typing rhythm and cross-hand habits.',
    prompts: [
      'the quick brown fox jumps over the lazy dog and every finger glides back home cleanly',
      'type slow at first so every finger learns its home then build smooth rhythm past sixty words',
      'good habits come from calm and steady practice with both hands balanced over the center keys',
      'left index hits b and right index hits n and m while pinkies handle q a z p and semicolon',
    ],
  },
};

export const MAX_MATCH_DISTANCE = 1.25;

/**
 * Evaluate which fingertip most likely pressed `code` using recent frame snapshots.
 *
 * @param {string} code - KeyboardEvent.code (e.g. 'KeyB', 'Space')
 * @param {Array<{ hands: Array<{ hand: 'Left'|'Right', tips: Record<string, { kx: number, ky: number }> }> }>} fingertipSamples
 * Confidence is a heuristic quality score, not a measured probability.
 * @param {{ maxDistance?: number, maxFrames?: number, useAllFrames?: boolean, targetTs?: number }} [options]
 */
export function evaluateFingerMatch(code, fingertipSamples, options = {}) {
  const key = KEYS[code];
  if (!key) {
    return { status: 'unknown', reason: 'Unmapped key' };
  }
  if (!Array.isArray(fingertipSamples) || fingertipSamples.length === 0) {
    return { status: 'unknown', reason: 'No hand frame available' };
  }

  const maxDistance = options.maxDistance ?? MAX_MATCH_DISTANCE;
  const maxFrames = options.maxFrames ?? 12;
  const recent = options.useAllFrames
    ? fingertipSamples
    : fingertipSamples.slice(-maxFrames);

  // A single lucky/outlier position must not decide a press. Use a weighted
  // median and require agreement across independent camera frames near it.
  const byFinger = new Map();
  const frames = [];
  const seenTimestamps = new Set();

  for (const frame of recent) {
    if (!frame || !Array.isArray(frame.hands) || frame.hands.length === 0) continue;
    if (Number.isFinite(frame.ts)) {
      if (seenTimestamps.has(frame.ts)) continue;
      seenTimestamps.add(frame.ts);
    }
    const weight = Number.isFinite(options.targetTs) && Number.isFinite(frame.ts)
      ? Math.exp(-0.5 * ((frame.ts - options.targetTs) / 45) ** 2)
      : 1;
    const distances = new Map();
    for (const hand of frame.hands) {
      if (!hand || !hand.tips) continue;
      for (const [fingerId, pt] of Object.entries(hand.tips)) {
        if (!pt || !Number.isFinite(pt.kx) || !Number.isFinite(pt.ky)) continue;
        let dist;
        if (code === 'Space') {
          const clampedX = Math.max(key.kx - key.width / 2, Math.min(key.kx + key.width / 2, pt.kx));
          const clampedY = Math.max(key.ky - 0.45, Math.min(key.ky + 0.45, pt.ky));
          dist = Math.hypot(pt.kx - clampedX, pt.ky - clampedY);
        } else {
          dist = Math.hypot(pt.kx - key.kx, pt.ky - key.ky);
        }
        distances.set(fingerId, dist);
      }
    }
    if (distances.size === 0) continue;
    const ordered = [...distances].sort((a, b) => a[1] - b[1]);
    const [winner, nearest] = ordered[0];
    const equivalent = (id) => code === 'Space' && key.expectedFingers.includes(id);
    const rival = ordered.find(([id]) => id !== winner && !(equivalent(winner) && equivalent(id)));
    const lead = rival ? rival[1] - nearest : Infinity;
    frames.push({ weight, winner, nearest, lead });
    for (const [fingerId, distance] of distances) {
      if (!byFinger.has(fingerId)) byFinger.set(fingerId, []);
      byFinger.get(fingerId).push({ distance, weight });
    }
  }

  if (byFinger.size === 0) {
    return { status: 'unknown', reason: 'No fingertips detected' };
  }
  if (frames.length < 2) {
    return { status: 'unknown', reason: 'Too few fresh camera frames — keep hands visible and check camera frame rate' };
  }

  const totalWeight = frames.reduce((sum, f) => sum + f.weight, 0);
  const ranked = Array.from(byFinger.entries())
    .map(([fingerId, samples]) => {
      samples.sort((a, b) => a.distance - b.distance);
      const observedWeight = samples.reduce((sum, s) => sum + s.weight, 0);
      let cumulative = 0;
      const distance = samples.find((s) => (cumulative += s.weight) >= observedWeight / 2).distance;
      return { fingerId, distance, observations: samples.length, coverage: observedWeight / totalWeight };
    })
    .sort((a, b) => a.distance - b.distance);

  const closest = ranked[0];
  if (closest.distance > maxDistance) {
    return {
      status: 'unknown',
      reason: 'Fingertips miss the key — align Q, P, /, Z with key centers using Click 4 Corners',
      distance: closest.distance,
    };
  }

  const isCorrect = key.expectedFingers.includes(closest.fingerId);
  // Either thumb is valid on Space; a tie between those two is harmless.
  const second = ranked.find((r) => r !== closest &&
    !(isCorrect && key.expectedFingers.includes(r.fingerId)));
  const medianGap = second ? second.distance - closest.distance : 0.8;
  const votes = frames.filter(f => f.winner === closest.fingerId ||
    (isCorrect && key.expectedFingers.includes(f.winner)));
  const support = votes.reduce((sum, f) => sum + f.weight, 0) / totalWeight;
  // A heavily weighted frame can win even when its only neighbour disagrees.
  // Require two clear, nearby wins for either verdict, including substitutions.
  const clearVotes = votes.filter(f => f.nearest <= Math.min(maxDistance, 0.75) && f.lead >= 0.1);
  // Independent medians can come from different poses. On a close call,
  // compare simultaneous distances only when the same finger wins clearly in
  // every frame, with a visible competitor and enough independent observations.
  // Do not reward a missing rival or use the expected fingering to break ties.
  let margin = medianGap;
  let pairedGap = null;
  if (code !== 'Space' && frames.length >= 4 && clearVotes.length === frames.length &&
      frames.every(f => Number.isFinite(f.lead))) {
    let weight = 0;
    const ordered = [...frames].sort((a,b) => a.lead - b.lead);
    pairedGap = ordered.find(f => (weight += f.weight) >= totalWeight / 2).lead;
    // Keep the usual gate for a small lead. A majority of strong, concurrent
    // leads can resolve jitter between 0.10 and 0.20 key widths.
    if (medianGap >= 0.1 && medianGap < 0.2 && pairedGap >= 0.2 &&
        frames.filter(f => f.lead >= 0.2).length > frames.length / 2) margin = pairedGap;
  }
  const evidence = {
    frames: frames.length, clearVotes: clearVotes.length,
    support: +support.toFixed(3), margin: +margin.toFixed(3),
    medianGap: second ? +medianGap.toFixed(3) : null,
    pairedGap: pairedGap === null ? null : +pairedGap.toFixed(3),
    runnerUp: second?.fingerId ?? null,
  };
  const proximityScore = Math.max(0, Math.min(1, 1 - closest.distance / maxDistance));
  const marginScore = Math.max(0, Math.min(1, margin / 0.8));
  const confidence = Math.round(
    Math.min(0.99, proximityScore * 0.55 + marginScore * 0.2 + support * 0.25) * 100
  );

  if (clearVotes.length < 2 || closest.observations < 2 || margin < 0.2 || support < 0.6 || closest.coverage < 0.6 || confidence < 55) {
    return {
      status: 'unknown',
      reason: second && margin < 0.2
        ? `Close call between ${FINGERS[closest.fingerId]?.label} and ${FINGERS[second.fingerId]?.label} — check grid alignment`
        : 'Finger match is unclear — show both full hands, improve lighting, or check grid alignment',
      evidence,
      confidence,
    };
  }

  return {
    status: isCorrect ? 'correct' : 'wrong',
    predictedFinger: closest.fingerId,
    evidence,
    expectedFingers: key.expectedFingers,
    distance: closest.distance,
    confidence,
  };
}
