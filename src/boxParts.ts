// Builds the flat parts of the box: base, two-layer lid, and walls.
// Every part is drawn as you see it when its engraved side faces you.

import {
  BASE_LIP_MM,
  fingerCorners,
  flushCorners,
  LID_RIM_EXTRA_MM,
  offsetPolygon,
  outwardTurn,
  type Point,
  polygonCentroid,
  roundOutline,
  wallTrims,
} from "./outline";

const LID_PLUG_CLEARANCE_MM = 0.35;
const LID_LABEL_ROOM_MM = 7;
const FINGER_HEIGHT_MM = 8;

export type Edge = "round" | "flush";

export interface BoxOptions {
  edge: Edge;
  xyTolerance: number;
  materialThickness: number;
  kerf: number;
  lidRim: boolean;
  lidFingerHole: boolean;
  fingerJoints: boolean;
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
  slots?: Point[][];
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
  scanOutline: Point[] = innerPoly,
): Part[] {
  const { edge, xyTolerance, materialThickness, kerf, lidRim, lidFingerHole, fingerJoints } = params;
  const isFlush = edge === "flush";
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

  const trims = wallTrims(innerPoly, materialThickness);

  const fingers = fingerJoints ? fingerCorners(innerPoly) : innerPoly.map(() => false);

  const edgeTabs = edges.map((e, i) => {
    const trimStart = trims[i];
    const trimEnd = trims[(i + 1) % n];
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

  const outerCorners = (extra: number): Point[][] =>
    isFlush
      ? flushCorners(innerPoly, materialThickness + extra, fingers)
      : [roundOutline(innerPoly, scanOutline, xyTolerance, materialThickness + BASE_LIP_MM + extra)];
  const baseCorners = outerCorners(0);
  const slots: Point[][] = [];
  const baseLabels: Label[] = [];

  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const tabs = edgeTabs[i];
    const slotDepth = Math.max(0.5, materialThickness - kerf);

    for (const tab of tabs) {
      const slotW = Math.max(1, tab.width - kerf);
      const s0 = tab.center - slotW / 2;
      const s1 = tab.center + slotW / 2;
      const d0 = kerf / 2;
      const d1 = isFlush ? materialThickness : d0 + slotDepth;

      const p1 = { x: e.a.x + e.tx * s0 + e.nx * d0, y: e.a.y + e.ty * s0 + e.ny * d0 };
      const p2 = { x: e.a.x + e.tx * s1 + e.nx * d0, y: e.a.y + e.ty * s1 + e.ny * d0 };
      const p3 = { x: e.a.x + e.tx * s1 + e.nx * d1, y: e.a.y + e.ty * s1 + e.ny * d1 };
      const p4 = { x: e.a.x + e.tx * s0 + e.nx * d1, y: e.a.y + e.ty * s0 + e.ny * d1 };
      if (isFlush) baseCorners[i].push(p4, p1, p2, p3);
      else slots.push([p1, p2, p3, p4]);
    }

    const midX = (e.a.x + e.b.x) / 2;
    const midY = (e.a.y + e.b.y) / 2;
    const inset = 4.2;
    baseLabels.push({
      text: String(i + 1),
      x: midX - e.nx * inset,
      y: midY - e.ny * inset,
      size: 3.6
    });
  }

  parts.push(buildPart("Base", { outline: baseCorners.flat(), slots, labels: baseLabels }, seenFromAbove));

  const firstEdge = edges[0];
  const lidLabel: Label = {
    text: "L",
    x: (firstEdge.a.x + firstEdge.b.x) / 2 - firstEdge.nx * 4.5,
    y: (firstEdge.a.y + firstEdge.b.y) / 2 - firstEdge.ny * 4.5,
    size: 3.6,
  };

  const lidTopOuter = outerCorners(lidRim ? LID_RIM_EXTRA_MM : 0).flat();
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

  const lidPlugOuter = offsetPolygon(innerPoly, -LID_PLUG_CLEARANCE_MM);
  parts.push(
    buildPart("Lid top", { outline: lidTopOuter, holes, guides: [[...lidPlugOuter, lidPlugOuter[0]]], labels: [lidLabel] }, seenFromBelow),
    buildPart("Lid bottom", { outline: lidPlugOuter, labels: [lidLabel] }, seenFromBelow),
  );

  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const trimStart = trims[i];
    const trimEnd = trims[(i + 1) % n];
    const xStart = trimStart;
    const xEnd = e.len - trimEnd;
    const tabs = edgeTabs[i];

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

    const pts: Point[] = end((i + 1) % n, xEnd, 1, 0);

    const sortedTabs = [...tabs].sort((a, b) => b.center - a.center);
    for (const tab of sortedTabs) {
      const tRight = Math.min(xEnd - 0.3, tab.center + tab.width / 2 + kerf / 2);
      const tLeft = Math.max(xStart + 0.3, tab.center - tab.width / 2 - kerf / 2);
      if (tRight <= tLeft) continue;
      pts.push({ x: tRight, y: wallHeight });
      pts.push({ x: tRight, y: wallHeight + materialThickness });
      pts.push({ x: tLeft, y: wallHeight + materialThickness });
      pts.push({ x: tLeft, y: wallHeight });
    }

    pts.push(...end(i, xStart, -1, 1).reverse());

    const wallCenter = (xStart + xEnd) / 2;
    const labelY = Math.max(4.5, wallHeight - 6.5);
    const labels: Label[] = [
      { text: String(i + 1), x: wallCenter, y: labelY, size: 3.8 },
      { text: "↓", x: wallCenter, y: Math.min(wallHeight - 1.8, labelY + 4.4), size: 3.0 }
    ];

    parts.push(buildPart(`Wall ${i + 1}`, { outline: pts, labels }, seenFromInside));
  }

  return parts;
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
    slots: (shapes.slots ?? []).map((slot) => slot.map(place)),
    holes: (shapes.holes ?? []).map((c) => {
      const center = place({ x: c.cx, y: c.cy });
      return { cx: center.x, cy: center.y, r: c.r };
    }),
    guides: (shapes.guides ?? []).map((guide) => guide.map(place)),
    labels: shapes.labels.map((l) => ({ ...l, ...place(l) })),
  };
}
