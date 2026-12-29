// Connects the page controls to the 3D view, the box builder, and the file downloads.

import "./style.css";
import { type Edge, generateBoxParts } from "./boxParts";
import { computeBoxFootprint, fingerCorners, hingeCorners, roundCorners } from "./outline";
import { defaultSettings, type Project, projectFromJson, projectToJson, type Settings, type Unit } from "./project";
import { sheetWithRulers } from "./rulers";
import { fitsBed, splitParts } from "./split";
import { buildSheet } from "./svg";
import { ScanViewer } from "./viewer";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const stlInput = el<HTMLInputElement>("stl-input");
const scanInfo = el("scan-info");
const fitNote = el("fit-note");
const sidesSlider = el<HTMLInputElement>("sides");
const sidesValue = el("sides-value");
const status = el("status");
const sheetNote = el("sheet-note");
const splitNote = el("split-note");
const warnings = el("warnings");
const partsPreview = el("parts-preview");
const downloadButton = el<HTMLButtonElement>("download-svg-button");
const saveButton = el<HTMLButtonElement>("save-project-button");
const projectInput = el<HTMLInputElement>("project-input");
const message = el("message");

const unitButtons = document.querySelectorAll<HTMLButtonElement>("[data-unit]");
const presetButtons = document.querySelectorAll<HTMLButtonElement>("[data-sides]");
const edgeButtons = document.querySelectorAll<HTMLButtonElement>("[data-edge]");
const viewButtons = document.querySelectorAll<HTMLButtonElement>("[data-view]");

const AXES = ["x", "y", "z"] as const;
const NUMBER_FIELDS = ["xyTolerance", "zTolerance", "materialThickness", "kerf", "bedWidth", "bedHeight"] as const;
const CHECKBOXES = ["allowConcave", "lidRim", "lidFingerHole", "fingerJoints", "livingHinge", "splitParts"] as const;

const viewer = new ScanViewer(el("scan-view"));
let settings = defaultSettings();
let scan: { fileName: string; stl: ArrayBuffer; triangles: number } | null = null;
let svg = "";

function showError(error: unknown): void {
  message.textContent = error instanceof Error ? error.message : String(error);
}

function openScan(stl: ArrayBuffer, fileName: string, newSettings: Settings = settings): void {
  const triangles = viewer.load(stl);
  scan = { fileName, stl, triangles };
  settings = newSettings;
  message.textContent = "";
  update(true);
}

function update(moveCamera = false): void {
  showSettings();
  const placed = viewer.place(settings.rot, settings.unit);
  if (!scan || !placed) return;
  const { positions, size } = placed;
  if (moveCamera) viewer.fitCamera(size);

  const spaceInside = size.z + settings.zTolerance;
  const { innerPolygon, scanOutline, statusNote } = computeBoxFootprint(positions, settings);
  const hinges = settings.livingHinge ? hingeCorners(innerPolygon, settings.materialThickness) : [];
  viewer.showBox(roundCorners(innerPolygon.map((p) => [p]), innerPolygon, hinges, 0).flat(), spaceInside);

  const parts = generateBoxParts(innerPolygon, spaceInside, settings, scanOutline);
  const bed = { width: settings.bedWidth, height: settings.bedHeight };
  const pieces = settings.splitParts ? splitParts(parts, bed, settings.kerf) : parts;
  const sheet = buildSheet(pieces);
  svg = sheet.svg;
  partsPreview.innerHTML = sheetWithRulers(sheet, settings.unit);

  const sizeText = [size.x, size.y, size.z].map((v) => v.toFixed(1)).join(" × ");
  scanInfo.textContent = `${scan.fileName}: ${sizeText} mm, ${scan.triangles.toLocaleString("en")} triangles`;
  const noFingers = settings.fingerJoints && !fingerCorners(innerPolygon).includes(true);
  const noHinges = settings.livingHinge && !hinges.some(Boolean);
  fitNote.textContent = [
    statusNote,
    noFingers ? "No corner has the right angle for finger joints." : "",
    noHinges ? "No corner is gentle enough to bend." : "",
  ].filter(Boolean).join(" ");
  const lid = parts.find((part) => part.name === "Lid top")!;
  const boxHeight = spaceInside + 3 * settings.materialThickness;
  const boxSize = [lid.width, lid.height, boxHeight].map((v) => v.toFixed(0)).join(" × ");
  status.textContent = `${innerPolygon.length} walls. The finished box is ${boxSize} mm.`;

  const bedText = `${bed.width} × ${bed.height} mm`;
  const oversized = pieces.filter((part) => !fitsBed(part, bed));
  const needsBatches = oversized.length === 0 && (sheet.width > bed.width || sheet.height > bed.height);
  splitNote.hidden = pieces.length === parts.length;
  sheetNote.textContent =
    `All parts together need ${sheet.width.toFixed(0)} × ${sheet.height.toFixed(0)} mm of material.` +
    (needsBatches ? ` Each part fits on a ${bedText} laser bed, so you can cut them in batches.` : "");
  const advice = settings.splitParts
    ? "It could not be split."
    : "Turn on “Split parts that are too big” under Laser parts.";
  warnings.replaceChildren(
    ...oversized.map((part) => {
      const item = document.createElement("li");
      item.textContent = `${part.name} is ${part.width.toFixed(0)} × ${part.height.toFixed(0)} mm. It is too big for a ${bedText} laser bed. ${advice}`;
      return item;
    }),
  );

  downloadButton.disabled = false;
  saveButton.disabled = false;
}

function showSettings(): void {
  for (const axis of AXES) {
    el<HTMLInputElement>(`rot-${axis}`).value = String(settings.rot[axis]);
    el(`rot-${axis}-value`).textContent = `${settings.rot[axis]}°`;
  }
  for (const key of CHECKBOXES) el<HTMLInputElement>(key).checked = settings[key];
  for (const key of NUMBER_FIELDS) {
    const input = el<HTMLInputElement>(key);
    if (input !== document.activeElement) input.value = String(settings[key]);
  }
  el("hinge-help").hidden = !settings.livingHinge;
  sidesSlider.value = String(settings.sides);
  sidesValue.textContent = String(settings.sides);
  for (const b of unitButtons) b.setAttribute("aria-pressed", String(b.dataset.unit === settings.unit));
  for (const b of presetButtons) b.setAttribute("aria-pressed", String(Number(b.dataset.sides) === settings.sides));
  for (const b of edgeButtons) b.setAttribute("aria-pressed", String(b.dataset.edge === settings.edge));
}

function download(content: string, type: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function baseName(): string {
  return scan!.fileName.replace(/\.stl$/i, "");
}

async function openFile(file: File | undefined): Promise<void> {
  if (!file) return;
  try {
    if (file.name.toLowerCase().endsWith(".json")) {
      const project: Project = projectFromJson(await file.text());
      openScan(project.stl, project.fileName, project.settings);
    } else {
      openScan(await file.arrayBuffer(), file.name);
    }
  } catch (error) {
    showError(error);
  }
}

async function openSample(): Promise<void> {
  try {
    const response = await fetch("chicken.stl");
    if (!response.ok) throw new Error("Could not load the sample.");
    openScan(await response.arrayBuffer(), "chicken.stl", { ...settings, unit: "mm", rot: { x: 0, y: 0, z: 0 } });
  } catch (error) {
    showError(error);
  }
}

for (const input of [stlInput, projectInput]) {
  input.addEventListener("change", async () => {
    await openFile(input.files?.[0]);
    input.value = "";
  });
}
el("choose-stl-button").addEventListener("click", () => stlInput.click());
el("load-project-button").addEventListener("click", () => projectInput.click());
el("sample-button").addEventListener("click", openSample);

document.addEventListener("dragover", (event) => {
  event.preventDefault();
  document.body.classList.add("drag-over");
});
document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) document.body.classList.remove("drag-over");
});
document.addEventListener("drop", (event) => {
  event.preventDefault();
  document.body.classList.remove("drag-over");
  openFile(event.dataTransfer?.files[0]);
});

for (const button of unitButtons) {
  button.addEventListener("click", () => {
    settings.unit = button.dataset.unit as Unit;
    update(true);
  });
}

for (const axis of AXES) {
  const slider = el<HTMLInputElement>(`rot-${axis}`);
  slider.addEventListener("input", () => {
    settings.rot[axis] = Number(slider.value);
    update();
  });
  el(`rot-${axis}-90`).addEventListener("click", () => {
    settings.rot[axis] = (settings.rot[axis] + 90) % 360;
    update();
  });
}
el("reset-rotation-button").addEventListener("click", () => {
  settings.rot = { x: 0, y: 0, z: 0 };
  update(true);
});

for (const button of presetButtons) {
  button.addEventListener("click", () => {
    settings.sides = Number(button.dataset.sides);
    update();
  });
}
for (const button of edgeButtons) {
  button.addEventListener("click", () => {
    settings.edge = button.dataset.edge as Edge;
    settings.lidRim = settings.edge === "round";
    update();
  });
}
sidesSlider.addEventListener("input", () => {
  settings.sides = Number(sidesSlider.value);
  update();
});

for (const key of CHECKBOXES) {
  const checkbox = el<HTMLInputElement>(key);
  checkbox.addEventListener("change", () => {
    settings[key] = checkbox.checked;
    update();
  });
}
for (const key of NUMBER_FIELDS) {
  const input = el<HTMLInputElement>(key);
  input.addEventListener("input", () => {
    if (input.value === "" || !input.checkValidity()) return;
    settings[key] = Number(input.value);
    update();
  });
}

const kerfHelpButton = el("kerf-help-button");
const kerfHelp = el("kerf-help");
kerfHelpButton.addEventListener("click", () => {
  kerfHelp.hidden = !kerfHelp.hidden;
  kerfHelpButton.setAttribute("aria-expanded", String(!kerfHelp.hidden));
});

for (const button of viewButtons) {
  button.addEventListener("click", () => {
    for (const b of viewButtons) b.setAttribute("aria-pressed", String(b === button));
    el("scan-panel").hidden = button.dataset.view !== "scan";
    el("parts-panel").hidden = button.dataset.view !== "parts";
  });
}

downloadButton.addEventListener("click", () => download(svg, "image/svg+xml", `${baseName()}-box.svg`));
saveButton.addEventListener("click", () => {
  download(projectToJson({ ...scan!, settings }), "application/json", `${baseName()}-scan-to-laser.json`);
});

showSettings();
openSample();
