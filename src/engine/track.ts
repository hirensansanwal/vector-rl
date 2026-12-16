import type { TrackData, Vec2, WallSegment } from './types.ts';

export const WORLD_WIDTH = 1200;
export const WORLD_HEIGHT = 800;
export const MAX_LIDAR_RANGE = 250;
export const LIDAR_ANGLES_RAD = [
  (-75 * Math.PI) / 180,
  (-56.25 * Math.PI) / 180,
  (-37.5 * Math.PI) / 180,
  (-18.75 * Math.PI) / 180,
  0,
  (18.75 * Math.PI) / 180,
  (37.5 * Math.PI) / 180,
  (56.25 * Math.PI) / 180,
  (75 * Math.PI) / 180,
];

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Standard 2D segment-segment intersection test (proper or endpoint overlap).
 */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const ccw = (p1: Vec2, p2: Vec2, p3: Vec2): number =>
    (p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x);

  const d1 = ccw(c, d, a);
  const d2 = ccw(c, d, b);
  const d3 = ccw(a, b, c);
  const d4 = ccw(a, b, d);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  const onSeg = (p: Vec2, q: Vec2, r: Vec2): boolean =>
    q.x <= Math.max(p.x, r.x) + 1e-6 &&
    q.x >= Math.min(p.x, r.x) - 1e-6 &&
    q.y <= Math.max(p.y, r.y) + 1e-6 &&
    q.y >= Math.min(p.y, r.y) - 1e-6;

  if (Math.abs(d1) < 1e-6 && onSeg(c, a, d)) return true;
  if (Math.abs(d2) < 1e-6 && onSeg(c, b, d)) return true;
  if (Math.abs(d3) < 1e-6 && onSeg(a, c, b)) return true;
  if (Math.abs(d4) < 1e-6 && onSeg(a, d, b)) return true;
  return false;
}

/**
 * Checks whether a polyline (open or closed) has any non-adjacent segment intersections.
 */
export function hasSelfIntersection(points: Vec2[], closed: boolean): boolean {
  const n = points.length;
  if (n < 4) return false;
  const segCount = closed ? n : n - 1;

  for (let i = 0; i < segCount; i++) {
    const a1 = points[i];
    const a2 = points[(i + 1) % n];
    for (let j = i + 2; j < segCount; j++) {
      // Skip adjacent closing edge
      if (closed && i === 0 && j === segCount - 1) continue;
      const b1 = points[j];
      const b2 = points[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Centripetal Catmull-Rom interpolation between p1 and p2 using p0 and p3.
 */
function catmullRomCentripetal(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const alpha = 0.5;
  const tj = (ti: number, a: Vec2, b: Vec2): number => {
    const d = Math.max(1e-4, Math.hypot(b.x - a.x, b.y - a.y));
    return ti + Math.pow(d, alpha);
  };

  const t0 = 0;
  const t1 = tj(t0, p0, p1);
  const t2 = tj(t1, p1, p2);
  const t3 = tj(t2, p2, p3);

  const u = t1 + (t2 - t1) * t;

  const lerpPt = (a: Vec2, b: Vec2, ta: number, tb: number, s: number): Vec2 => {
    const denom = Math.abs(tb - ta) < 1e-6 ? 1e-6 : tb - ta;
    const w = (s - ta) / denom;
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  };

  const A1 = lerpPt(p0, p1, t0, t1, u);
  const A2 = lerpPt(p1, p2, t1, t2, u);
  const A3 = lerpPt(p2, p3, t2, t3, u);

  const B1 = lerpPt(A1, A2, t0, t2, u);
  const B2 = lerpPt(A2, A3, t1, t3, u);

  return lerpPt(B1, B2, t1, t2, u);
}

/**
 * Resample a closed polyline to `targetCount` uniform arc-length vertices.
 */
function resampleClosedPolyline(pts: Vec2[], targetCount: number): Vec2[] {
  const n = pts.length;
  const cum: number[] = new Array(n + 1);
  cum[0] = 0;
  for (let i = 0; i < n; i++) {
    cum[i + 1] = cum[i] + dist(pts[i], pts[(i + 1) % n]);
  }
  const total = cum[n];
  const out: Vec2[] = [];
  let cursor = 0;
  for (let k = 0; k < targetCount; k++) {
    const targetLen = (k / targetCount) * total;
    while (cursor < n - 1 && cum[cursor + 1] < targetLen) {
      cursor++;
    }
    const segLen = Math.max(1e-6, cum[cursor + 1] - cum[cursor]);
    const frac = (targetLen - cum[cursor]) / segLen;
    const a = pts[cursor];
    const b = pts[(cursor + 1) % n];
    out.push({
      x: a.x + (b.x - a.x) * frac,
      y: a.y + (b.y - a.y) * frac,
    });
  }
  return out;
}

/**
 * Ensures closed polygon points are ordered consistently (counter-clockwise in screen space)
 * so inner/outer wall labeling is predictable.
 */
function ensureConsistentWinding(points: Vec2[]): Vec2[] {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area < 0 ? [...points].reverse() : points;
}

/**
 * Builds a smooth closed spline track with inner/outer walls, segment lengths, and LiDAR wall segments.
 */
export function buildTrack(
  id: string,
  name: string,
  code: string,
  rawControlPoints: Vec2[],
  halfWidth = 48,
  sampleCount = 180
): TrackData {
  const controlPoints = ensureConsistentWinding(rawControlPoints);
  const n = controlPoints.length;
  const dense: Vec2[] = [];
  const stepsPerCtrl = 14;

  for (let i = 0; i < n; i++) {
    const p0 = controlPoints[(i - 1 + n) % n];
    const p1 = controlPoints[i];
    const p2 = controlPoints[(i + 1) % n];
    const p3 = controlPoints[(i + 2) % n];
    for (let s = 0; s < stepsPerCtrl; s++) {
      dense.push(catmullRomCentripetal(p0, p1, p2, p3, s / stepsPerCtrl));
    }
  }

  const centerline = resampleClosedPolyline(dense, sampleCount);
  const m = centerline.length;

  // Enforce minimum centerline radius of curvature > halfWidth * 1.25 so offset walls never bow-tie
  for (let pass = 0; pass < 14; pass++) {
    let adjusted = false;
    for (let i = 0; i < m; i++) {
      const prev = centerline[(i - 1 + m) % m];
      const curr = centerline[i];
      const next = centerline[(i + 1) % m];
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-4 || l2 < 1e-4) continue;
      const cross = Math.abs(v1x * v2y - v1y * v2x);
      const avgL = 0.5 * (l1 + l2);
      // Approximate local curvature kappa ≈ sin(theta) / avgL = cross / (l1 * l2 * avgL)
      const kappa = cross / (l1 * l2 * avgL);
      if (kappa * halfWidth > 0.72) {
        centerline[i] = {
          x: curr.x * 0.5 + 0.25 * (prev.x + next.x),
          y: curr.y * 0.5 + 0.25 * (prev.y + next.y),
        };
        adjusted = true;
      }
    }
    if (!adjusted) break;
  }

  const smoothCenterline = resampleClosedPolyline(centerline, sampleCount);
  centerline.splice(0, centerline.length, ...smoothCenterline);

  const innerWall: Vec2[] = new Array(m);
  const outerWall: Vec2[] = new Array(m);

  // Compute smooth normals
  for (let i = 0; i < m; i++) {
    const prev = centerline[(i - 1 + m) % m];
    const curr = centerline[i];
    const next = centerline[(i + 1) % m];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.max(1e-6, Math.hypot(tx, ty));
    const nx = -ty / tLen;
    const ny = tx / tLen;

    innerWall[i] = { x: curr.x - nx * halfWidth, y: curr.y - ny * halfWidth };
    outerWall[i] = { x: curr.x + nx * halfWidth, y: curr.y + ny * halfWidth };
  }

  // Relax any remaining local tangent reversals on inner/outer walls (prevents bow-tie crossings on tight hairpins)
  const relaxWall = (wall: Vec2[]) => {
    for (let pass = 0; pass < 24; pass++) {
      let fixed = false;
      for (let i = 0; i < m; i++) {
        const cPrev = centerline[(i - 1 + m) % m];
        const cNext = centerline[(i + 1) % m];
        const tx = cNext.x - cPrev.x;
        const ty = cNext.y - cPrev.y;

        const wPrev = wall[(i - 1 + m) % m];
        const wCurr = wall[i];
        const wNext = wall[(i + 1) % m];

        const d1 = (wCurr.x - wPrev.x) * tx + (wCurr.y - wPrev.y) * ty;
        const d2 = (wNext.x - wCurr.x) * tx + (wNext.y - wCurr.y) * ty;
        if (d1 <= 0 || d2 <= 0) {
          wall[i] = {
            x: 0.5 * (wPrev.x + wNext.x),
            y: 0.5 * (wPrev.y + wNext.y),
          };
          fixed = true;
        }
      }
      if (!fixed) break;
    }
  };
  relaxWall(innerWall);
  relaxWall(outerWall);

  // Smooth wall kinks with 1 light Laplacian pass on extreme pinches while preserving width
  const wallSegments: WallSegment[] = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    wallSegments.push({
      ax: innerWall[i].x,
      ay: innerWall[i].y,
      bx: innerWall[j].x,
      by: innerWall[j].y,
    });
    wallSegments.push({
      ax: outerWall[i].x,
      ay: outerWall[i].y,
      bx: outerWall[j].x,
      by: outerWall[j].y,
    });
  }

  const segLengths = new Float32Array(m);
  const cumLengths = new Float32Array(m);
  let totalLength = 0;
  for (let i = 0; i < m; i++) {
    const len = dist(centerline[i], centerline[(i + 1) % m]);
    segLengths[i] = len;
    cumLengths[i] = totalLength;
    totalLength += len;
  }

  return {
    id,
    name,
    code,
    halfWidth,
    controlPoints,
    centerline,
    innerWall,
    outerWall,
    wallSegments,
    segLengths,
    cumLengths,
    totalLength,
    sectorIndices: [0, Math.floor(m / 3), Math.floor((2 * m) / 3)],
  };
}

/**
 * Validates a user-drawn custom track polygon (non-self-intersecting, sufficient size).
 */
export function validateCustomTrackPoints(points: Vec2[]): { valid: boolean; reason?: string } {
  if (points.length < 6) {
    return { valid: false, reason: 'Draw a larger closed loop (at least 6 waypoints).' };
  }
  // Simplify close points before intersection test
  const filtered: Vec2[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (dist(filtered[filtered.length - 1], points[i]) > 18) {
      filtered.push(points[i]);
    }
  }
  if (filtered.length >= 2 && dist(filtered[0], filtered[filtered.length - 1]) < 18) {
    filtered.pop();
  }
  if (filtered.length < 5) {
    return { valid: false, reason: 'Circuit perimeter too short.' };
  }
  if (hasSelfIntersection(filtered, true)) {
    return { valid: false, reason: 'Self-intersecting ribbon detected — loops cannot cross.' };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of filtered) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (maxX - minX < 220 || maxY - minY < 160) {
    return { valid: false, reason: 'Circuit span too small — draw wider corners.' };
  }
  return { valid: true };
}

/**
 * Downsamples raw freehand stroke into clean spline control points.
 */
export function resampleStrokeForTrack(rawPoints: Vec2[], spacing = 58): Vec2[] {
  if (rawPoints.length === 0) return [];
  const out: Vec2[] = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    if (dist(out[out.length - 1], rawPoints[i]) >= spacing) {
      out.push(rawPoints[i]);
    }
  }
  if (out.length > 2 && dist(out[0], out[out.length - 1]) < spacing * 0.65) {
    out.pop();
  }
  return out;
}

/**
 * Parametric 2D Ray–Line Segment intersection returning closest hit distance t in [0, maxRange].
 */
export function castSingleRay(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxRange: number,
  segments: WallSegment[]
): number {
  let minT = maxRange;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const sx = seg.bx - seg.ax;
    const sy = seg.by - seg.ay;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-8) continue;

    const qx = seg.ax - ox;
    const qy = seg.ay - oy;
    const t = (qx * sy - qy * sx) / denom;
    if (t < 0 || t >= minT) continue;

    const u = (qx * dy - qy * dx) / denom;
    if (u >= 0 && u <= 1) {
      minT = t;
    }
  }
  return minT;
}

/**
 * Casts all 9 LiDAR rays across [-75 deg .. +75 deg] relative to heading theta.
 */
export function castLidarFan(
  x: number,
  y: number,
  theta: number,
  track: TrackData,
  outDistances: Float32Array,
  outHitX: Float32Array,
  outHitY: Float32Array
): void {
  const segments = track.wallSegments;
  for (let r = 0; r < 9; r++) {
    const angle = theta + LIDAR_ANGLES_RAD[r];
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const hitDist = castSingleRay(x, y, dx, dy, MAX_LIDAR_RANGE, segments);
    outDistances[r] = hitDist / MAX_LIDAR_RANGE;
    outHitX[r] = x + dx * hitDist;
    outHitY[r] = y + dy * hitDist;
  }
}

/**
 * Local-window spline progress tracker over [trackIdx - 2, trackIdx + 4].
 * Prevents cross-lane deltaS teleportation and circle farming.
 */
export function updateLocalSplineProgress(
  x: number,
  y: number,
  prevIdx: number,
  prevS: number,
  track: TrackData
): { idx: number; s: number; deltaS: number; dCenter: number } {
  const m = track.centerline.length;
  let bestIdx = prevIdx;
  let bestDistSq = Infinity;
  let bestT = 0;

  for (let offset = -2; offset <= 4; offset++) {
    const idx = ((prevIdx + offset) % m + m) % m;
    const a = track.centerline[idx];
    const b = track.centerline[(idx + 1) % m];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const lenSq = vx * vx + vy * vy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / lenSq)) : 0;
    const px = a.x + vx * t;
    const py = a.y + vy * t;
    const dSq = (x - px) * (x - px) + (y - py) * (y - py);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = idx;
      bestT = t;
    }
  }

  const sNew = track.cumLengths[bestIdx] + bestT * track.segLengths[bestIdx];
  let deltaS = sNew - prevS;
  if (deltaS < -track.totalLength * 0.5) {
    deltaS += track.totalLength;
  } else if (deltaS > track.totalLength * 0.5) {
    deltaS -= track.totalLength;
  }

  return {
    idx: bestIdx,
    s: sNew,
    deltaS,
    dCenter: Math.sqrt(bestDistSq),
  };
}

/**
 * Checks if car center has crossed outside track walls or collided with wall segments.
 */
export function checkTrackCollision(
  x: number,
  y: number,
  dCenter: number,
  carRadius: number,
  track: TrackData
): boolean {
  if (dCenter > track.halfWidth - carRadius) {
    return true;
  }
  const rSq = carRadius * carRadius;
  const segs = track.wallSegments;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const vx = seg.bx - seg.ax;
    const vy = seg.by - seg.ay;
    const lenSq = vx * vx + vy * vy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - seg.ax) * vx + (y - seg.ay) * vy) / lenSq)) : 0;
    const px = seg.ax + vx * t;
    const py = seg.ay + vy * t;
    const dx = x - px;
    const dy = y - py;
    if (dx * dx + dy * dy <= rSq) {
      return true;
    }
  }
  return false;
}

export interface PresetTrackSpec {
  id: string;
  name: string;
  code: string;
  halfWidth: number;
  controlPoints: Vec2[];
}

export const PRESET_TRACKS: PresetTrackSpec[] = [
  {
    id: 'monza-chicane',
    name: 'MONZA // CHICANE',
    code: 'CIRCUIT 01',
    halfWidth: 44,
    controlPoints: [
      { x: 245, y: 135 },
      { x: 525, y: 115 },
      { x: 790, y: 130 },
      { x: 960, y: 210 },
      { x: 845, y: 315 },
      { x: 940, y: 410 },
      { x: 1055, y: 500 },
      { x: 1015, y: 650 },
      { x: 785, y: 685 },
      { x: 545, y: 625 },
      { x: 350, y: 675 },
      { x: 165, y: 590 },
      { x: 145, y: 405 },
      { x: 285, y: 305 },
      { x: 155, y: 205 },
    ],
  },
  {
    id: 'suzuka-hairpin',
    name: 'SUZUKA // HAIRPIN',
    code: 'CIRCUIT 02',
    halfWidth: 44,
    controlPoints: [
      { x: 180, y: 160 },
      { x: 415, y: 120 },
      { x: 585, y: 245 },
      { x: 755, y: 135 },
      { x: 970, y: 170 },
      { x: 1060, y: 335 },
      { x: 935, y: 475 },
      { x: 745, y: 415 },
      { x: 645, y: 535 },
      { x: 830, y: 640 },
      { x: 650, y: 705 },
      { x: 380, y: 645 },
      { x: 195, y: 670 },
      { x: 125, y: 495 },
      { x: 280, y: 390 },
      { x: 145, y: 275 },
    ],
  },
  {
    id: 'interlagos-drift',
    name: 'INTERLAGOS // DRIFT',
    code: 'CIRCUIT 03',
    halfWidth: 46,
    controlPoints: [
      { x: 230, y: 140 },
      { x: 610, y: 125 },
      { x: 940, y: 170 },
      { x: 1065, y: 340 },
      { x: 970, y: 525 },
      { x: 775, y: 520 },
      { x: 690, y: 375 },
      { x: 535, y: 365 },
      { x: 485, y: 525 },
      { x: 645, y: 635 },
      { x: 440, y: 695 },
      { x: 190, y: 630 },
      { x: 135, y: 430 },
      { x: 220, y: 270 },
    ],
  },
];

export function createPresetTrack(index: number): TrackData {
  const spec = PRESET_TRACKS[((index % PRESET_TRACKS.length) + PRESET_TRACKS.length) % PRESET_TRACKS.length];
  return buildTrack(spec.id, spec.name, spec.code, spec.controlPoints, spec.halfWidth, 180);
}
