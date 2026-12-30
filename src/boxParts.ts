// Builds the flat parts of the box: base, two-layer lid, and walls.
// Every part is drawn as you see it when its engraved side faces you.

import {
  fingerCorners,
  flushCorners,
  hingeCorners,
  MIN_WALL_MM,
  offsetPolygon,
  outwardTurn,
  type Point,
  polygonCentroid,
  roundCorners,
  wallTrims,
} from "./outline";

const LID_PLUG_CLEARANCE_MM = 0.35;
const LID_LABEL_ROOM_MM = 7;
const FINGER_HEIGHT_MM = 8;
const MIN_ARROW_WALL_MM = 10.5;
const HINGE_CUT_SPACING_MM = 1.5;
const HINGE_BRIDGE_MM = 3;
const HINGE_CELL_MM = 22;
const RIM_WIDTH_MM = 4;

export interface BoxOptions {
  materialThickness: number;
  kerf: number;
  lidFingerHole: boolean;
  fingerJoints: boolean;
  livingHinge: boolean;
  gluingRim: boolean;
}

export interface Circle {
  cx: number;
  cy: number;
  r: number;
}

export interface Label extends Point {
  text: string;
  size: number;
}

interface Shapes {
  outline: Point[];
  cuts?: Point[][];
  holes?: Circle[];
  guides?: Point[][];
  labels: Label[];
}

export interface Part extends Required<Shapes> {
  name: string;
  width: number;
  height: number;
}

// The outline has Y up and SVG has Y down, so without this the box comes out mirrored.
const seenFromAbove = (p: Point): Point => ({ x: p.x, y: -p.y });
const seenFromBelow = (p: Point): Point => p;
const seenFromInside = (p: Point): Point => ({ x: -p.x, y: p.y });

export function generateBoxParts(
  innerPoly: Point[],
  spaceInside: number,
  params: BoxOptions,
): Part[] {
  const { materialThickness, kerf, lidFingerHole, fingerJoints, livingHinge, gluingRim } = params;
  const n = innerPoly.length;
  const parts: Part[] = [];
  // The lower lid part sits inside the walls, so it needs its own room above the object.
  const wallHeight = spaceInside + materialThickness;

  const edges = innerPoly.map((a, i) => {
    const b = innerPoly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const tx = dx / (len || 1);
    const ty = dy / (len || 1);
    const nx = ty;
    const ny = -tx;
    return { a, b, len, tx, ty, nx, ny };
  });

  const hinges = livingHinge ? hingeCorners(innerPoly, materialThickness) : innerPoly.map(() => null);
  const trims = wallTrims(innerPoly, materialThickness).map((trim, i) => hinges[i]?.setBack ?? trim);

  const fingers = fingerJoints ? fingerCorners(innerPoly) : innerPoly.map(() => false);

  const edgeTabs = edges.map((e, i) => {
    const trimStart = trims[i];
    const trimEnd = trims[(i + 1) % n];
    // A tab cannot go on a wall that is almost all curve.
    if (hinges[i] && hinges[(i + 1) % n] && e.len - trimStart - trimEnd < MIN_WALL_MM) return [];

    const usableStart = Math.max(trimStart, materialThickness + 1.5);
    const usableEnd = Math.min(e.len - trimEnd, e.len - (materialThickness + 1.5));
    const usableLen = usableEnd - usableStart;

    let count = 1;
    if (e.len >= 90) count = 3;
    else if (e.len >= 40) count = 2;

    if (usableLen < 6) {
      const w = Math.max(3, Math.min(6, e.len * 0.45));
      return [{ center: (trimStart + e.len - trimEnd) / 2, width: w }];
    }

    const tabW = Math.min(14, Math.max(5, usableLen / (count * 2 + 0.5)));
    const tabs = [];
    for (let k = 0; k < count; k++) {
      const frac = (k + 1) / (count + 1);
      tabs.push({
        center: usableStart + usableLen * frac,
        width: tabW
      });
    }
    return tabs;
  });

  // A side that is almost all curve is not a wall to glue, so it gets no number.
  const numbered = edges.map((_, i) => i).filter((i) => edgeTabs[i].length > 0);
  const wallNumber = (i: number) => String(numbered.indexOf(i) + 1);

  const outerCorners = (distance = materialThickness): Point[][] =>
    roundCorners(flushCorners(innerPoly, distance, fingers), innerPoly, hinges, distance);
  const baseCorners = outerCorners();
  const baseLabels: Label[] = [];

  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const tabs = edgeTabs[i];

    for (const tab of tabs) {
      const slotW = Math.max(1, tab.width - kerf);
      const s0 = tab.center - slotW / 2;
      const s1 = tab.center + slotW / 2;
      const d0 = kerf / 2;
      const d1 = materialThickness;

      const p1 = { x: e.a.x + e.tx * s0 + e.nx * d0, y: e.a.y + e.ty * s0 + e.ny * d0 };
      const p2 = { x: e.a.x + e.tx * s1 + e.nx * d0, y: e.a.y + e.ty * s1 + e.ny * d0 };
      const p3 = { x: e.a.x + e.tx * s1 + e.nx * d1, y: e.a.y + e.ty * s1 + e.ny * d1 };
      const p4 = { x: e.a.x + e.tx * s0 + e.nx * d1, y: e.a.y + e.ty * s0 + e.ny * d1 };
      baseCorners[i].push(p4, p1, p2, p3);
    }

    if (tabs.length === 0) continue;

    const midX = (e.a.x + e.b.x) / 2;
    const midY = (e.a.y + e.b.y) / 2;
    const inset = 4.2;
    baseLabels.push({
      text: wallNumber(i),
      x: midX - e.nx * inset,
      y: midY - e.ny * inset,
      size: 3.6
    });
  }

  parts.push(buildPart("Base", { outline: baseCorners.flat(), labels: baseLabels }, seenFromAbove));

  const firstEdge = edges[numbered[0]];
  const lidLabel: Label = {
    text: "L",
    x: (firstEdge.a.x + firstEdge.b.x) / 2 - firstEdge.nx * 4.5,
    y: (firstEdge.a.y + firstEdge.b.y) / 2 - firstEdge.ny * 4.5,
    size: 3.6,
  };

  const lidTopOuter = outerCorners().flat();
  const holes: Circle[] = [];

  if (lidFingerHole) {
    const c = polygonCentroid(innerPoly);
    let minEdgeDist = Infinity;
    for (const e of edges) {
      const d = Math.abs((c.x - e.a.x) * e.nx + (c.y - e.a.y) * e.ny);
      if (d < minEdgeDist) minEdgeDist = d;
    }
    const radius = Math.max(4, Math.min(9.5, minEdgeDist - LID_LABEL_ROOM_MM));
    holes.push({ cx: c.x, cy: c.y, r: radius });
  }

  const plugCorners = offsetPolygon(innerPoly, -LID_PLUG_CLEARANCE_MM).map((p) => [p]);
  const lidPlugOuter = roundCorners(plugCorners, innerPoly, hinges, -LID_PLUG_CLEARANCE_MM).flat();
  // The rim is what is left around the lid, so both share one cut.
  const rim = gluingRim
    ? { outline: outerCorners(materialThickness + RIM_WIDTH_MM).flat(), cuts: [[...lidTopOuter, lidTopOuter[0]]] }
    : { outline: lidTopOuter };
  parts.push(
    buildPart("Lid top", { ...rim, holes, guides: [[...lidPlugOuter, lidPlugOuter[0]]], labels: [lidLabel] }, seenFromBelow),
    buildPart("Lid bottom", { outline: lidPlugOuter, labels: [lidLabel] }, seenFromBelow),
  );

  // The two walls of a corner take turns reaching past it, up to where their outer faces meet.
  const end = (corner: number, at: number, outward: number, firstFinger: number): Point[] => {
    if (!fingers[corner]) return [{ x: at, y: 0 }, { x: at, y: wallHeight }];
    const turn = outwardTurn(innerPoly, corner);
    const reach = materialThickness * Math.tan(turn / 2);
    const setBack = Math.max(0, reach * Math.cos(turn));
    const count = Math.max(2, Math.round(wallHeight / FINGER_HEIGHT_MM));
    const isFinger = (k: number) => k % 2 === firstFinger;
    return Array.from({ length: count }, (_, k) => {
      const x = at + outward * (isFinger(k) ? reach : -setBack);
      const edgeY = (j: number) => (j * wallHeight) / count + (isFinger(j - 1) ? kerf / 2 : -kerf / 2);
      return [
        { x, y: k === 0 ? 0 : edgeY(k) },
        { x, y: k === count - 1 ? wallHeight : edgeY(k + 1) },
      ];
    }).flat();
  };

  // Walls that meet in a hinge are cut as one long part.
  for (let first = 0; first < n; first++) {
    if (hinges[first]) continue;
    const walls = [first];
    while (hinges[(walls[walls.length - 1] + 1) % n]) walls.push((walls[walls.length - 1] + 1) % n);

    let shift = 0;
    const flats = walls.map((i, k) => {
      if (k > 0) shift += edges[walls[k - 1]].len - trims[i] + hinges[i]!.length - trims[i];
      return { i, shift, from: shift + trims[i], to: shift + edges[i].len - trims[(i + 1) % n] };
    });
    const xStart = flats[0].from;
    const xEnd = flats[flats.length - 1].to;

    const pts: Point[] = end((walls[walls.length - 1] + 1) % n, xEnd, 1, 0);
    for (const flat of [...flats].reverse()) {
      for (const tab of [...edgeTabs[flat.i]].sort((a, b) => b.center - a.center)) {
        const tRight = Math.min(flat.to - 0.3, flat.shift + tab.center + tab.width / 2 + kerf / 2);
        const tLeft = Math.max(flat.from + 0.3, flat.shift + tab.center - tab.width / 2 - kerf / 2);
        if (tRight <= tLeft) continue;
        pts.push({ x: tRight, y: wallHeight });
        pts.push({ x: tRight, y: wallHeight + materialThickness });
        pts.push({ x: tLeft, y: wallHeight + materialThickness });
        pts.push({ x: tLeft, y: wallHeight });
      }
    }
    pts.push(...end(first, xStart, -1, 1).reverse());

    const straight = flats.filter(({ i }) => edgeTabs[i].length > 0);
    const cuts = straight.slice(1).flatMap((flat, k) => hingeCuts(straight[k].to, flat.from, wallHeight));
    const labelY = Math.max(4.5, wallHeight - 6.5);
    const labels: Label[] = straight.flatMap(({ i, from, to }) => [
      { text: wallNumber(i), x: (from + to) / 2, y: labelY, size: 3.8 },
      ...(wallHeight < MIN_ARROW_WALL_MM
        ? []
        : [{ text: "↓", x: (from + to) / 2, y: Math.min(wallHeight - 1.8, labelY + 4.4), size: 3.0 }]),
    ]);

    const name = walls.length > 1 ? "Walls" : "Wall";
    parts.push(buildPart(`${name} ${straight.map(({ i }) => wallNumber(i)).join("+")}`, { outline: pts, cuts, labels }, seenFromInside));
  }

  return parts;
}

// Rows of short cuts, shifted in every other column, so the wood between them can twist.
function hingeCuts(from: number, to: number, height: number): Point[][] {
  const columns = Math.round((to - from) / HINGE_CUT_SPACING_MM) + 1;
  const cells = Math.max(1, Math.round(height / HINGE_CELL_MM));
  const cell = height / cells;
  const half = HINGE_BRIDGE_MM / 2;
  return Array.from({ length: columns }, (_, column) => {
    const x = from + ((to - from) * column) / (columns - 1);
    const shifted = column % 2 === 0;
    return Array.from({ length: cells + (shifted ? 1 : 0) }, (_, k) => {
      const top = shifted ? (k - 0.5) * cell : k * cell;
      const y0 = top <= 0 ? (shifted ? 0 : HINGE_BRIDGE_MM) : top + half;
      const y1 = top + cell >= height ? (shifted ? height : height - HINGE_BRIDGE_MM) : top + cell - half;
      return [{ x, y: y0 }, { x, y: y1 }];
    });
  }).flat();
}

function buildPart(name: string, shapes: Shapes, view: (p: Point) => Point): Part {
  const seen = shapes.outline.map(view);
  const minX = Math.min(...seen.map((p) => p.x));
  const minY = Math.min(...seen.map((p) => p.y));
  const place = (p: Point): Point => {
    const v = view(p);
    return { x: v.x - minX, y: v.y - minY };
  };

  return {
    name,
    width: Math.max(...seen.map((p) => p.x)) - minX,
    height: Math.max(...seen.map((p) => p.y)) - minY,
    outline: shapes.outline.map(place),
    cuts: (shapes.cuts ?? []).map((cut) => cut.map(place)),
    holes: (shapes.holes ?? []).map((c) => {
      const center = place({ x: c.cx, y: c.cy });
      return { cx: center.x, cy: center.y, r: c.r };
    }),
    guides: (shapes.guides ?? []).map((guide) => guide.map(place)),
    labels: shapes.labels.map((l) => ({ ...l, ...place(l) })),
  };
}
