import {isPdfPath} from "./file-types";

const limit = 100;

export function normalizeRecentScores(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const scores = new Set<string>();
  for (const path of value) {
    if (typeof path === "string" && path.length <= 4096 && isPdfPath(path)) scores.add(path);
    if (scores.size >= limit) break;
  }
  return [...scores];
}

export function orderScores<T extends {path: string}>(scores: T[], recent: readonly string[]): T[] {
  const rank = new Map(recent.map((path, index) => [path, index]));
  return [...scores].sort((left, right) =>
    (rank.get(left.path) ?? Infinity) - (rank.get(right.path) ?? Infinity) ||
    left.path.localeCompare(right.path)
  );
}
