// Draws the sheet for the page with a ruler on the top and left. The downloaded SVG has no rulers.

import type { Unit } from "./project";
import type { Sheet } from "./svg";

export function rulerSteps(longestSideMm: number, unit: Unit): { unitMm: number; tickStep: number; ticksPerLabel: number } {
  if (unit === "in") return { unitMm: 25.4, tickStep: longestSideMm <= 400 ? 0.5 : 1, ticksPerLabel: 2 };
  if (longestSideMm <= 200) return { unitMm: 1, tickStep: 5, ticksPerLabel: 2 };
  if (longestSideMm <= 400) return { unitMm: 1, tickStep: 10, ticksPerLabel: 2 };
  return { unitMm: 1, tickStep: 10, ticksPerLabel: 5 };
}

export function sheetWithRulers(sheet: Sheet, unit: Unit): string {
  const longestSide = Math.max(sheet.width, sheet.height);
  const size = longestSide / 20;
  const { unitMm, tickStep, ticksPerLabel } = rulerSteps(longestSide, unit);
  const textGap = size * 0.5;

  const ruler = (length: number, line: (at: number, tick: number) => string, label: (at: number, text: string) => string) => {
    const count = Math.floor(length / (tickStep * unitMm) + 1e-9);
    return Array.from({ length: count + 1 }, (_, i) => {
      const at = i * tickStep * unitMm;
      const hasLabel = i % ticksPerLabel === 0;
      return line(at, size * (hasLabel ? 0.4 : 0.2)) + (hasLabel && i > 0 ? label(at, String(i * tickStep)) : "");
    }).join("");
  };

  const top = ruler(
    sheet.width,
    (x, tick) => `<path d="M${x} 0V${-tick}"/>`,
    (x, text) => `<text x="${x}" y="${-textGap}">${text}</text>`,
  );
  const left = ruler(
    sheet.height,
    (y, tick) => `<path d="M0 ${y}H${-tick}"/>`,
    (y, text) => `<text transform="translate(${-textGap} ${y}) rotate(-90)">${text}</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-size} ${-size} ${sheet.width + size * 1.5} ${sheet.height + size * 1.5}">
  <g class="rulers" stroke-width="${size / 24}" font-size="${size * 0.42}">
    <path d="M0 ${sheet.height}V0H${sheet.width}"/>${top}${left}
    <text x="${-size * 0.55}" y="${-textGap}">${unit}</text>
  </g>
  ${sheet.layers}
</svg>`;
}
