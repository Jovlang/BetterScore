export const audioSidecarSuffix = ".betterscore-audio.json";
export const maxAudioSidecarBytes = 256 * 1024;
const maxTracks = 100;
const audioExtension = /\.(mp3|m4a|aac|wav|ogg|opus|flac|caf|mp4|webm)$/i;
const unsafe = /[:\\\u0000-\u001f\u007f]/;

export interface ScoreTrack { label: string; path: string }
export interface ScoreAudioDocument { version: 1; fingerprint: string; tracks: ScoreTrack[] }

export function isAudioPath(path: string): boolean {
  return audioExtension.test(path);
}

export function resolveAudioPath(scorePath: string, relative: string): string | null {
  if (!relative || relative.length > 4096 || relative.startsWith("/") || unsafe.test(relative)) return null;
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
        typeof track.path === "string" && resolveAudioPath(scorePath, track.path))) {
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
