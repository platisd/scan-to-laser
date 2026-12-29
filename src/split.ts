// Cuts parts that are larger than the laser bed into pieces with puzzle joints, to be glued back together.

import type { Circle, Label, Part } from "./boxParts";
import { type Point, pointInPolygon } from "./outline";

const KEY_WIDTH_MM = 12;
const KEY_DEPTH_MM = 6;
const MIN_KEY_WIDTH_MM = 5;
const SEAM_LENGTH_PER_KEY_MM = 60;
const CLEARANCE_MM = 2;
const MIN_PIECE_MM = 15;
const MIN_SEAM_MM = 8;
const HALF_WIDEST_TAB_MM = 7.1;
const LID_SEAM_STAGGER_MM = 10;
const LETTER_SIZE_MM = 3;
const LETTERS = "ABCDEFGH";
const SEARCH_STEP_MM = 0.5;
const LONGEST_LABEL_MOVE_MM = 15;
const SHARP_TURN_DEG = 30;
// Without a limit, a scan opened in the wrong unit would freeze the page with thousands of pieces.
const MAX_PIECES_PER_PART = 16;

export interface Bed {
  width: number;
  height: number;
}

interface Rect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface Seams {
  x: number[];
  y: number[];
}

interface Key {
  y: number;
  width: number;
  depth: number;
}

interface Piece extends Part {
  keys: Rect[];
}

export function fitsBed(part: Part, bed: Bed): boolean {
  return (
    (part.width <= bed.width && part.height <= bed.height) || (part.width <= bed.height && part.height <= bed.width)
  );
}

export function splitParts(parts: Part[], bed: Bed, kerf: number): Part[] {
  let jointCount = 0;
  let lidTop: { label: Label; seams: Seams } | undefined;

  return parts.flatMap((part) => {
    const avoid: Seams = { x: [], y: [] };
    if (part.name === "Lid bottom" && lidTop) {
      const { label, seams } = lidTop;
      avoid.x = seams.x.map((x) => x - label.x + part.labels[0].x);
      avoid.y = seams.y.map((y) => y - label.y + part.labels[0].y);
    }

    const turnedBed = { width: bed.height, height: bed.width };
    const [best] = [bed, turnedBed]
      .map((target) => splitPart(part, target, kerf, avoid, jointCount))
      .sort((a, b) => countOversized(a.pieces, bed) - countOversized(b.pieces, bed) || a.pieces.length - b.pieces.length);

    jointCount = best.jointCount;
    if (part.name === "Lid top") lidTop = { label: part.labels[0], seams: best.seams };
    return best.pieces;
  });
}

function countOversized(pieces: Part[], bed: Bed): number {
  return pieces.filter((piece) => !fitsBed(piece, bed)).length;
}

function splitPart(part: Part, bed: Bed, kerf: number, avoid: Seams, firstJoint: number) {
  const seams: Seams = { x: [], y: [] };
  let jointCount = firstJoint;
  const nextLetter = () => jointLetter(jointCount++);

  const split = (piece: Piece): Piece[] => {
    if (fitsBed(piece, bed)) return [piece];
    for (const axis of ["x", "y"] as const) {
      const isX = axis === "x";
      const bedLength = isX ? bed.width : bed.height;
      if ((isX ? piece.width : piece.height) <= bedLength) continue;
      const upright = isX ? piece : swapAxes(piece);
      const seam = findSeam(upright, bedLength, kerf, avoid[axis]);
      if (seam === undefined) continue;
      seams[axis].push(seam);
      const halves = cutAt(upright, seam, kerf, nextLetter);
      return (isX ? halves : halves.map(swapAxes)).flatMap(split);
    }
    return [piece];
  };

  const estimate = Math.ceil(part.width / bed.width) * Math.ceil(part.height / bed.height);
  const pieces = estimate > MAX_PIECES_PER_PART ? [part] : split({ ...part, keys: [] }).map(moveToOrigin);
  return { pieces, seams, jointCount };
}

function jointLetter(index: number): string {
  const rest = Math.floor(index / LETTERS.length);
  return (rest > 0 ? jointLetter(rest - 1) : "") + LETTERS[index % LETTERS.length];
}

function findSeam(piece: Piece, bedLength: number, kerf: number, avoid: number[]): number | undefined {
  const start = bounds(piece.outline).x0;
  const longestWithKey = bedLength - KEY_DEPTH_MM - kerf;
  const longestLast = bedLength - kerf;
  const blocked = [...piece.keys, ...piece.holes.map(holeArea), ...piece.slots.map(bounds), ...piece.cuts.map(bounds)];

  const corners = piece.outline.filter((_, i) => isCorner(piece.outline, i));

  const isPossible = (x: number) =>
    blocked.every((area) => !isNearSeam(area, x)) && corners.every((p) => Math.abs(p.x - x) > SEARCH_STEP_MM);
  const keepsLabels = (x: number) => piece.labels.every((label) => !isNearSeam(labelArea(label), x));
  const isWeak = (x: number) =>
    corners.some((p) => Math.abs(p.x - x) < HALF_WIDEST_TAB_MM) ||
    avoid.some((other) => Math.abs(other - x) < LID_SEAM_STAGGER_MM) ||
    seamSpans(piece.outline, x).some(([y0, y1]) => y1 - y0 < MIN_SEAM_MM);

  const seen = new Map<number, ReturnType<typeof markSeam>>();
  const marksAt = (x: number) => {
    if (!seen.has(x)) seen.set(x, markSeam(piece, x, () => LETTERS[0]));
    return seen.get(x)!;
  };
  const canBeLabelled = (x: number) => marksAt(x).hasAllLabels;
  const clicksTogether = (x: number) => canBeLabelled(x) && marksAt(x).keysPerSpan.every((keys) => keys.length > 0);

  let lastResort: number | undefined;
  const fewest = Math.max(2, Math.ceil((piece.width - longestLast) / longestWithKey) + 1);
  for (let count = fewest; count <= fewest + 2; count++) {
    const from = Math.max(MIN_PIECE_MM, piece.width - longestLast - (count - 2) * longestWithKey);
    const to = Math.min(longestWithKey, piece.width - MIN_PIECE_MM);
    const even = start + piece.width / count;
    const possible = steps(start + from, start + to)
      .filter(isPossible)
      .sort((a, b) => Math.abs(a - even) - Math.abs(b - even));
    const best =
      possible.find((x) => keepsLabels(x) && !isWeak(x) && clicksTogether(x)) ??
      possible.find((x) => keepsLabels(x) && clicksTogether(x)) ??
      possible.find((x) => !isWeak(x) && clicksTogether(x)) ??
      possible.find(clicksTogether) ??
      possible.find(canBeLabelled);
    if (best !== undefined) return best;
    lastResort ??= possible[0];
  }
  return lastResort;
}

// A round outline has many points. Only its sharp turns, and the points where it turns back, are a problem for a seam.
function isCorner(outline: Point[], i: number): boolean {
  const [prev, p, next] = [-1, 0, 1].map((k) => outline[(i + k + outline.length) % outline.length]);
  const [a, b] = [{ x: p.x - prev.x, y: p.y - prev.y }, { x: next.x - p.x, y: next.y - p.y }];
  const turn = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
  return a.x * b.x <= 0 || Math.abs(turn) > (SHARP_TURN_DEG * Math.PI) / 180;
}

function markSeam(piece: Piece, seam: number, nextLetter: () => string) {
  const marked = {
    ...piece,
    labels: piece.labels.filter((label) => !isNearSeam(labelArea(label), seam)),
    keys: [...piece.keys],
  };
  for (const label of piece.labels.filter((l) => !marked.labels.includes(l))) {
    const spot = findSpotNearby(marked, seam, label);
    if (spot) marked.labels.push({ ...label, ...spot });
  }
  const spans = seamSpans(piece.outline, seam);
  const keysPerSpan = spans.map((span) => {
    const keys = placeKeys(marked, seam, span);
    marked.keys.push(...keys.map((key) => keyArea(key, seam)));
    return keys;
  });
  for (const span of spans) {
    const text = nextLetter();
    for (const side of [-1, 1]) {
      const spot = findLetterSpot(marked, seam, span, side);
      if (spot) marked.labels.push({ ...spot, text, size: LETTER_SIZE_MM });
    }
  }
  const hasAllLabels = marked.labels.length === piece.labels.length + 2 * spans.length;
  return { marked, keysPerSpan, hasAllLabels };
}

function cutAt(piece: Piece, seam: number, kerf: number, nextLetter: () => string): Piece[] {
  const { marked, keysPerSpan } = markSeam(piece, seam, nextLetter);
  return [-1, 1].flatMap((side) => takeSide(marked, seam, side, kerf, keysPerSpan));
}

function placeKeys(piece: Piece, seam: number, [y0, y1]: number[]): Key[] {
  const length = y1 - y0;
  const widest = Math.min(KEY_WIDTH_MM, length * 0.4);
  const widths = [widest, widest * 0.75, widest * 0.5].filter((width) => width >= MIN_KEY_WIDTH_MM);
  const count = Math.max(1, Math.round(length / SEAM_LENGTH_PER_KEY_MM));
  const share = length / count;

  return Array.from({ length: count }, (_, i) => y0 + i * share).flatMap((from) => {
    for (const width of widths) {
      const depth = (width * KEY_DEPTH_MM) / KEY_WIDTH_MM;
      const y = nearestFirst(from + width / 2, from + share - width / 2).find((middle) =>
        isFree(piece, grow(keyArea({ y: middle, width, depth }, seam), CLEARANCE_MM)),
      );
      if (y !== undefined) return [{ y, width, depth }];
    }
    return [];
  });
}

function findSpotNearby(piece: Piece, seam: number, label: Label): Point | undefined {
  const moves = steps(-LONGEST_LABEL_MOVE_MM, LONGEST_LABEL_MOVE_MM);
  return moves
    .flatMap((dx) => moves.map((dy) => ({ dx, dy, distance: Math.hypot(dx, dy) })))
    .sort((a, b) => a.distance - b.distance)
    .map(({ dx, dy }) => ({ x: label.x + dx, y: label.y + dy }))
    .find((spot) => {
      const area = labelArea({ ...label, ...spot });
      return !isNearSeam(area, seam) && isFree(piece, area);
    });
}

function findLetterSpot(piece: Piece, seam: number, [y0, y1]: number[], side: number): Point | undefined {
  const half = LETTER_SIZE_MM;
  for (const distance of [4, 7, 10, 13]) {
    const x = seam + side * distance;
    const y = nearestFirst(y0 + half, y1 - half).find((middle) => {
      const area = { x0: x - half, x1: x + half, y0: middle - half, y1: middle + half };
      const reach = { ...area, x0: Math.min(area.x0, seam), x1: Math.max(area.x1, seam) };
      return isFree(piece, area) && !crosses(edgesOf(piece.outline), reach);
    });
    if (y !== undefined) return { x, y };
  }
  return undefined;
}

// Both sides grow by half a kerf, so the joint is still tight after the laser burns the edges away.
function takeSide(piece: Piece, seam: number, side: number, kerf: number, keysPerSpan: Key[][]): Piece[] {
  const grown = (-side * kerf) / 2;
  const line = seam + grown;
  const isKept = (p: Point) => (p.x - line) * side > 0;
  const guides = piece.guides.flatMap((guide) => keptChains(guide, line, isKept));

  return joinChains(piece.outline, line, isKept, keysPerSpan, grown).map((outline) => {
    const isHere = (p: Point) => pointInPolygon(p, outline);
    return {
      ...piece,
      ...sizeOf(outline),
      outline,
      slots: piece.slots.filter((slot) => isHere(middle(slot[0], slot[2]))),
      cuts: piece.cuts.filter((cut) => isHere(middle(cut[0], cut[1]))),
      holes: piece.holes.filter((c) => isHere({ x: c.cx, y: c.cy })),
      guides: guides.filter((guide) => isHere(middle(guide[0], guide[1]))),
      labels: piece.labels.filter(isHere),
    };
  });
}

function joinChains(
  outline: Point[],
  line: number,
  isKept: (p: Point) => boolean,
  keysPerSpan: Key[][],
  grown: number,
): Point[][] {
  const firstOutside = outline.findIndex((p) => !isKept(p));
  const turned = [...outline.slice(firstOutside), ...outline.slice(0, firstOutside + 1)];
  const chains = keptChains(turned, line, isKept);
  const spans = seamSpans(outline, line);
  const loops: Point[][] = [];

  while (chains.length > 0) {
    const loop: Point[] = [];
    let chain: Point[] | undefined = chains[0];
    while (chain) {
      chains.splice(chains.indexOf(chain), 1);
      loop.push(...chain);
      const end: number = chain[chain.length - 1].y;
      const spanIndex = spans.findIndex((span) => span.some((y) => Math.abs(y - end) < 1e-6));
      const [y0, y1] = spans[spanIndex];
      const goesUp: boolean = Math.abs(y0 - end) < 1e-6;
      const seamEdge = keysPerSpan[spanIndex].flatMap((key) => keyCorners(key, line, grown));
      loop.push(...(goesUp ? seamEdge : seamEdge.reverse()));
      const next: number = goesUp ? y1 : y0;
      chain = chains.find((c) => Math.abs(c[0].y - next) < 1e-6);
    }
    loops.push(loop);
  }
  return loops;
}

function keyCorners(key: Key, line: number, grown: number): Point[] {
  const head = key.width / 2 + grown;
  const neck = key.width / 3 + grown;
  const tip = line + key.depth;
  return [
    { x: line, y: key.y - neck },
    { x: tip, y: key.y - head },
    { x: tip, y: key.y + head },
    { x: line, y: key.y + neck },
  ];
}

function keyArea(key: Key, seam: number): Rect {
  return { x0: seam, x1: seam + key.depth, y0: key.y - key.width / 2, y1: key.y + key.width / 2 };
}

function keptChains(path: Point[], line: number, isKept: (p: Point) => boolean): Point[][] {
  const chains: Point[][] = [];
  let chain: Point[] = isKept(path[0]) ? [path[0]] : [];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    if (isKept(a) !== isKept(b)) chain.push({ x: line, y: yAt(a, b, line) });
    if (isKept(b)) chain.push(b);
    else if (isKept(a)) {
      chains.push(chain);
      chain = [];
    }
  }
  if (chain.length > 1) chains.push(chain);
  return chains;
}

function seamSpans(outline: Point[], x: number): number[][] {
  const ys = edgesOf(outline)
    .filter(([a, b]) => a.x > x !== b.x > x)
    .map(([a, b]) => yAt(a, b, x))
    .sort((a, b) => a - b);
  return ys.flatMap((y, i) => (i % 2 ? [[ys[i - 1], y]] : []));
}

function yAt(a: Point, b: Point, x: number): number {
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}

function edgesOf(polygon: Point[]): Point[][] {
  return polygon.map((a, i) => [a, polygon[(i + 1) % polygon.length]]);
}

function isFree(piece: Piece, area: Rect): boolean {
  const center = { x: (area.x0 + area.x1) / 2, y: (area.y0 + area.y1) / 2 };
  return (
    pointInPolygon(center, piece.outline) &&
    [piece.outline, ...piece.slots].every((polygon) => !crosses(edgesOf(polygon), area)) &&
    [...piece.guides, ...piece.cuts].every((line) => !crosses(edgesOf(line).slice(0, -1), area)) &&
    solidAreas(piece).every((r) => r.x1 < area.x0 || r.x0 > area.x1 || r.y1 < area.y0 || r.y0 > area.y1)
  );
}

function solidAreas(piece: Piece): Rect[] {
  return [...piece.keys, ...piece.holes.map(holeArea), ...piece.labels.map(labelArea)];
}

function holeArea({ cx, cy, r }: Circle): Rect {
  return { x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r };
}

function labelArea({ x, y, size, text }: Label): Rect {
  const half = (size * Math.max(1, text.length * 0.82)) / 2;
  return { x0: x - half, x1: x + half, y0: y - half, y1: y + half };
}

function isNearSeam(area: Rect, seam: number): boolean {
  return seam >= area.x0 - CLEARANCE_MM && seam <= area.x1 + CLEARANCE_MM;
}

function crosses(edges: Point[][], r: Rect): boolean {
  return edges.some(([a, b]) => {
    let from = 0;
    let to = 1;
    for (const [start, delta, low, high] of [
      [a.x, b.x - a.x, r.x0, r.x1],
      [a.y, b.y - a.y, r.y0, r.y1],
    ]) {
      if (Math.abs(delta) < 1e-9) {
        if (start < low || start > high) return false;
        continue;
      }
      const [t0, t1] = [(low - start) / delta, (high - start) / delta];
      from = Math.max(from, Math.min(t0, t1));
      to = Math.min(to, Math.max(t0, t1));
    }
    return from <= to;
  });
}

function steps(from: number, to: number): number[] {
  if (to < from) return [];
  return Array.from({ length: Math.floor((to - from) / SEARCH_STEP_MM) + 1 }, (_, i) => from + i * SEARCH_STEP_MM);
}

function nearestFirst(from: number, to: number): number[] {
  const center = (from + to) / 2;
  return steps(from, to).sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
}

function middle(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function grow(r: Rect, by: number): Rect {
  return { x0: r.x0 - by, x1: r.x1 + by, y0: r.y0 - by, y1: r.y1 + by };
}

function bounds(points: Point[]): Rect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function sizeOf(outline: Point[]): { width: number; height: number } {
  const { x0, x1, y0, y1 } = bounds(outline);
  return { width: x1 - x0, height: y1 - y0 };
}

function swapAxes(piece: Piece): Piece {
  return {
    ...movePoints(piece, (p) => ({ x: p.y, y: p.x })),
    keys: piece.keys.map((r) => ({ x0: r.y0, x1: r.y1, y0: r.x0, y1: r.x1 })),
  };
}

function moveToOrigin({ keys, ...part }: Piece): Part {
  const { x0, y0 } = bounds(part.outline);
  return movePoints(part, (p) => ({ x: p.x - x0, y: p.y - y0 }));
}

function movePoints(part: Part, move: (p: Point) => Point): Part {
  const outline = part.outline.map(move);
  return {
    name: part.name,
    ...sizeOf(outline),
    outline,
    slots: part.slots.map((slot) => slot.map(move)),
    cuts: part.cuts.map((cut) => cut.map(move)),
    holes: part.holes.map((c) => {
      const center = move({ x: c.cx, y: c.cy });
      return { cx: center.x, cy: center.y, r: c.r };
    }),
    guides: part.guides.map((guide) => guide.map(move)),
    labels: part.labels.map((l) => ({ ...l, ...move(l) })),
  };
}
