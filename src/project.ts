// Saves and loads a project: all settings and the scan itself in one .json file.

import type { Edge } from "./boxParts";

export type Unit = "mm" | "in";

export interface Rotation {
  x: number;
  y: number;
  z: number;
}

export interface Settings {
  unit: Unit;
  rot: Rotation;
  sides: number;
  allowConcave: boolean;
  xyTolerance: number;
  zTolerance: number;
  materialThickness: number;
  kerf: number;
  edge: Edge;
  lidRim: boolean;
  lidFingerHole: boolean;
  fingerJoints: boolean;
  livingHinge: boolean;
  bedWidth: number;
  bedHeight: number;
  splitParts: boolean;
}

export interface Project {
  fileName: string;
  settings: Settings;
  stl: ArrayBuffer;
}

export function defaultSettings(): Settings {
  return {
    unit: "mm",
    rot: { x: 0, y: 0, z: 0 },
    sides: 8,
    allowConcave: true,
    xyTolerance: 2,
    zTolerance: 2,
    materialThickness: 3,
    kerf: 0.15,
    edge: "flush",
    lidRim: false,
    lidFingerHole: false,
    fingerJoints: true,
    livingHinge: false,
    bedWidth: 120,
    bedHeight: 120,
    splitParts: false,
  };
}

export function projectToJson({ fileName, settings, stl }: Project): string {
  return JSON.stringify({
    formatVersion: 1,
    tool: "scan-to-laser",
    fileName,
    settings,
    stlBase64: toBase64(stl),
  });
}

export function projectFromJson(text: string): Project {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (data?.tool !== "scan-to-laser" || !data.settings || !data.stlBase64) {
    throw new Error("This is not a scan-to-laser project file.");
  }
  return {
    fileName: String(data.fileName),
    settings: { ...defaultSettings(), ...data.settings },
    stl: fromBase64(data.stlBase64),
  };
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function fromBase64(base64: string): ArrayBuffer {
  return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)).buffer;
}
