// Turns the shadow of the scan, seen from above, into the inner outline of the box.

const MIN_INWARD_ANGLE_DEG = 80;
export const MIN_WALL_MM = 8;
const SMOOTHING_RADII_MM = [3, 6];
const ROUND_EDGE_SMOOTHING_MM = 20;
const ROUND_EDGE_BLEND_MM = 4;
const MAX_UNEVENNESS = 0.02;
const MAX_EXTRA_AREA_FOR_SYMMETRY = 1.1;
export const BASE_LIP_MM = 2.5;
export const LID_RIM_EXTRA_MM = 4;
// Fingers would be too short to hold anything on gentler corners, and long and easy to break on sharper ones.
const MIN_FINGER_TURN_DEG = 60;
const MAX_FINGER_TURN_DEG = 120;
// From test cuts in 3 mm plywood, across the grain that bends worst. Thicker wood needs longer hinges.
const HINGE_MM_PER_DEGREE_AT_3MM = 0.3;
const MIN_HINGE_MM_AT_3MM = 6;

export interface Point {
  x: number;
  y: number;
}

export interface FootprintOptions {
  sides: number;
  allowConcave: boolean;
  xyTolerance: number;
  materialThickness: number;
  livingHinge: boolean;
}

export interface Footprint {
  innerPolygon: Point[];
  scanOutline: Point[];
  statusNote: string;
}

export function computeBoxFootprint(positions: ArrayLike<number>, options: FootprintOptions): Footprint {
  const { sides, allowConcave, xyTolerance, materialThickness } = options;
  const hull = computeConvexHull(uniquePoints(positions));
  const addTolerance = (poly: Point[]) => offsetPolygon(ensureCCW(poly), xyTolerance);

  const smoothOutline = (scan: ArrayLike<number>) =>
    traceShadow(scan, uniquePoints(scan), hull, ROUND_EDGE_SMOOTHING_MM) ?? hull;

  if (sides <= 4) {
    return { innerPolygon: addTolerance(minAreaBoundingRect(hull)), scanOutline: smoothOutline(positions), statusNote: "" };
  }

  const smallestBox = (outline: Point[], mirror?: Mirror): Point[] | null => {
    let best: Point[] | null = null;
    const findHardToCut = (poly: Point[]) => hardToCut(addTolerance(poly), materialThickness);
    const consider = (outline: Point[]) => {
      const poly = addTolerance(outline);
      if (poly.length > sides || !canBeBuilt(poly, materialThickness)) return;
      // Later boxes have fewer walls to glue, so they win when the fit is about the same.
      if (!best || polygonArea(poly) < polygonArea(best) * 1.002) best = poly;
    };
    for (const simpler of simplifyOutward(outline, findHardToCut, mirror)) {
      consider(simpler);
      // An even box rarely has an odd number of walls, so take one wall away on one side only.
      if (mirror && sides % 2 === 1 && simpler.length === sides + 1) {
        const oneLess = removeEasiestWall(simpler, findHardToCut(simpler));
        if (oneLess) consider(oneLess);
      }
    }
    return best;
  };

  const smallestBoxAround = (scan: ArrayLike<number>, mirror?: Mirror): Point[] | null => {
    const points = uniquePoints(scan);
    const scanHull = computeConvexHull(points);
    const contours = allowConcave ? SMOOTHING_RADII_MM.map((radius) => traceShadow(scan, points, scanHull, radius)) : [];
    return [scanHull, ...contours]
      .map((outline) => outline && mirror ? makeSymmetric(outline, points, mirror) : outline)
      .map((outline) => outline && smallestBox(outline, mirror))
      .filter((poly) => poly !== null)
      .sort((a, b) => polygonArea(a) - polygonArea(b))[0];
  };

  let scanOutline = smoothOutline(positions);
  let innerPolygon = smallestBoxAround(positions) ?? addTolerance(minAreaBoundingRect(hull));
  const mirror = findMirror(traceShadow(positions, uniquePoints(positions), hull, SMOOTHING_RADII_MM[0]) ?? hull);
  const symmetric = mirror && smallestBoxAround(withMirrorImage(positions, mirror), mirror);
  if (symmetric && polygonArea(symmetric) <= polygonArea(innerPolygon) * MAX_EXTRA_AREA_FOR_SYMMETRY) {
    innerPolygon = symmetric;
    scanOutline = smoothOutline(withMirrorImage(positions, mirror));
  }

  if (options.livingHinge) {
    const cuts = innerPolygon.map((_, i) => {
      const hinge = hingeAt(innerPolygon, i, materialThickness);
      return hinge ? hinge.radius * (1 / Math.cos(outwardTurn(innerPolygon, i) / 2) - 1) : 0;
    });
    innerPolygon = offsetPolygon(innerPolygon, Math.max(0, Math.max(...cuts) - xyTolerance));
  }

  const notes: string[] = [];
  if (allowConcave) {
    notes.push(
      hasReflexVertex(innerPolygon)
        ? "The box follows the dents."
        : "No dents that are easy to cut, so the box goes around them.",
    );
  }
  if (innerPolygon.length < sides) {
    notes.push(`${innerPolygon.length} walls are enough. More walls would be too small or not fit better.`);
  }
  return { innerPolygon, scanOutline, statusNote: notes.join(" ") };
}

interface Mirror {
  reflect: (p: Point) => Point;
  // Distance from the middle line, negative on the other side.
  side: (p: Point) => number;
  along: (p: Point) => number;
}

function mirrorAt(center: Point, angle: number, shift: number): Mirror {
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);
  const side = (p: Point) => (p.x - center.x) * nx + (p.y - center.y) * ny - shift;
  return {
    side,
    along: (p) => p.y * nx - p.x * ny,
    reflect: (p) => ({ x: p.x - 2 * side(p) * nx, y: p.y - 2 * side(p) * ny }),
  };
}

// Finds the middle line of a scan that is almost symmetric. Small differences are common in scans, and
// without this they give a box with very different walls on each side.
function findMirror(contour: Point[]): Mirror | null {
  const samples = evenlySpaced(contour, 80);
  const size = Math.max(...contour.map((p) => dist(p, contour[0])));
  const center = polygonCentroid(contour);
  const unevenness = (mirror: Mirror) =>
    samples.reduce((sum, p) => sum + distancePointToPolygon(mirror.reflect(p), contour), 0) / samples.length / size;

  let best = { angle: 0, shift: 0, score: Infinity };
  const tryMirror = (angle: number, shift: number) => {
    const score = unevenness(mirrorAt(center, angle, shift));
    // A tiny gain is only noise, and following it would tilt the box.
    if (score < best.score * 0.95) best = { angle, shift, score };
  };
  for (let degrees = 0; degrees < 180; degrees += 2) tryMirror((degrees * Math.PI) / 180, 0);
  for (const step of [2, 1, 0.5, 0.25]) {
    const { angle, shift } = best;
    for (const turn of [-1, 0, 1]) {
      for (const move of [-1, 0, 1]) {
        tryMirror(angle + (turn * step * Math.PI) / 360, shift + (move * step * size) / 100);
      }
    }
  }
  return best.score <= MAX_UNEVENNESS ? mirrorAt(center, best.angle, best.shift) : null;
}

function evenlySpaced(poly: Point[], count: number): Point[] {
  const perimeter = poly.reduce((sum, p, i) => sum + dist(p, poly[(i + 1) % poly.length]), 0);
  const step = perimeter / count;
  const samples: Point[] = [];
  let next = 0;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const length = dist(a, b);
    for (; next < length; next += step) {
      samples.push({ x: a.x + ((b.x - a.x) * next) / length, y: a.y + ((b.y - a.y) * next) / length });
    }
    next -= length;
  });
  return samples;
}

function withMirrorImage(positions: ArrayLike<number>, mirror: Mirror): Float32Array {
  const both = new Float32Array(positions.length * 2);
  both.set(positions);
  for (let i = 0; i < positions.length; i += 3) {
    const p = mirror.reflect({ x: positions[i], y: positions[i + 1] });
    both.set([p.x, p.y, positions[i + 2]], positions.length + i);
  }
  return both;
}

// Keeps one half of the outline and mirrors it, so that both halves have exactly the same corners.
function makeSymmetric(outline: Point[], points: Point[], mirror: Mirror): Point[] | null {
  const n = outline.length;
  const starts = outline.flatMap((p, i) =>
    mirror.side(p) <= 0 && mirror.side(outline[(i + 1) % n]) > 0 ? [i] : [],
  );
  if (starts.length !== 1) return null;

  const start = starts[0];
  const half: Point[] = [];
  let i = start + 1;
  for (; mirror.side(outline[i % n]) > 0; i++) half.push(outline[i % n]);

  const onMiddleLine = (a: Point, b: Point): Point => {
    const t = mirror.side(a) / (mirror.side(a) - mirror.side(b));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  const isTip = (middle: Point, corner: Point) => Math.abs(mirror.along(middle) - mirror.along(corner)) > 0.5;
  const first = onMiddleLine(outline[start], half[0]);
  const last = onMiddleLine(half[half.length - 1], outline[i % n]);

  return growToHold(points, [
    ...(isTip(first, half[0]) ? [first] : []),
    ...half,
    ...(isTip(last, half[half.length - 1]) ? [last] : []),
    ...half.map(mirror.reflect).reverse(),
  ]);
}

function growToHold(points: Point[], poly: Point[]): Point[] {
  const outside = points.filter((p) => !pointInPolygon(p, poly)).map((p) => distancePointToPolygon(p, poly));
  return offsetPolygon(poly, outside.reduce((max, d) => Math.max(max, d), 0) + 0.1);
}

// Walls are glued on the outside of the outline, so at an inward corner they need to be shorter
// or they would bump into each other.
export function wallTrims(poly: Point[], materialThickness: number): number[] {
  return poly.map((_, i) => {
    const turn = inwardTurn(poly, i);
    return turn > 0 ? materialThickness * Math.tan(turn / 2) + 0.2 : 0;
  });
}

function inwardTurn(poly: Point[], i: number): number {
  const prev = poly[(i - 1 + poly.length) % poly.length];
  const curr = poly[i];
  const next = poly[(i + 1) % poly.length];
  const cross = cross2D(prev, curr, next);
  if (cross >= -1e-4) return 0;
  return Math.atan2(-cross, (curr.x - prev.x) * (next.x - curr.x) + (curr.y - prev.y) * (next.y - curr.y));
}

export function fingerCorners(poly: Point[]): boolean[] {
  return poly.map((_, i) => {
    const degrees = (outwardTurn(poly, i) * 180) / Math.PI;
    return degrees > MIN_FINGER_TURN_DEG - 0.1 && degrees < MAX_FINGER_TURN_DEG + 0.1;
  });
}

export function outwardTurn(poly: Point[], i: number): number {
  const prev = poly[(i - 1 + poly.length) % poly.length];
  const curr = poly[i];
  const next = poly[(i + 1) % poly.length];
  const dot = (curr.x - prev.x) * (next.x - curr.x) + (curr.y - prev.y) * (next.y - curr.y);
  return Math.atan2(cross2D(prev, curr, next), dot);
}

export interface Hinge {
  // Of the inner face of the bent wall.
  radius: number;
  // How far from the corner the bend starts, on both walls.
  setBack: number;
  length: number;
}

function hingeAt(poly: Point[], i: number, materialThickness: number): Hinge | null {
  const turn = outwardTurn(poly, i);
  const degrees = (turn * 180) / Math.PI;
  if (degrees < 0.5 || degrees >= MIN_FINGER_TURN_DEG - 0.1) return null;
  const length = (Math.max(MIN_HINGE_MM_AT_3MM, degrees * HINGE_MM_PER_DEGREE_AT_3MM) * materialThickness) / 3;
  const radius = length / turn - materialThickness / 2;
  return { radius, setBack: radius * Math.tan(turn / 2), length };
}

export function hingeCorners(poly: Point[], materialThickness: number): (Hinge | null)[] {
  const n = poly.length;
  const trims = wallTrims(poly, materialThickness);
  const hasFlatPart = (wall: number) =>
    dist(poly[wall], poly[(wall + 1) % n]) - trims[wall] - trims[(wall + 1) % n] >= MIN_WALL_MM;
  const hinges = poly.map((_, i) => {
    const hinge = hingeAt(poly, i, materialThickness);
    if (!hinge) return null;
    const before = trims[i];
    trims[i] = hinge.setBack;
    if (hasFlatPart(i) && hasFlatPart((i - 1 + n) % n)) return hinge;
    trims[i] = before;
    return null;
  });
  // A closed ring cannot be cut flat, so one corner stays open.
  if (hinges.every(Boolean)) hinges[0] = null;
  return hinges;
}

// Replaces the points at each hinged corner with a curve, at the given distance outside the bent wall's inner face.
export function roundCorners(corners: Point[][], poly: Point[], hinges: (Hinge | null)[], distance: number): Point[][] {
  return corners.map((points, i) => {
    const hinge = hinges[i];
    if (!hinge) return points;
    const [prev, p] = [poly[(i - 1 + poly.length) % poly.length], poly[i]];
    const u = { x: (p.x - prev.x) / dist(prev, p), y: (p.y - prev.y) / dist(prev, p) };
    const center = {
      x: p.x - u.x * hinge.setBack - u.y * hinge.radius,
      y: p.y - u.y * hinge.setBack + u.x * hinge.radius,
    };
    const turn = outwardTurn(poly, i);
    const from = Math.atan2(-u.x, u.y);
    const steps = Math.ceil(turn / (Math.PI / 60));
    return Array.from({ length: steps + 1 }, (_, k) => ({
      x: center.x + Math.cos(from + (turn * k) / steps) * (hinge.radius + distance),
      y: center.y + Math.sin(from + (turn * k) / steps) * (hinge.radius + distance),
    }));
  });
}

interface HardToCut {
  corners: boolean[];
  walls: boolean[];
}

function hardToCut(poly: Point[], materialThickness: number): HardToCut {
  const maxTurn = Math.PI - (MIN_INWARD_ANGLE_DEG * Math.PI) / 180;
  const corners = poly.map((_, i) => inwardTurn(poly, i) > maxTurn);
  const trims = wallTrims(poly, materialThickness).map((trim, i) => (corners[i] ? 0 : trim));
  const walls = poly.map((p, i) => {
    const next = (i + 1) % poly.length;
    return dist(p, poly[next]) - trims[i] - trims[next] < MIN_WALL_MM;
  });
  return { corners, walls };
}

function canBeBuilt(poly: Point[], materialThickness: number): boolean {
  const { corners, walls } = hardToCut(poly, materialThickness);
  if (corners.includes(true) || walls.includes(true)) return false;

  // The lid is wider than the box, so a narrow dent can close up in the lid.
  const lid = offsetPolygon(poly, materialThickness + BASE_LIP_MM + LID_RIM_EXTRA_MM);
  const n = poly.length;
  return lid.every((a, i) => {
    const b = lid[(i + 1) % n];
    const p = poly[i];
    const q = poly[(i + 1) % n];
    if ((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y) <= 0) return false;
    return lid.every((c, j) => {
      const d = lid[(j + 1) % n];
      const isNeighbour = j === i || (j + 1) % n === i || (i + 1) % n === j;
      return isNeighbour || cross2D(a, b, c) * cross2D(a, b, d) >= 0 || cross2D(c, d, a) * cross2D(c, d, b) >= 0;
    });
  });
}

function uniquePoints(positions: ArrayLike<number>): Point[] {
  const seen = new Set<number>();
  const points: Point[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const key = Math.round(x * 2) * 100000 + Math.round(y * 2);
    if (seen.has(key)) continue;
    seen.add(key);
    points.push({ x, y });
  }
  return points;
}

export function cross2D(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function polygonArea(poly: Point[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

export function ensureCCW(poly: Point[]): Point[] {
  if (polygonArea(poly) < 0) return [...poly].reverse();
  return [...poly];
}

export function polygonCentroid(poly: Point[]): Point {
  let cx = 0, cy = 0, aSum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = a.x * b.y - b.x * a.y;
    aSum += c;
    cx += (a.x + b.x) * c;
    cy += (a.y + b.y) * c;
  }
  if (Math.abs(aSum) < 1e-6) {
    const n = poly.length || 1;
    return {
      x: poly.reduce((s, p) => s + p.x, 0) / n,
      y: poly.reduce((s, p) => s + p.y, 0) / n
    };
  }
  return { x: cx / (3 * aSum), y: cy / (3 * aSum) };
}

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function computeConvexHull(pts: Point[]): Point[] {
  if (pts.length <= 3) return ensureCCW(pts);
  const sorted = [...pts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function minAreaBoundingRect(hull: Point[]): Point[] {
  let bestArea = Infinity;
  let bestRect = hull;

  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const cosA = Math.cos(-angle);
    const sinA = Math.sin(-angle);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of hull) {
      const rx = p.x * cosA - p.y * sinA;
      const ry = p.x * sinA + p.y * cosA;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }

    const area = (maxX - minX) * (maxY - minY);
    if (area < bestArea) {
      bestArea = area;
      const cosB = Math.cos(angle);
      const sinB = Math.sin(angle);
      const corners = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY }
      ];
      bestRect = corners.map(c => ({
        x: c.x * cosB - c.y * sinB,
        y: c.x * sinB + c.y * cosB
      }));
    }
  }
  return bestRect;
}

function intersectLines(p1: Point, p2: Point, p3: Point, p4: Point) {
  const dx1 = p2.x - p1.x, dy1 = p2.y - p1.y;
  const dx2 = p4.x - p3.x, dy2 = p4.y - p3.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-8) return null;
  const t = ((p3.x - p1.x) * dy2 - (p3.y - p1.y) * dx2) / denom;
  const u = ((p3.x - p1.x) * dy1 - (p3.y - p1.y) * dx1) / denom;
  return {
    x: p1.x + t * dx1,
    y: p1.y + t * dy1,
    t,
    u
  };
}

// Removes one wall at a time, starting with the ones that are hard to cut. It only ever adds area, so the
// scan always stays inside: it fills a dent, or extends the two walls next to a removed wall until they meet.
// With a mirror, it does the same on both sides.
function* simplifyOutward(
  outline: Point[],
  findHardToCut: (poly: Point[]) => HardToCut,
  mirror?: Mirror,
): Generator<Point[]> {
  let poly: Point[] | null = outline;
  while (poly && poly.length > 4) {
    yield poly;
    poly = removeEasiestWall(poly, findHardToCut(poly), mirror);
  }
}

function removeEasiestWall(poly: Point[], hard: HardToCut, mirror?: Mirror): Point[] | null {
  const n = poly.length;
  let best: Point[] | null = null;
  let bestIsRepair = false;
  let bestArea = Infinity;

  for (let i = 0; i < n; i++) {
    const isDent = isInward(poly, i);
    const isRepair = hard.walls[i] || (isDent && (hard.corners[i] || hard.walls[(i - 1 + n) % n]));
    const candidates = mirror
      ? [removeOnBothSides(poly, i, mirror), flattenTip(poly, i, mirror)]
      : [removeWall(poly, i)];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const area = polygonArea(candidate);
      if (isRepair === bestIsRepair ? area < bestArea : isRepair) {
        best = candidate;
        bestIsRepair = isRepair;
        bestArea = area;
      }
    }
  }
  return best;
}

function isInward(poly: Point[], i: number): boolean {
  const n = poly.length;
  return cross2D(poly[(i - 1 + n) % n], poly[i], poly[(i + 1) % n]) <= 0;
}

function removeWall(poly: Point[], i: number): Point[] | null {
  const n = poly.length;
  const [prev, a, b, next] = [-1, 0, 1, 2].map((k) => poly[(i + k + n) % n]);
  const others = Array.from({ length: n - 3 }, (_, k) => poly[(i + 2 + k) % n]);
  if (isInward(poly, i)) {
    return others.some((p) => pointInPolygon(p, [prev, a, b])) ? null : [prev, b, ...others];
  }
  const hit = cross2D(a, b, next) > 0 && intersectLines(prev, a, b, next);
  if (!hit || hit.t < 1 - 1e-5 || hit.u > 1e-5) return null;
  return others.some((p) => pointInPolygon(p, [a, hit, b])) ? null : [prev, hit, ...others];
}

function removeOnBothSides(poly: Point[], i: number, mirror: Mirror): Point[] | null {
  const removed = removeWall(poly, i);
  if (!removed) return null;
  // Going around the other side, a wall starts at the corner where this one ends.
  const twin = mirror.reflect(poly[isInward(poly, i) ? i : (i + 1) % poly.length]);
  if (dist(twin, poly[i]) < 1e-3) return removed;
  const twinIndex = removed.findIndex((p) => dist(p, twin) < 1e-3);
  const both = twinIndex < 0 ? null : removeWall(removed, twinIndex);
  return both && isSymmetric(both, mirror) ? both : null;
}

function isSymmetric(poly: Point[], mirror: Mirror): boolean {
  return poly.every((p) => poly.some((q) => dist(q, mirror.reflect(p)) < 1e-3));
}

// Replaces a tip on the middle line with one straight wall.
function flattenTip(poly: Point[], i: number, mirror: Mirror): Point[] | null {
  const n = poly.length;
  const tip = poly[i];
  if (n < 6 || Math.abs(mirror.side(tip)) > 1e-3 || isInward(poly, i)) return null;
  const [before, a] = [poly[(i - 2 + n) % n], poly[(i - 1 + n) % n]];
  const across = mirror.reflect(a);
  const hit = intersectLines(before, a, tip, { x: tip.x + across.x - a.x, y: tip.y + across.y - a.y });
  if (!hit || hit.t < 1) return null;
  const others = Array.from({ length: n - 3 }, (_, k) => poly[(i + 2 + k) % n]);
  const corner = { x: hit.x, y: hit.y };
  if (others.some((p) => pointInPolygon(p, [a, corner, tip]))) return null;
  return [corner, mirror.reflect(corner), ...others];
}

function traceShadow(
  positions: ArrayLike<number>,
  points: Point[],
  hull: Point[],
  smoothingRadiusMm: number,
): Point[] | null {
  const minX = Math.min(...hull.map((p) => p.x));
  const minY = Math.min(...hull.map((p) => p.y));
  const width = Math.max(...hull.map((p) => p.x)) - minX;
  const height = Math.max(...hull.map((p) => p.y)) - minY;
  if (width < 5 || height < 5) return null;

  const maxGrid = 280;
  const padMm = Math.max(8, smoothingRadiusMm + 2, Math.min(20, Math.max(width, height) * 0.15));
  const totalW = width + padMm * 2;
  const totalH = height + padMm * 2;
  const scale = Math.min(2.0, maxGrid / Math.max(totalW, totalH));

  const gw = Math.ceil(totalW * scale);
  const gh = Math.ceil(totalH * scale);
  const originX = minX - padMm;
  const originY = minY - padMm;

  const mask = new Uint8Array(gw * gh);
  for (let i = 0; i < positions.length; i += 9) {
    const [a, b, c] = [i, i + 3, i + 6].map((k) => ({
      x: (positions[k] - originX) * scale - 0.5,
      y: (positions[k + 1] - originY) * scale - 0.5,
    }));
    fillTriangle(mask, gw, a, b, c);
  }

  const rPx = Math.max(2, Math.round(smoothingRadiusMm * scale));
  const closed = invert(grow(invert(grow(mask, gw, rPx)), gw, rPx));

  const contour = traceOuterContour(closed, gw, gh, originX, originY, scale);
  if (!contour || contour.length < 4) return null;

  return growToHold(points, douglasPeuckerClosed(ensureCCW(contour), 0.5));
}

function fillTriangle(mask: Uint8Array, gridWidth: number, a: Point, b: Point, c: Point): void {
  const [p, q, r] = ensureCCW([a, b, c]);
  const maxX = Math.floor(Math.max(a.x, b.x, c.x));
  const maxY = Math.floor(Math.max(a.y, b.y, c.y));
  for (let y = Math.ceil(Math.min(a.y, b.y, c.y)); y <= maxY; y++) {
    for (let x = Math.ceil(Math.min(a.x, b.x, c.x)); x <= maxX; x++) {
      const pixel = { x, y };
      if (cross2D(p, q, pixel) >= 0 && cross2D(q, r, pixel) >= 0 && cross2D(r, p, pixel) >= 0) {
        mask[y * gridWidth + x] = 1;
      }
    }
  }
}

function invert(mask: Uint8Array): Uint8Array {
  return mask.map((v) => 1 - v);
}

function grow(mask: Uint8Array, width: number, radius: number): Uint8Array {
  const grown = mask.slice();
  const height = mask.length / width;
  for (let i = 0; i < mask.length; i++) {
    const isEdge = mask[i] && !(mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width]);
    if (!isEdge) continue;
    const x = i % width;
    const y = (i - x) / width;
    for (let dy = -radius; dy <= radius; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      const reach = Math.floor(Math.sqrt(radius * radius - dy * dy));
      const row = (y + dy) * width;
      grown.fill(1, row + Math.max(0, x - reach), row + Math.min(width, x + reach + 1));
    }
  }
  return grown;
}

function traceOuterContour(
  mask: Uint8Array,
  w: number,
  h: number,
  originX: number,
  originY: number,
  scale: number,
): Point[] | null {
  let startX = -1, startY = -1;
  outer: for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (mask[y * w + x] === 1) {
        startX = x;
        startY = y;
        break outer;
      }
    }
  }
  if (startX === -1) return null;

  const dirs = [
    [-1, 0], [-1, -1], [0, -1], [1, -1],
    [1, 0], [1, 1], [0, 1], [-1, 1]
  ];

  const contour: Point[] = [];
  let cx = startX, cy = startY;
  let backDir = 0;
  const maxSteps = w * h;

  for (let step = 0; step < maxSteps; step++) {
    contour.push({
      x: originX + (cx + 0.5) / scale,
      y: originY + (cy + 0.5) / scale
    });

    let found = false;
    for (let i = 0; i < 8; i++) {
      const d = (backDir + i) % 8;
      const nx = cx + dirs[d][0];
      const ny = cy + dirs[d][1];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && mask[ny * w + nx] === 1) {
        cx = nx;
        cy = ny;
        backDir = (d + 5) % 8;
        found = true;
        break;
      }
    }
    if (!found || (cx === startX && cy === startY && step > 2)) break;
  }
  return contour;
}

function douglasPeuckerClosed(pts: Point[], epsilon: number): Point[] {
  if (pts.length <= 4) return pts;
  let idxB = Math.floor(pts.length / 2);
  let maxD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[0], pts[i]);
    if (d > maxD) { maxD = d; idxB = i; }
  }
  const half1 = dpRecursive(pts.slice(0, idxB + 1), epsilon);
  const half2 = dpRecursive(pts.slice(idxB).concat([pts[0]]), epsilon);
  return half1.slice(0, -1).concat(half2.slice(0, -1));
}

function dpRecursive(pts: Point[], eps: number): Point[] {
  if (pts.length <= 2) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  let maxDist = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i], a, b);
    if (d > maxDist) { maxDist = d; idx = i; }
  }
  if (maxDist > eps) {
    const left = dpRecursive(pts.slice(0, idx + 1), eps);
    const right = dpRecursive(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hasReflexVertex(poly: Point[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    if (cross2D(prev, curr, next) < -1e-4) return true;
  }
  return false;
}

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > p.y) !== (yj > p.y)) &&
      (p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distancePointToPolygon(p: Point, poly: Point[]): number {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const d = pointToSegmentDist(p, poly[i], poly[(i + 1) % poly.length]);
    if (d < minD) minD = d;
  }
  return minD;
}

export function offsetPolygon(poly: Point[], distance: number): Point[] {
  const n = poly.length;
  const shiftedEdges: { p1: Point; p2: Point }[] = [];

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dy / len;
    const ny = -dx / len;
    shiftedEdges.push({
      p1: { x: a.x + nx * distance, y: a.y + ny * distance },
      p2: { x: b.x + nx * distance, y: b.y + ny * distance }
    });
  }

  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const ePrev = shiftedEdges[(i - 1 + n) % n];
    const eCurr = shiftedEdges[i];
    const hit = intersectLines(ePrev.p1, ePrev.p2, eCurr.p1, eCurr.p2);
    if (hit) {
      const orig = poly[i];
      const miterDist = Math.hypot(hit.x - orig.x, hit.y - orig.y);
      const maxMiter = Math.abs(distance) * 3.5;
      if (miterDist > maxMiter && miterDist > 1e-6) {
        const s = maxMiter / miterDist;
        out.push({
          x: orig.x + (hit.x - orig.x) * s,
          y: orig.y + (hit.y - orig.y) * s
        });
      } else {
        out.push({ x: hit.x, y: hit.y });
      }
    } else {
      out.push(eCurr.p1);
    }
  }
  return out;
}

// Goes around the walls at the given distance, and follows the curves of the scan where it can.
export function roundOutline(walls: Point[], scanOutline: Point[], tolerance: number, distance: number): Point[] {
  const signedDistance = (p: Point, poly: Point[]) => distancePointToPolygon(p, poly) * (pointInPolygon(p, poly) ? -1 : 1);
  const outside = (p: Point) => {
    const toWalls = signedDistance(p, walls);
    const toScan = signedDistance(p, scanOutline) - tolerance;
    const blend = Math.max(0, 1 - Math.abs(toWalls - toScan) / ROUND_EDGE_BLEND_MM);
    return Math.min(toWalls, toScan) - (blend * blend * ROUND_EDGE_BLEND_MM) / 4 - distance;
  };

  const all = [...walls, ...scanOutline];
  const pad = distance + tolerance + ROUND_EDGE_BLEND_MM;
  const minX = Math.min(...all.map((p) => p.x)) - pad;
  const minY = Math.min(...all.map((p) => p.y)) - pad;
  const width = Math.max(...all.map((p) => p.x)) + pad - minX;
  const height = Math.max(...all.map((p) => p.y)) + pad - minY;
  const scale = Math.min(1, 200 / Math.max(width, height));
  const gw = Math.ceil(width * scale);
  const gh = Math.ceil(height * scale);
  const mask = Uint8Array.from({ length: gw * gh }, (_, i) =>
    Number(outside({ x: minX + ((i % gw) + 0.5) / scale, y: minY + (Math.floor(i / gw) + 0.5) / scale }) <= 0),
  );

  // The grid is coarse, so move each point onto the exact line.
  const step = 0.01;
  const moveToLine = (p: Point): Point => {
    const value = outside(p);
    const dx = (outside({ x: p.x + step, y: p.y }) - value) / step;
    const dy = (outside({ x: p.x, y: p.y + step }) - value) / step;
    const slope = dx * dx + dy * dy || 1;
    return { x: p.x - (value * dx) / slope, y: p.y - (value * dy) / slope };
  };
  const contour = traceOuterContour(mask, gw, gh, minX, minY, scale)!;
  const exact = contour.map((p) => moveToLine(moveToLine(moveToLine(p))));
  return ensureCCW(douglasPeuckerClosed(exact, 0.03));
}

// The points of the flush outline at each corner. An outward corner is cut off, because the walls leave a gap there,
// unless finger joints fill it.
export function flushCorners(poly: Point[], distance: number, filled: boolean[]): Point[][] {
  const n = poly.length;
  return offsetPolygon(poly, distance).map((mitre, i) => {
    if (filled[i] || inwardTurn(poly, i) > 0) return [mitre];
    const p = poly[i];
    return [[poly[(i - 1 + n) % n], p], [p, poly[(i + 1) % n]]].map(([a, b]) => ({
      x: p.x + ((b.y - a.y) / dist(a, b)) * distance,
      y: p.y - ((b.x - a.x) / dist(a, b)) * distance,
    }));
  });
}
