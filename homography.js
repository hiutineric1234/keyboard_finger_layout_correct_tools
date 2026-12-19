/**
 * Pure 2D planar homography solver and 3x3 matrix helpers.
 * Matrices are stored as flat 9-element row-major arrays:
 * [h0, h1, h2,  h3, h4, h5,  h6, h7, h8]
 */

/**
 * Solve an 8x8 linear system A * x = b using Gaussian elimination with partial pivoting.
 * @param {number[][]} A
 * @param {number[]} b
 * @returns {number[] | null}
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-12) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Compute 3x3 homography H mapping srcPts[i] -> dstPts[i] for 4 point pairs.
 * Normalizes h8 = 1. Returns null if points are degenerate/collinear.
 *
 * @param {Array<{ x: number, y: number }>} srcPts
 * @param {Array<{ x: number, y: number }>} dstPts
 * @returns {number[] | null}
 */
export function computeHomography(srcPts, dstPts) {
  if (!Array.isArray(srcPts) || !Array.isArray(dstPts) || srcPts.length !== 4 || dstPts.length !== 4) {
    return null;
  }

  const A = [];
  const b = [];

  for (let i = 0; i < 4; i++) {
    const sx = srcPts[i].x;
    const sy = srcPts[i].y;
    const dx = dstPts[i].x;
    const dy = dstPts[i].y;

    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);

    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;

  const H = [...h, 1];
  if (H.some((v) => !Number.isFinite(v))) return null;
  if (!invert3x3(H)) return null;

  return H;
}

/**
 * Analytic inverse of a 3x3 row-major matrix.
 * Returns null if the matrix is singular.
 *
 * @param {number[]} m
 * @returns {number[] | null}
 */
export function invert3x3(m) {
  if (!Array.isArray(m) || m.length !== 9) return null;
  const [a, b, c, d, e, f, g, h, i] = m;

  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;

  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    return null;
  }

  const invDet = 1 / det;
  return [
    A * invDet, D * invDet, G * invDet,
    B * invDet, E * invDet, H * invDet,
    C * invDet, F * invDet, I * invDet,
  ];
}

/**
 * Project a 2D point through a 3x3 homography matrix.
 *
 * @param {number[]} H
 * @param {{ x: number, y: number }} pt
 * @returns {{ x: number, y: number } | null}
 */
export function applyHomography(H, pt) {
  if (!H || !pt) return null;
  const w = H[6] * pt.x + H[7] * pt.y + H[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) return null;
  return {
    x: (H[0] * pt.x + H[1] * pt.y + H[2]) / w,
    y: (H[3] * pt.x + H[4] * pt.y + H[5]) / w,
  };
}

function clampNorm(v) {
  return Math.max(0.01, Math.min(0.99, v));
}

/**
 * Compute exact 4-corner normalized coordinates [Q, P, /, Z] assuming true square
 * keycaps in pixel space given just the centers of Q (0,0) and P (9,0).
 *
 * @param {{ x: number, y: number }} qNorm
 * @param {{ x: number, y: number }} pNorm
 * @param {number} width
 * @param {number} height
 * @param {number} [rowAspect=1.0]
 * @returns {Array<{ x: number, y: number }>}
 */
export function buildSquareCornersFromQP(qNorm, pNorm, width, height, rowAspect = 1.0) {
  const qx = qNorm.x * width;
  const qy = qNorm.y * height;
  const px = pNorm.x * width;
  const py = pNorm.y * height;

  // 1u horizontal vector along Q -> P (9 key pitches apart)
  const vx = (px - qx) / 9.0;
  const vy = (py - qy) / 9.0;

  // 1u perpendicular downward vector (screen Y increases downward)
  const ux = -vy * rowAspect;
  const uy = vx * rowAspect;

  const cornersPx = [
    { x: qx, y: qy },                                     // Q (0, 0)
    { x: qx + 9.0 * vx, y: qy + 9.0 * vy },               // P (9, 0)
    { x: qx + 9.75 * vx + 2.0 * ux, y: qy + 9.75 * vy + 2.0 * uy }, // / (9.75, 2)
    { x: qx + 0.75 * vx + 2.0 * ux, y: qy + 0.75 * vy + 2.0 * uy }, // Z (0.75, 2)
  ];

  return cornersPx.map((p) => ({
    x: clampNorm(p.x / width),
    y: clampNorm(p.y / height),
  }));
}

/**
 * Scale (independently along local Q->P width and perpendicular height axes)
 * and/or rotate the 4 corners around their centroid in true pixel space.
 *
 * @param {Array<{ x: number, y: number }>} corners
 * @param {number} width
 * @param {number} height
 * @param {{ scaleX?: number, scaleY?: number, rotateDeg?: number }} [opts]
 * @returns {Array<{ x: number, y: number }>}
 */
export function transformCorners(corners, width, height, { scaleX = 1, scaleY = 1, rotateDeg = 0 } = {}) {
  const pts = corners.map((c) => ({ x: c.x * width, y: c.y * height }));
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;

  // Local horizontal axis unit vector along Q -> P
  let ax = pts[1].x - pts[0].x;
  let ay = pts[1].y - pts[0].y;
  const alen = Math.hypot(ax, ay);
  if (alen < 1e-6) {
    ax = 1;
    ay = 0;
  } else {
    ax /= alen;
    ay /= alen;
  }
  // Local perpendicular axis unit vector
  const bx = -ay;
  const by = ax;

  const rad = (rotateDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);

  return pts.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;

    // Project onto local (width, height) basis and scale independently
    const lx = (dx * ax + dy * ay) * scaleX;
    const ly = (dx * bx + dy * by) * scaleY;

    // Back to pixel space relative to centroid
    const rx = lx * ax + ly * bx;
    const ry = lx * ay + ly * by;

    // Optional pixel-space rotation around centroid
    const fx = rx * cosR - ry * sinR + cx;
    const fy = rx * sinR + ry * cosR + cy;

    return {
      x: clampNorm(fx / width),
      y: clampNorm(fy / height),
    };
  });
}

const LEFT_HOME_ROW_TIPS = [
  { tipIndex: 20, k: 0.25, w: 0.8 }, // A (Left Pinky)
  { tipIndex: 16, k: 1.25, w: 1.1 }, // S (Left Ring)
  { tipIndex: 12, k: 2.25, w: 1.2 }, // D (Left Middle)
  { tipIndex: 8, k: 3.25, w: 1.5 },  // F (Left Index)
];

const RIGHT_HOME_ROW_TIPS = [
  { tipIndex: 8, k: 6.25, w: 1.5 },  // J (Right Index)
  { tipIndex: 12, k: 7.25, w: 1.2 }, // K (Right Middle)
  { tipIndex: 16, k: 8.25, w: 1.1 }, // L (Right Ring)
  { tipIndex: 20, k: 9.25, w: 0.8 }, // ; (Right Pinky)
];

function avgTipNx(hand) {
  const lms = hand?.landmarks;
  if (!Array.isArray(lms) || lms.length < 21) return null;
  let sum = 0;
  let count = 0;
  for (const idx of [8, 12, 16, 20]) {
    const lm = lms[idx];
    if (lm && Number.isFinite(lm.x)) {
      sum += lm.x;
      count += 1;
    }
  }
  return count > 0 ? sum / count : null;
}

/**
 * Automatically fit the entire QWERTY grid [Q, P, /, Z] from detected hands
 * resting on the home row (ASDF JKL;). Uses weighted least-squares regression
 * in true pixel space and auto-detects swapped L/R handedness when 2 hands are visible.
 *
 * @param {Array<{ hand: 'Left'|'Right', landmarks: Array<{ x: number, y: number }> }>} hands
 * @param {number} width
 * @param {number} height
 * @returns {{ corners: Array<{ x: number, y: number }>, handCount: number, shouldSwapHands: boolean, keyPitchPx: number } | null}
 */
export function fitCornersFromHomeRow(hands, width, height) {
  if (!Array.isArray(hands) || hands.length === 0) return null;

  const valid = hands.filter((h) => Array.isArray(h?.landmarks) && h.landmarks.length >= 21);
  if (valid.length === 0) return null;

  let shouldSwapHands = false;
  const samples = [];

  const pushHandSamples = (hand, mapping) => {
    for (const { tipIndex, k, w } of mapping) {
      const lm = hand.landmarks[tipIndex];
      if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) continue;
      samples.push({ k, w, px: lm.x * width, py: lm.y * height });
    }
  };

  if (valid.length >= 2) {
    const sorted = [...valid]
      .slice(0, 2)
      .sort((a, b) => (avgTipNx(a) ?? 0) - (avgTipNx(b) ?? 0));
    const leftHand = sorted[0];
    const rightHand = sorted[1];
    shouldSwapHands = leftHand.hand !== 'Left';
    pushHandSamples(leftHand, LEFT_HOME_ROW_TIPS);
    pushHandSamples(rightHand, RIGHT_HOME_ROW_TIPS);
  } else {
    const single = valid[0];
    const mapping = single.hand === 'Left' ? LEFT_HOME_ROW_TIPS : RIGHT_HOME_ROW_TIPS;
    pushHandSamples(single, mapping);
  }

  if (samples.length < 3) return null;

  let sumW = 0;
  let sumWK = 0;
  let sumWX = 0;
  let sumWY = 0;
  for (const s of samples) {
    sumW += s.w;
    sumWK += s.w * s.k;
    sumWX += s.w * s.px;
    sumWY += s.w * s.py;
  }

  const meanK = sumWK / sumW;
  const meanX = sumWX / sumW;
  const meanY = sumWY / sumW;

  let varK = 0;
  let covKX = 0;
  let covKY = 0;
  for (const s of samples) {
    const dk = s.k - meanK;
    varK += s.w * dk * dk;
    covKX += s.w * dk * (s.px - meanX);
    covKY += s.w * dk * (s.py - meanY);
  }

  if (varK < 1e-4) return null;

  // 1u rightward vector along home row
  const vx = covKX / varK;
  const vy = covKY / varK;
  const keyPitchPx = Math.hypot(vx, vy);
  if (!Number.isFinite(keyPitchPx) || keyPitchPx < 12) return null;

  // Home-row origin (kx=0, ky=1)
  const x0 = meanX - vx * meanK;
  const y0 = meanY - vy * meanK;

  // 1u perpendicular downward vector
  const ux = -vy;
  const uy = vx;

  // Top-row Q (0,0) and P (9,0)
  const qx = x0 - ux;
  const qy = y0 - uy;
  const px = qx + 9.0 * vx;
  const py = qy + 9.0 * vy;

  const corners = buildSquareCornersFromQP(
    { x: qx / width, y: qy / height },
    { x: px / width, y: py / height },
    width,
    height
  );

  return {
    corners,
    handCount: Math.min(2, valid.length),
    shouldSwapHands,
    keyPitchPx,
  };
}
