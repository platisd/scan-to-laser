// Places the parts on one sheet and writes them as a laser-ready SVG in millimetres,
// with layers in the order to run them: engrave (black), inner cuts (blue), outer cuts (red), gluing rim (green).

import type { Label, Part } from "./boxParts";
import type { Point } from "./outline";

const PART_GAP_MM = 3.0;
const SHEET_MARGIN_MM = 3.0;

const STROKE_GLYPHS: Record<string, number[][][]> = {
  '0': [[[0.15,0],[0.85,0],[0.85,1],[0.15,1],[0.15,0]]],
  '1': [[[0.25,0.2],[0.55,0],[0.55,1]], [[0.2,1],[0.85,1]]],
  '2': [[[0.15,0.2],[0.3,0],[0.75,0],[0.85,0.2],[0.85,0.4],[0.15,1],[0.85,1]]],
  '3': [[[0.15,0],[0.85,0],[0.85,0.48],[0.35,0.48]], [[0.85,0.48],[0.85,1],[0.15,1]]],
  '4': [[[0.75,1],[0.75,0],[0.15,0.65],[0.9,0.65]]],
  '5': [[[0.85,0],[0.15,0],[0.15,0.45],[0.75,0.45],[0.85,0.6],[0.85,0.85],[0.7,1],[0.15,1]]],
  '6': [[[0.8,0],[0.2,0],[0.15,0.3],[0.15,1],[0.85,1],[0.85,0.5],[0.15,0.5]]],
  '7': [[[0.15,0],[0.85,0],[0.35,1]]],
  '8': [[[0.15,0],[0.85,0],[0.85,1],[0.15,1],[0.15,0]], [[0.15,0.5],[0.85,0.5]]],
  '9': [[[0.85,0.5],[0.15,0.5],[0.15,0],[0.85,0],[0.85,1],[0.2,1]]],
  'A': [[[0.1,1],[0.5,0],[0.9,1]], [[0.26,0.6],[0.74,0.6]]],
  'B': [[[0.15,0],[0.6,0],[0.8,0.25],[0.6,0.48],[0.85,0.74],[0.6,1],[0.15,1],[0.15,0]], [[0.15,0.48],[0.6,0.48]]],
  'C': [[[0.85,0.2],[0.6,0],[0.35,0],[0.15,0.25],[0.15,0.75],[0.35,1],[0.6,1],[0.85,0.8]]],
  'D': [[[0.15,0],[0.5,0],[0.85,0.35],[0.85,0.65],[0.5,1],[0.15,1],[0.15,0]]],
  'E': [[[0.85,0],[0.15,0],[0.15,1],[0.85,1]], [[0.15,0.5],[0.7,0.5]]],
  'F': [[[0.85,0],[0.15,0],[0.15,1]], [[0.15,0.5],[0.7,0.5]]],
  'G': [[[0.85,0.2],[0.6,0],[0.35,0],[0.15,0.25],[0.15,0.75],[0.35,1],[0.85,1],[0.85,0.55],[0.5,0.55]]],
  'H': [[[0.15,0],[0.15,1]], [[0.85,0],[0.85,1]], [[0.15,0.5],[0.85,0.5]]],
  'L': [[[0.2,0],[0.2,1],[0.85,1]]],
  '↓': [[[0.5,0],[0.5,1]], [[0.15,0.62],[0.5,1],[0.85,0.62]]]
};

export interface Sheet {
  svg: string;
  layers: string;
  width: number;
  height: number;
}

interface PlacedPart {
  part: Part;
  ox: number;
  oy: number;
}

interface Layout {
  placed: PlacedPart[];
  width: number;
  height: number;
}

export function squarestLayout(parts: Part[]): Layout {
  const tallestFirst = [...parts].sort((a, b) => b.height - a.height);
  const widest = Math.max(...parts.map((p) => p.width));
  const allInOneRow = parts.reduce((sum, p) => sum + p.width + PART_GAP_MM, 0);
  const longestSide = (layout: Layout) => Math.max(layout.width, layout.height);

  let best = placeParts(tallestFirst, widest);
  for (let maxWidth = widest + 2; maxWidth <= Math.min(allInOneRow, longestSide(best)); maxWidth += 2) {
    const layout = placeParts(tallestFirst, maxWidth);
    if (longestSide(layout) < longestSide(best)) best = layout;
  }
  return best;
}

// Puts each part as high up as it can go, next to the parts that are already there.
function placeParts(parts: Part[], maxWidth: number): Layout {
  const placed: PlacedPart[] = [];
  for (const part of parts) {
    const spots = [0, ...placed.map((p) => p.ox + p.part.width + PART_GAP_MM)]
      .filter((ox) => ox === 0 || ox + part.width <= maxWidth)
      .map((ox) => {
        const above = placed.filter(
          (p) => p.ox < ox + part.width + PART_GAP_MM && ox < p.ox + p.part.width + PART_GAP_MM,
        );
        return { ox, oy: Math.max(0, ...above.map((p) => p.oy + p.part.height + PART_GAP_MM)) };
      });
    spots.sort((a, b) => a.oy - b.oy || a.ox - b.ox);
    placed.push({ part, ...spots[0] });
  }
  return {
    placed: placed.map((p) => ({ ...p, ox: p.ox + SHEET_MARGIN_MM, oy: p.oy + SHEET_MARGIN_MM })),
    width: Math.max(...placed.map((p) => p.ox + p.part.width)) + 2 * SHEET_MARGIN_MM,
    height: Math.max(...placed.map((p) => p.oy + p.part.height)) + 2 * SHEET_MARGIN_MM,
  };
}

export function buildSheet(parts: Part[]): Sheet {
  const layout = squarestLayout(parts);
  const placed = layout.placed;
  const sheetWidth = +layout.width.toFixed(2);
  const sheetHeight = +layout.height.toFixed(2);

  const engravePaths: string[] = [];
  const innerCutPaths: string[] = [];
  const outerCutPaths: string[] = [];
  const rimPaths: string[] = [];

  for (const { part, ox, oy } of placed) {
    const line = (points: Point[]) =>
      `M${points.map((p) => `${(ox + p.x).toFixed(3)},${(oy + p.y).toFixed(3)}`).join(" L")}`;
    const polygonPath = (poly: Point[]) => `    <path d="${line(poly)} Z" />`;

    for (const label of part.labels) {
      engravePaths.push(...labelPaths(label, ox + label.x, oy + label.y).map((d) => `    <path d="${d}" />`));
    }
    engravePaths.push(...part.guides.map((guide) => `    <path d="${line(guide)}" />`));
    // With a gluing rim, the lid top's cut is the real edge of the lid, and its outline is only the helper.
    const hasRim = part.name === "Lid top" && part.cuts.length > 0;
    const cutPaths = hasRim ? outerCutPaths : innerCutPaths;
    cutPaths.push(...part.cuts.map((cut) => `    <path d="${line(cut)}" />`));
    for (const c of part.holes) {
      innerCutPaths.push(
        `    <circle cx="${(ox + c.cx).toFixed(3)}" cy="${(oy + c.cy).toFixed(3)}" r="${c.r.toFixed(3)}" />`
      );
    }
    (hasRim ? rimPaths : outerCutPaths).push(polygonPath(part.outline));
  }

  const layers = [
    `  <g id="engrave-labels" fill="none" stroke="#000000" stroke-width="0.2" stroke-linecap="round" stroke-linejoin="round">`,
    ...engravePaths,
    `  </g>`,
    `  <g id="inner-cuts" fill="none" stroke="#0000FF" stroke-width="0.15" stroke-linejoin="round">`,
    ...innerCutPaths,
    `  </g>`,
    `  <g id="outer-cuts" fill="none" stroke="#FF0000" stroke-width="0.15" stroke-linejoin="round">`,
    ...outerCutPaths,
    `  </g>`,
    `  <g id="gluing-rim" fill="none" stroke="#00FF00" stroke-width="0.15" stroke-linejoin="round">`,
    ...rimPaths,
    `  </g>`,
  ].join('\n');
  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth}mm" height="${sheetHeight}mm" viewBox="0 0 ${sheetWidth} ${sheetHeight}">`,
    `  <!-- Generated by scan-to-laser | Order: 1. Engrave (#000000) -> 2. Inner Cuts (#0000FF) -> 3. Outer Outlines (#FF0000) -> 4. Gluing Rim (#00FF00) -->`,
    layers,
    `</svg>`
  ].join('\n');

  return {
    svg,
    layers,
    width: sheetWidth,
    height: sheetHeight,
  };
}

function labelPaths(label: Label, cx: number, cy: number): string[] {
  const h = label.size;
  const charW = h * 0.62;
  const spacing = h * 0.2;
  const chars = [...label.text];
  const startX = cx - (chars.length * (charW + spacing) - spacing) / 2;
  const startY = cy - h / 2;

  return chars.flatMap((ch, i) => {
    const x0 = startX + i * (charW + spacing);
    return STROKE_GLYPHS[ch].map(
      (stroke) =>
        `M${stroke.map(([x, y]) => `${(x0 + x * charW).toFixed(3)},${(startY + y * h).toFixed(3)}`).join(" L")}`,
    );
  });
}
