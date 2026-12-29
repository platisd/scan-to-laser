import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { describe, expect, it } from "vitest";
import { generateBoxParts, type Part } from "../src/boxParts";
import { computeBoxFootprint, cross2D, fingerCorners, hasReflexVertex, hingeCorners, MIN_WALL_MM, outwardTurn, type Point, pointInPolygon, polygonArea, roundCorners, wallTrims } from "../src/outline";
import { defaultSettings, projectFromJson, projectToJson, type Settings } from "../src/project";
import { rulerSteps, sheetWithRulers } from "../src/rulers";
import { fitsBed, splitParts } from "../src/split";
import { buildSheet, squarestLayout } from "../src/svg";

const file = readFileSync(resolve(__dirname, "../public/chicken.stl"));
const stl = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
const options: Settings = { ...defaultSettings(), edge: "round", lidRim: true };
const bed = { width: options.bedWidth, height: options.bedHeight };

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

function crossesItself(polygon: Point[]): boolean {
  const next = (i: number) => polygon[(i + 1) % polygon.length];
  return polygon.some((a, i) =>
    polygon.some(
      (c, j) =>
        j > i &&
        cross2D(a, next(i), c) * cross2D(a, next(i), next(j)) < -1e-9 &&
        cross2D(c, next(j), a) * cross2D(c, next(j), next(i)) < -1e-9,
    ),
  );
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
      const cut = { ...options, sides, materialThickness: thickness, fingerJoints: false };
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

  it.each([1.5, 3, 6].flatMap((thickness) => [4, 8, 16].map((sides) => ({ thickness, sides }))))(
    "covers the walls with a round edge, and ends at the walls with a flush edge: $thickness mm, $sides sides",
    ({ thickness, sides }) => {
      for (const scan of [trophy(), trophy(2, 13), chicken(), chicken(90), chicken(0, 0, 2)]) {
        const cut = { ...options, sides, materialThickness: thickness, lidRim: false, fingerJoints: false };
        const { innerPolygon, scanOutline } = computeBoxFootprint(scan, cut);
        const [round, flush] = (["round", "flush"] as const).map((edge) =>
          generateBoxParts(innerPolygon, 20, { ...cut, edge }, scanOutline),
        );
        for (const parts of [round, flush]) {
          for (const name of ["Base", "Lid top"]) expect(crossesItself(part(parts, name).outline)).toBe(false);
        }

        const mark = part(round, "Lid top").guides[0][0];
        const flushMark = part(flush, "Lid top").guides[0][0];
        const flushLid = part(flush, "Lid top").outline.map((p) => ({ x: p.x - flushMark.x, y: p.y - flushMark.y }));
        const roundLid = part(round, "Lid top").outline.map((p) => ({ x: p.x - mark.x, y: p.y - mark.y }));
        for (const p of flushLid) expect(pointInPolygon(p, roundLid)).toBe(true);

        const guide = part(flush, "Lid top").guides[0];
        const distanceToGuide = (p: Point) =>
          Math.min(
            ...guide.slice(1).map((b, i) => {
              const a = guide[i];
              const [dx, dy] = [b.x - a.x, b.y - a.y];
              const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
              return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
            }),
          );
        for (const p of part(flush, "Lid top").outline) expect(distanceToGuide(p)).toBeLessThan(thickness + 1);

        const notchPoints = part(round, "Base").slots.length * 4;
        expect(part(flush, "Base").slots).toHaveLength(0);
        expect(part(flush, "Base").outline).toHaveLength(part(flush, "Lid top").outline.length + notchPoints);
      }
    },
  );

  it.each([1.5, 3, 6].flatMap((thickness) => [4, 6, 8].map((sides) => ({ thickness, sides }))))(
    "locks sharp corners with fingers that do not bump: $thickness mm, $sides sides",
    ({ thickness, sides }) => {
      for (const scan of [trophy(), chicken(), chicken(90)]) {
        const cut = { ...options, sides, materialThickness: thickness, kerf: 0 };
        const { innerPolygon } = computeBoxFootprint(scan, cut);
        const walls = generateBoxParts(innerPolygon, 30, cut).filter((p) => p.name.startsWith("Wall"));
        const plain = generateBoxParts(innerPolygon, 30, { ...cut, fingerJoints: false }).filter((p) => p.name.startsWith("Wall"));
        const joints = fingerCorners(innerPolygon);

        for (let y = 0.5; y < 30; y += 1) {
          const glued = innerPolygon.map((a, i) => {
            const next = (i + 1) % innerPolygon.length;
            const b = innerPolygon[next];
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            const trims = wallTrims(innerPolygon, thickness);
            // The wall is drawn from the inside, so its end is on the left.
            const crossings = walls[i].outline.flatMap((p, k) => {
              const q = walls[i].outline[(k + 1) % walls[i].outline.length];
              return p.y > y !== q.y > y ? [p.x] : [];
            });
            const reach = (corner: number) => (joints[corner] ? thickness * Math.tan(outwardTurn(innerPolygon, corner) / 2) : 0);
            const left = joints[next] ? length + reach(next) : length - trims[next];
            const [start, end] = [left - Math.max(...crossings), left - Math.min(...crossings)];
            expect(walls[i].width).toBeGreaterThanOrEqual(plain[i].width - 2 * thickness);
            const t = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
            const at = (along: number, out: number) => ({ x: a.x + t.x * along + t.y * out, y: a.y + t.y * along - t.x * out });
            return { start: start + 0.01, end: end - 0.01, at };
          });
          const boxes = glued.map((w) => [w.at(w.start, 0.01), w.at(w.end, 0.01), w.at(w.end, thickness - 0.01), w.at(w.start, thickness - 0.01)]);
          glued.forEach((w, i) => {
            const points = Array.from({ length: 101 }, (_, k) => w.start + ((w.end - w.start) * k) / 100).flatMap((s) => [
              w.at(s, 0.02),
              w.at(s, thickness - 0.02),
            ]);
            boxes.forEach((box, j) => {
              if (i !== j) expect(points.filter((p) => pointInPolygon(p, box))).toEqual([]);
            });
          });
        }
      }
    },
  );

  it.each([3, 6].flatMap((thickness) => [6, 8, 16].map((sides) => ({ thickness, sides }))))(
    "bends gentle corners around the scan, with every tab and cut kept: $thickness mm, $sides sides",
    ({ thickness, sides }) => {
      for (const scan of [trophy(), chicken(), chicken(0, 0, 2)]) {
        const cut = { ...options, edge: "flush" as const, sides, materialThickness: thickness, livingHinge: true };
        const { innerPolygon } = computeBoxFootprint(scan, cut);
        const parts = generateBoxParts(innerPolygon, 30, cut);
        const hinges = hingeCorners(innerPolygon, thickness);
        const inside = roundCorners(innerPolygon.map((p) => [p]), innerPolygon, hinges, 0).flat();
        expect(shadowPoints(scan).filter((p) => !pointInPolygon(p, inside))).toHaveLength(0);
        for (const name of ["Base", "Lid top"]) expect(crossesItself(part(parts, name).outline)).toBe(false);

        const walls = parts.filter((p) => p.name.startsWith("Wall"));
        expect(walls).toHaveLength(hinges.filter((hinge) => !hinge).length);
        expect(walls.flatMap((w) => w.labels).filter((l) => l.text !== "↓")).toHaveLength(innerPolygon.length);
        for (const wall of walls) {
          for (const [a, b] of wall.cuts) {
            expect(b.y).toBeGreaterThan(a.y);
            expect(b.y).toBeLessThanOrEqual(wall.height - thickness + 1e-6);
          }
        }

        const pieces = splitParts(parts, { width: 100, height: 100 }, 0);
        const cuts = (list: Part[]) => list.reduce((sum, p) => sum + p.cuts.length, 0);
        expect(cuts(pieces)).toBe(cuts(parts));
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
      const corner = bottom.outline[i % bottom.outline.length];
      expect(p.x).toBeCloseTo(corner.x + dx);
      expect(p.y).toBeCloseTo(corner.y + dy);
      expect(pointInPolygon(p, top.outline)).toBe(true);
    });
  });

  it("marks both lid parts with the same L", () => {
    const parts = generateBoxParts(wideAtTheFront, 20, options);
    expect(part(parts, "Lid top").labels.map((l) => l.text)).toEqual(["L"]);
    expect(part(parts, "Lid bottom").labels.map((l) => l.text)).toEqual(["L"]);
  });
});

describe("split parts", () => {
  const area = (parts: Part[]) => parts.reduce((sum, p) => sum + Math.abs(polygonArea(p.outline)), 0);
  const count = (parts: Part[], key: "slots" | "holes") => parts.reduce((sum, p) => sum + p[key].length, 0);
  const lengthOfGuides = (parts: Part[]) =>
    parts
      .flatMap((p) => p.guides)
      .reduce((sum, g) => sum + g.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - g[i].x, p.y - g[i].y), 0), 0);

  const cases = [2, 3, 4].flatMap((scale) =>
    [4, 8, 16].flatMap((sides) =>
      [
        { ...bed, edge: "round" as const },
        { ...bed, edge: "flush" as const },
        { width: 100, height: 160, edge: "round" as const },
      ].map((size) => ({ scale, sides, ...size })),
    ),
  );

  it.each(cases)(
    "fits every piece on the bed and loses nothing: $scale×, $sides sides, $edge, $width × $height",
    ({ scale, sides, edge, width, height }) => {
      for (const scan of [chicken(), chicken(90), trophy(2, 13)]) {
        const cut = { ...options, kerf: 0, lidFingerHole: true, sides, edge };
        const { innerPolygon, scanOutline } = computeBoxFootprint(scan, cut);
        const [walls, curves] = [innerPolygon, scanOutline].map((poly) => poly.map((p) => ({ x: p.x * scale, y: p.y * scale })));
        const parts = generateBoxParts(walls, 40 * scale, cut, curves);
        const pieces = splitParts(parts, { width, height }, 0);
        expect(pieces.length).toBeGreaterThanOrEqual(parts.length);
        expect(pieces.filter((p) => !fitsBed(p, { width, height })).map((p) => p.name)).toEqual([]);
        for (const { name } of parts) {
          const whole = parts.filter((p) => p.name === name);
          const split = pieces.filter((p) => p.name === name);
          expect(area(split)).toBeCloseTo(area(whole), 3);
          expect(count(split, "slots")).toBe(count(whole, "slots"));
          expect(count(split, "holes")).toBe(count(whole, "holes"));
          expect(lengthOfGuides(split)).toBeCloseTo(lengthOfGuides(whole), 3);
          for (const piece of split) {
            for (const p of [...piece.slots.flat(), ...piece.labels]) expect(pointInPolygon(p, piece.outline)).toBe(true);
          }
        }

        const letters = pieces.flatMap((p) => p.labels.map((l) => l.text)).filter((text) => /^[A-H]+$/.test(text));
        for (const letter of new Set(letters)) expect(letters.filter((l) => l === letter)).toHaveLength(2);
        for (const piece of pieces.filter((p) => !parts.some((q) => q.outline.length === p.outline.length && q.width === p.width))) {
          expect(piece.labels.some((l) => letters.includes(l.text))).toBe(true);
        }
        expect(buildSheet(pieces).svg).not.toContain("NaN");
      }
    },
  );

  it.each([60, 70, 75, 80])("gives every joint of the sample a puzzle shape: %i mm bed", (size) => {
    const parts = generateBoxParts(computeBoxFootprint(chicken(), options).innerPolygon, 34, options);
    const pieces = splitParts(parts, { width: size, height: size }, options.kerf);
    const corners = (list: Part[]) => list.reduce((sum, p) => sum + p.outline.length, 0);
    const joints = pieces.flatMap((p) => p.labels).filter((l) => /^[A-H]+$/.test(l.text)).length / 2;
    const puzzleShapes = (corners(pieces) - corners(parts) - 4 * joints) / 8;
    expect(joints).toBeGreaterThan(0);
    expect(puzzleShapes).toBeGreaterThanOrEqual(joints);
  });

  it.each([60, 70, 80, 90, 100])("moves numbers out of the way to split a narrow trophy base: %i mm bed", (size) => {
    const trophyBox = [
      [5.8, 70.3], [-75.7, 70.3], [-75.7, 26.2], [-48.1, 2.7], [-66.9, -15.4], [-2.9, -15.4], [-21.8, 2.7], [5.8, 26.2],
    ].map(([x, y]) => ({ x, y }));
    const parts = generateBoxParts(trophyBox, 11.6, { ...options, lidFingerHole: true });
    const pieces = splitParts(parts, { width: size, height: size }, options.kerf);
    expect(pieces.filter((p) => !fitsBed(p, { width: size, height: size }))).toEqual([]);
    const numbers = (list: Part[]) => list.flatMap((p) => p.labels.map((l) => l.text)).filter((t) => !/^[A-H]+$/.test(t)).sort();
    expect(numbers(pieces)).toEqual(numbers(parts));
    for (const piece of pieces) for (const label of piece.labels) expect(pointInPolygon(label, piece.outline)).toBe(true);
  });

  it("makes joints tighter by the kerf", () => {
    const wall = generateBoxParts([{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 50 }, { x: 0, y: 50 }], 40, options)[3];
    const [loose, tight] = [0, 0.2].map((kerf) => splitParts([wall], bed, kerf));
    expect(loose).toHaveLength(2);
    const totalWidth = (pieces: Part[]) => pieces.reduce((sum, p) => sum + p.width, 0);
    expect(totalWidth(tight) - totalWidth(loose)).toBeCloseTo(0.2);
  });

  it("does not freeze on a huge scan, and leaves parts that fit alone", () => {
    const parts = generateBoxParts([{ x: 0, y: 0 }, { x: 2500, y: 0 }, { x: 2500, y: 2000 }, { x: 0, y: 2000 }], 1000, options);
    expect(splitParts(parts, bed, 0.15).length).toBeLessThan(400);
    const small = generateBoxParts(computeBoxFootprint(chicken(), options).innerPolygon, 30, options);
    expect(splitParts(small, bed, 0.15)).toEqual(small);
  });
});

describe("files", () => {
  it("writes the sample as an SVG in millimetres where every part fits the bed", () => {
    const { innerPolygon } = computeBoxFootprint(chicken(), options);
    const parts = generateBoxParts(innerPolygon, 30, options);
    const sheet = buildSheet(parts);
    expect(parts.every((p) => fitsBed(p, bed))).toBe(true);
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
      { x: bed.width, y: 0 },
      { x: bed.width, y: 40 },
      { x: 0, y: 40 },
    ];
    const names = generateBoxParts(big, 20, options).filter((p) => !fitsBed(p, bed)).map((p) => p.name);
    expect(names).toContain("Base");
  });

  it("saves and loads a project with the scan inside", () => {
    const project = { fileName: "chicken.stl", settings: { ...options, sides: 11 }, stl };
    expect(projectFromJson(projectToJson(project))).toEqual(project);
    expect(() => projectFromJson("nope")).toThrow("not a scan-to-laser project");
  });
});
