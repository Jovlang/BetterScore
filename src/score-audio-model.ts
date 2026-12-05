export const audioSidecarSuffix = ".betterscore-audio.json";
export const maxAudioSidecarBytes = 256 * 1024;
const maxTracks = 100;
const audioExtension = /\.(mp3|m4a|aac|wav|ogg|opus|flac|caf|mp4|webm)$/i;
function hasUnsafePathCharacter(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code <= 31 || code === 127 || path[i] === ":" || path[i] === "\\") return true;
  }
  return false;
}

export interface AudioMarker { id: string; label: string; seconds: number }
export interface ScoreTrack { label: string; path: string; markers?: AudioMarker[] }

export function validAudioMarkers(value: unknown): value is AudioMarker[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  const ids = new Set<string>();
  return value.every((marker: unknown) => {
    if (marker === null || typeof marker !== "object" ||
        !("id" in marker) || !("label" in marker) || !("seconds" in marker) ||
        typeof marker.id !== "string" || !/^[a-z0-9-]{1,64}$/i.test(marker.id) ||
        typeof marker.label !== "string" || !marker.label.trim() || marker.label.length > 120 ||
        typeof marker.seconds !== "number" || !Number.isFinite(marker.seconds) || marker.seconds < 0 || marker.seconds > 7 * 86400 ||
        ids.has(marker.id)) return false;
    ids.add(marker.id);
    return true;
  });
}
export interface ScoreAudioDocument { version: 1; fingerprint: string; tracks: ScoreTrack[] }

export function isAudioPath(path: string): boolean {
  return audioExtension.test(path);
}

export function resolveAudioPath(scorePath: string, relative: string): string | null {
  if (!relative || relative.length > 4096 || relative.startsWith("/") || hasUnsafePathCharacter(relative)) return null;
  const parts = scorePath.split("/").slice(0, -1);
  for (const part of relative.split("/")) {
    if (!part || part === ".") return null;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  const path = parts.join("/");
  return isAudioPath(path) ? path : null;
}

export function relativeAudioPath(scorePath: string, audioPath: string): string | null {
  const folder = scorePath.split("/").slice(0, -1);
  const file = audioPath.split("/");
  let shared = 0;
  while (shared < folder.length && shared < file.length - 1 && folder[shared] === file[shared]) shared++;
  const relative = [...Array<string>(folder.length - shared).fill(".."), ...file.slice(shared)].join("/");
  return resolveAudioPath(scorePath, relative) === audioPath ? relative : null;
}

export function parseScoreAudio(raw: string, fingerprint: string, scorePath: string): ScoreAudioDocument {
  if (new TextEncoder().encode(raw).length > maxAudioSidecarBytes) throw new Error("Audio sidecar is too large.");
  const data = JSON.parse(raw) as Partial<ScoreAudioDocument> | null;
  if (data?.version !== 1 || !Array.isArray(data.tracks) || data.tracks.length > maxTracks ||
      !data.tracks.every(track => track && typeof track.label === "string" && track.label.trim() && track.label.length <= 120 &&
        typeof track.path === "string" && resolveAudioPath(scorePath, track.path) &&
        (track.markers === undefined || validAudioMarkers(track.markers)))) {
    throw new Error("Audio sidecar has an unsupported format.");
  }
  if (data.fingerprint !== fingerprint) throw new Error("Audio sidecar belongs to a different PDF.");
  return data as ScoreAudioDocument;
}

export function serializeScoreAudio(data: ScoreAudioDocument, scorePath: string): string {
  const raw = JSON.stringify(data, null, 2) + "\n";
  parseScoreAudio(raw, data.fingerprint, scorePath);
  return raw;
}
