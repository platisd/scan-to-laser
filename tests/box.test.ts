import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { describe, expect, it } from "vitest";
import { generateBoxParts, type Part } from "../src/boxParts";
import { computeBoxFootprint, hasReflexVertex, MIN_WALL_MM, type Point, pointInPolygon, polygonArea, wallTrims } from "../src/outline";
import { defaultSettings, projectFromJson, projectToJson } from "../src/project";
import { rulerSteps, sheetWithRulers } from "../src/rulers";
import { BED_LIMIT_MM, buildSheet, squarestLayout } from "../src/svg";

const file = readFileSync(resolve(__dirname, "../public/chicken.stl"));
const stl = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
const options = defaultSettings();

function chicken(xDegrees = 0, yDegrees = 0, scale = 1): ArrayLike<number> {
  const geometry = new STLLoader().parse(stl);
  geometry.rotateX(THREE.MathUtils.degToRad(xDegrees));
  geometry.rotateY(THREE.MathUtils.degToRad(yDegrees));
  geometry.scale(scale, scale, scale);
  return geometry.attributes.position.array;
}

function trophy(footShift = 0, degrees = 0): number[] {
  const rows = [
    { halfWidth: 49, from: 133, to: 140 },
    { halfWidth: 63, from: 76, to: 126 },
    { halfWidth: 42, from: 55, to: 133 },
    { halfWidth: 35, from: 48, to: 55 },
    { halfWidth: 10, from: 21, to: 48 },
    { halfWidth: 17, from: 14, to: 21 },
    { halfWidth: 24, from: 7, to: 14 },
    { halfWidth: 31, from: 0, to: 7 },
  ].map((row) => ({ w: row.halfWidth / 2, y0: row.from / 2, y1: row.to / 2 }));
  const angle = THREE.MathUtils.degToRad(degrees);
  return rows.flatMap(({ w, y0, y1 }) => {
    const shift = y1 <= 24 ? footShift : 0;
    const corner = (x: number, y: number) => [
      (x + shift) * Math.cos(angle) - y * Math.sin(angle),
      (x + shift) * Math.sin(angle) + y * Math.cos(angle),
      0,
    ];
    return [corner(-w, y0), corner(w, y0), corner(w, y1), corner(-w, y0), corner(w, y1), corner(-w, y1)].flat();
  });
}

function shadowPoints(positions: ArrayLike<number>): Point[] {
  return Array.from({ length: positions.length / 3 }, (_, i) => ({ x: positions[i * 3], y: positions[i * 3 + 1] }));
}

function wallWidths(polygon: Point[]): number[] {
  return polygon.map((p, i) => {
    const next = polygon[(i + 1) % polygon.length];
    return Math.hypot(next.x - p.x, next.y - p.y);
  });
}

function widthAtY(part: Part, y: number): number {
  const xs = part.outline.filter((p) => Math.abs(p.y - y) < 0.01).map((p) => p.x);
  return Math.max(...xs) - Math.min(...xs);
}

describe("outline", () => {
  const cases = [0.5, 1, 2].flatMap((scale) =>
    [0, 40, 90].flatMap((x) => [0, 90].flatMap((y) => [4, 8, 14].map((sides) => ({ scale, x, y, sides })))),
  );

  it.each(cases)("holds the whole scan with wide walls: $scale× x$x° y$y° $sides sides", ({ scale, x, y, sides }) => {
    const positions = chicken(x, y, scale);
    for (const allowConcave of [true, false]) {
      const { innerPolygon } = computeBoxFootprint(positions, { ...options, sides, allowConcave });
      expect(innerPolygon.length).toBeLessThanOrEqual(sides);
      expect(Math.min(...wallWidths(innerPolygon))).toBeGreaterThanOrEqual(MIN_WALL_MM);
      expect(shadowPoints(positions).filter((p) => !pointInPolygon(p, innerPolygon))).toHaveLength(0);
    }
  });

  it("makes a smaller box when it follows the dent of a banana", () => {
    const at = (radius: number, degrees: number) => {
      const angle = THREE.MathUtils.degToRad(degrees);
      return [radius * Math.sin(angle), radius * Math.cos(angle), 0];
    };
    const banana: number[] = [];
    for (let a = -60; a < 60; a += 2) {
      banana.push(...at(40, a), ...at(65, a), ...at(65, a + 2));
      banana.push(...at(40, a), ...at(65, a + 2), ...at(40, a + 2));
    }
    const dented = computeBoxFootprint(banana, { ...options, allowConcave: true }).innerPolygon;
    const around = computeBoxFootprint(banana, { ...options, allowConcave: false }).innerPolygon;
    expect(hasReflexVertex(dented)).toBe(true);
    expect(polygonArea(dented)).toBeLessThan(polygonArea(around) * 0.95);
    expect(shadowPoints(banana).filter((p) => !pointInPolygon(p, dented))).toHaveLength(0);
  });

  it("follows a trophy evenly, and tighter with more walls", () => {
    const areas = [4, 8, 10, 12, 16].map((sides) => {
      const { innerPolygon } = computeBoxFootprint(trophy(), { ...options, sides });
      expect(innerPolygon.length).toBeLessThanOrEqual(sides);
      expect(shadowPoints(trophy()).filter((p) => !pointInPolygon(p, innerPolygon))).toHaveLength(0);
      return polygonArea(innerPolygon);
    });
    expect([...areas].sort((a, b) => b - a)).toEqual(areas);
    expect(hasReflexVertex(computeBoxFootprint(trophy(), options).innerPolygon)).toBe(true);
  });

  it.each([6, 8, 10, 14, 16].flatMap((sides) => [0, 13, 90].map((degrees) => ({ sides, degrees }))))(
    "gives an almost even trophy an even box: $sides sides, turned $degrees°",
    ({ sides, degrees }) => {
      const scan = trophy(2, degrees);
      const { innerPolygon } = computeBoxFootprint(scan, { ...options, sides });
      const widths = wallWidths(innerPolygon);
      const n = widths.length;
      const isEven = widths.some((_, start) =>
        widths.every((width, i) => Math.abs(width - widths[(start - i + n) % n]) < 0.01),
      );
      expect(isEven).toBe(true);
      expect(shadowPoints(scan).filter((p) => !pointInPolygon(p, innerPolygon))).toHaveLength(0);
    },
  );

  it("uses 9 walls when asked, and only one side differs", () => {
    const widths = (sides: number) =>
      wallWidths(computeBoxFootprint(trophy(2), { ...options, sides }).innerPolygon).map((w) => w.toFixed(2));
    const even = widths(10);
    const nine = widths(9);
    expect(nine).toHaveLength(9);
    expect(nine.filter((w) => !even.includes(w)).length).toBeLessThanOrEqual(2);
  });

  it("uses all 8 default walls for the sample", () => {
    expect(computeBoxFootprint(chicken(), options).innerPolygon).toHaveLength(8);
  });
});

describe("box parts", () => {
  const wideAtTheFront = [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 40, y: 30 },
    { x: 0, y: 30 },
  ];
  const part = (parts: Part[], name: string) => parts.find((p) => p.name === name)!;

  it("draws the base from above and the lid from below", () => {
    const parts = generateBoxParts(wideAtTheFront, 20, options);
    const base = part(parts, "Base");
    expect(widthAtY(base, base.height)).toBeGreaterThan(widthAtY(base, 0));
    expect(base.labels[0].y).toBeGreaterThan(base.height / 2);
    for (const name of ["Lid top", "Lid bottom"]) {
      const lid = part(parts, name);
      expect(widthAtY(lid, 0)).toBeGreaterThan(widthAtY(lid, lid.height));
      expect(lid.labels[0].y).toBeLessThan(lid.height / 2);
    }
  });

  it("draws the walls from the inside", () => {
    const dentAt2 = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 60, y: 10 },
      { x: 80, y: 0 },
      { x: 80, y: 60 },
      { x: 0, y: 60 },
    ];
    const wall = part(generateBoxParts(dentAt2, 20, options), "Wall 2");
    const tab = wall.outline.filter((p) => p.y === wall.height).map((p) => p.x);
    expect((tab[0] + tab[1]) / 2).toBeLessThan(wall.width / 2);
  });

  it.each([1.5, 3, 6].flatMap((thickness) => [8, 12, 16].map((sides) => ({ thickness, sides }))))(
    "keeps glued walls apart, with a slot for every tab: $thickness mm, $sides sides",
    ({ thickness, sides }) => {
      const cut = { ...options, sides, materialThickness: thickness };
      for (const scan of [trophy(), trophy(2), chicken(), chicken(90), chicken(0, 0, 0.5)]) {
        const { innerPolygon } = computeBoxFootprint(scan, cut);
        const parts = generateBoxParts(innerPolygon, 20, cut);
        const walls = parts.filter((p) => p.name.startsWith("Wall"));
        const trims = wallTrims(innerPolygon, thickness);

        const glued = innerPolygon.map((a, i) => {
          const next = (i + 1) % innerPolygon.length;
          const b = innerPolygon[next];
          const length = Math.hypot(b.x - a.x, b.y - a.y);
          expect(walls[i].width).toBeCloseTo(length - trims[i] - trims[next]);
          expect(walls[i].width).toBeGreaterThanOrEqual(MIN_WALL_MM - 0.001);
          const t = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
          const at = (along: number, out: number) => ({
            x: a.x + t.x * along + t.y * out,
            y: a.y + t.y * along - t.x * out,
          });
          const [start, end] = [trims[i] + 0.01, length - trims[next] - 0.01];
          return Array.from({ length: 21 }, (_, k) => start + ((end - start) * k) / 20).flatMap((s) => [
            at(s, 0.01),
            at(s, thickness - 0.01),
          ]);
        });
        const corners = glued.map((points) => [points[0], points[1], points[41], points[40]]);
        glued.forEach((points, i) =>
          corners.forEach((other, j) => {
            if (i !== j) expect(points.some((p) => pointInPolygon(p, other))).toBe(false);
          }),
        );

        const tabWidths = walls.flatMap((wall) => {
          const xs = wall.outline.filter((p) => Math.abs(p.y - wall.height) < 0.001).map((p) => p.x);
          return xs.flatMap((x, k) => (k % 2 ? [Math.abs(x - xs[k - 1])] : []));
        });
        const slots = parts[0].slots;
        expect(tabWidths).toHaveLength(slots.length);
        slots.forEach(([a, b], k) => {
          expect(tabWidths[k]).toBeCloseTo(Math.hypot(b.x - a.x, b.y - a.y) + 2 * cut.kerf);
          for (const p of slots[k]) expect(pointInPolygon(p, parts[0].outline)).toBe(true);
        });
      }
    },
  );

  it("leaves room for the lower lid part", () => {
    const wall = part(generateBoxParts(wideAtTheFront, 20, options), "Wall 1");
    const tabAndLid = 2 * options.materialThickness;
    expect(wall.height).toBeCloseTo(20 + tabAndLid);
  });

  it("engraves the lower lid part's outline on the lid top, lined up with the L marks", () => {
    const parts = generateBoxParts(wideAtTheFront, 20, options);
    const top = part(parts, "Lid top");
    const bottom = part(parts, "Lid bottom");
    const dx = top.labels[0].x - bottom.labels[0].x;
    const dy = top.labels[0].y - bottom.labels[0].y;
    expect(top.guides).toHaveLength(1);
    top.guides[0].forEach((p, i) => {
      expect(p.x).toBeCloseTo(bottom.outline[i].x + dx);
      expect(p.y).toBeCloseTo(bottom.outline[i].y + dy);
      expect(pointInPolygon(p, top.outline)).toBe(true);
    });
  });

  it("marks both lid parts with the same L", () => {
    const parts = generateBoxParts(wideAtTheFront, 20, options);
    expect(part(parts, "Lid top").labels.map((l) => l.text)).toEqual(["L"]);
    expect(part(parts, "Lid bottom").labels.map((l) => l.text)).toEqual(["L"]);
  });
});

describe("files", () => {
  it("writes the sample as an SVG in millimetres where every part fits the bed", () => {
    const { innerPolygon } = computeBoxFootprint(chicken(), options);
    const sheet = buildSheet(generateBoxParts(innerPolygon, 30, options));
    expect(sheet.oversizedParts).toHaveLength(0);
    expect(sheet.svg).toContain(`width="${sheet.width}mm" height="${sheet.height}mm"`);
    expect(sheet.svg).toContain(`viewBox="0 0 ${sheet.width} ${sheet.height}"`);
    expect(sheet.svg).not.toContain("NaN");
    expect(sheet.svg).toMatch(/engrave-labels"[^>]*#000000[^]*inner-cuts"[^>]*#0000FF[^]*outer-cuts"[^>]*#FF0000/);
  });

  it("shows rulers in the unit of the scan, and keeps them out of the download", () => {
    const sheet = buildSheet(generateBoxParts(computeBoxFootprint(chicken(), options).innerPolygon, 30, options));
    const labels = (unit: "mm" | "in") => [...sheetWithRulers(sheet, unit).matchAll(/<text[^>]*>([^<]+)/g)].map((m) => m[1]);
    expect(labels("mm")).toEqual(expect.arrayContaining(["mm", "10", "20"]));
    expect(labels("in")).toEqual(expect.arrayContaining(["in", "1", "2"]));
    expect(sheetWithRulers(sheet, "in")).toContain('d="M25.4 0V');
    expect(sheet.svg).not.toContain("<text");
    expect(rulerSteps(300, "mm")).toEqual({ unitMm: 1, tickStep: 10, ticksPerLabel: 2 });
  });

  it.each([4, 8, 14])("places the parts close to a square, without overlaps: %i sides", (sides) => {
    for (const scan of [trophy(), chicken()]) {
      const parts = generateBoxParts(computeBoxFootprint(scan, { ...options, sides }).innerPolygon, 20, options);
      const { placed, width, height } = squarestLayout(parts);
      expect(placed).toHaveLength(parts.length);
      expect(Math.max(width, height) / Math.min(width, height)).toBeLessThan(1.35);
      placed.forEach((a, i) =>
        placed.slice(i + 1).forEach((b) => {
          const gapX = Math.max(b.ox - a.ox - a.part.width, a.ox - b.ox - b.part.width);
          const gapY = Math.max(b.oy - a.oy - a.part.height, a.oy - b.oy - b.part.height);
          expect(Math.max(gapX, gapY)).toBeGreaterThan(2.99);
        }),
      );
    }
  });

  it("reports parts that are too big for the bed", () => {
    const big = [
      { x: 0, y: 0 },
      { x: BED_LIMIT_MM, y: 0 },
      { x: BED_LIMIT_MM, y: 40 },
      { x: 0, y: 40 },
    ];
    const names = buildSheet(generateBoxParts(big, 20, options)).oversizedParts.map((p) => p.name);
    expect(names).toContain("Base");
  });

  it("saves and loads a project with the scan inside", () => {
    const project = { fileName: "chicken.stl", settings: { ...options, sides: 11 }, stl };
    expect(projectFromJson(projectToJson(project))).toEqual(project);
    expect(() => projectFromJson("nope")).toThrow("not a scan-to-laser project");
  });
});
