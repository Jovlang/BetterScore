import {simplifyStrokePoints} from "./simplify";

const VERSION_WITHOUT_BOOKMARKS = 6 as const;
export const SIDECAR_VERSION = 7 as const;

export type AnnotationTool = "pen" | "highlighter";

export interface StrokePoint {
  /** Coordinates normalized to the PDF page, from 0 to 1. */
  x: number;
  y: number;
  /** Pointer pressure, from 0 to 1. */
  pressure: number;
}

export interface Stroke {
  id: string;
  tool: AnnotationTool;
  color: string;
  /** Opacity from 0 (transparent) to 1 (opaque). */
  opacity: number;
  /** Width as a fraction of the rendered page width. */
  width: number;
  points: StrokePoint[];
}

export interface TextAnnotation {
  id: string;
  /** Top-left position normalized to the PDF page. */
  x: number;
  y: number;
  text: string;
  color: string;
  /** Font size as a fraction of the rendered page width. */
  fontSize: number;
}

export interface PageAnnotations {
  strokes: Stroke[];
  texts: TextAnnotation[];
}

export interface SourceIdentity {
  path: string;
  fingerprint: string;
  size: number;
}

export interface ScoreBookmark {
  id: string;
  label: string;
  /** One-based PDF page number. */
  page: number;
}

export interface AnnotationDocument {
  bookmarks: ScoreBookmark[];
  version: typeof SIDECAR_VERSION;
  source: SourceIdentity;
  settings: {
    /** Document property: whether page 1 is paired with page 2. */
    spreadOffset: 0 | 1;
  };
  updatedAt: string;
  pages: Record<string, PageAnnotations>;
}

export function sidecarPath(pdfPath: string): string {
  return pdfPath.replace(/\.pdf$/i, "") + ".betterscore.json";
}

export class SourceFingerprintMismatchError extends Error {
  constructor(
    readonly expected: SourceIdentity,
    readonly actual: SourceIdentity
  ) {
    super(`PDF fingerprint does not match the annotation sidecar for ${expected.path}`);
    this.name = "SourceFingerprintMismatchError";
  }
}

export function createAnnotationDocument(source: SourceIdentity): AnnotationDocument {
  return {
    version: SIDECAR_VERSION,
    source,
    settings: {spreadOffset: 0},
    updatedAt: new Date(0).toISOString(),
    pages: {},
    bookmarks: []
  };
}

export function parseAnnotationDocument(
  json: string,
  expectedSource: SourceIdentity
): AnnotationDocument {
  const value: unknown = JSON.parse(json);
  if (
    !isRecord(value) ||
    (value.version !== 1 &&
      value.version !== 2 &&
      value.version !== 3 &&
      value.version !== 4 &&
      value.version !== 5 &&
      value.version !== VERSION_WITHOUT_BOOKMARKS &&
      value.version !== SIDECAR_VERSION)
  ) {
    throw new Error("Unsupported BetterScore annotation format");
  }
  if (!isRecord(value.pages)) {
    throw new Error("Annotation sidecar does not match this PDF");
  }

  const sourceVersion = value.version;
  const source = parseAndValidateSource(value.source, sourceVersion, expectedSource);
  const settings = parseDocumentSettings(value.settings);
  const pages: Record<string, PageAnnotations> = {};
  for (const [page, annotations] of Object.entries(value.pages)) {
    if (!isRecord(annotations)) continue;
    const strokes = Array.isArray(annotations.strokes) ? annotations.strokes : [];
    const texts = Array.isArray(annotations.texts) ? annotations.texts : [];
    pages[page] = {
      strokes: strokes
        .map((stroke) => parseStroke(stroke, sourceVersion))
        .filter((stroke): stroke is Stroke => stroke !== null),
      texts: texts
        .map(parseTextAnnotation)
        .filter((text): text is TextAnnotation => text !== null)
    };
  }

  return {
    version: SIDECAR_VERSION,
    source,
    settings,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date(0).toISOString(),
    pages,
    bookmarks: parseBookmarks(value.bookmarks)
  };
}

/** Update only the stored path while preserving fingerprint and annotations. */
export function rewriteAnnotationSourcePath(json: string, newPath: string): string {
  const value: unknown = JSON.parse(json);
  if (!isRecord(value)) throw new Error("Invalid BetterScore sidecar");
  if (typeof value.source === "string") {
    value.source = newPath;
  } else if (isRecord(value.source)) {
    value.source.path = newPath;
  } else {
    throw new Error("Invalid BetterScore source identity");
  }
  return JSON.stringify(value);
}

export function serializeAnnotationDocument(
  document: AnnotationDocument,
  updatedAt = new Date().toISOString()
): string {
  const pages = Object.fromEntries(
    Object.entries(document.pages).map(([pageNumber, page]) => [
      pageNumber,
      {
        strokes: page.strokes.map((stroke) => ({
          id: stroke.id,
          tool: stroke.tool,
          color: stroke.color,
          opacity: round(stroke.opacity, 3),
          width: round(stroke.width, 5),
          points: simplifyStrokePoints(stroke.points, stroke.tool).map((point) => [
            round(point.x, 5),
            round(point.y, 5),
            round(point.pressure, 3)
          ])
        })),
        texts: page.texts.map((text) => ({
          ...text,
          x: round(text.x, 5),
          y: round(text.y, 5),
          fontSize: round(text.fontSize, 5)
        }))
      }
    ])
  );
  return JSON.stringify({
    // Older clients can still edit scores that do not have bookmarks.
    version: document.bookmarks.length ? SIDECAR_VERSION : VERSION_WITHOUT_BOOKMARKS,
    ...(document.bookmarks.length ? {bookmarks: document.bookmarks} : {}),
    source: document.source,
    settings: document.settings,
    updatedAt,
    pages
  });
}

function parseBookmarks(value: unknown): ScoreBookmark[] {
  if (!Array.isArray(value)) return [];
  const bookmarks: ScoreBookmark[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) ||
        typeof entry.id !== "string" || !entry.id.trim() || ids.has(entry.id) ||
        typeof entry.label !== "string" || !entry.label.trim() ||
        typeof entry.page !== "number" || !Number.isSafeInteger(entry.page) || entry.page < 1) continue;
    ids.add(entry.id);
    bookmarks.push({id: entry.id, label: entry.label.trim(), page: entry.page});
  }
  return bookmarks;
}

function parseDocumentSettings(value: unknown): AnnotationDocument["settings"] {
  return {
    spreadOffset: isRecord(value) && value.spreadOffset === 1 ? 1 : 0
  };
}

function parseTextAnnotation(value: unknown): TextAnnotation | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    typeof value.text !== "string" ||
    typeof value.color !== "string" ||
    typeof value.fontSize !== "number"
  ) {
    return null;
  }
  return {
    id: value.id,
    x: Math.max(0, Math.min(1, value.x)),
    y: Math.max(0, Math.min(1, value.y)),
    text: value.text,
    color: value.color,
    fontSize: Math.max(0.008, Math.min(0.1, value.fontSize))
  };
}

function parseAndValidateSource(
  value: unknown,
  sourceVersion: number,
  expected: SourceIdentity
): SourceIdentity {
  if (sourceVersion < 5) {
    if (value !== expected.path) {
      throw new Error("Annotation sidecar does not match this PDF path");
    }
    return expected;
  }
  if (
    !isRecord(value) ||
    typeof value.path !== "string" ||
    typeof value.fingerprint !== "string" ||
    typeof value.size !== "number"
  ) {
    throw new Error("Invalid BetterScore source identity");
  }
  const actual: SourceIdentity = {
    path: value.path,
    fingerprint: value.fingerprint,
    size: value.size
  };
  if (actual.fingerprint !== expected.fingerprint || actual.size !== expected.size) {
    throw new SourceFingerprintMismatchError(expected, actual);
  }
  // A matching fingerprint proves identity, so a stale path can self-heal after
  // a move even if the rename event was missed on another device.
  return expected;
}

function parseStroke(value: unknown, sourceVersion: number): Stroke | null {
  if (!isRecord(value) || !Array.isArray(value.points)) return null;
  if (value.tool !== "pen" && value.tool !== "highlighter") return null;
  if (
    typeof value.id !== "string" ||
    typeof value.color !== "string" ||
    typeof value.width !== "number"
  ) {
    return null;
  }
  const points = value.points.map(parseStrokePoint);
  if (points.some((point) => point === null)) return null;

  return {
    id: value.id,
    tool: value.tool,
    color: value.color,
    opacity: value.tool === "highlighter" && sourceVersion === 1
      ? 0.2
      : typeof value.opacity === "number"
        ? Math.max(0, Math.min(1, value.opacity))
        : value.tool === "highlighter"
          ? 0.2
          : 0.92,
    width: value.width,
    points: points.filter((point): point is StrokePoint => point !== null)
  };
}

function parseStrokePoint(value: unknown): StrokePoint | null {
  if (
    Array.isArray(value) &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    typeof value[2] === "number"
  ) {
    return {x: value[0], y: value[1], pressure: value[2]};
  }
  if (
    isRecord(value) &&
    typeof value.x === "number" &&
    typeof value.y === "number" &&
    typeof value.pressure === "number"
  ) {
    return {x: value.x, y: value.y, pressure: value.pressure};
  }
  return null;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
