import {strict as assert} from "node:assert";
import {test} from "node:test";
import {audioSidecarSuffix, parseScoreAudio, relativeAudioPath, resolveAudioPath, serializeScoreAudio} from "../src/score-audio-model";

const score = "Music/Opera/Brindisi.pdf";
const fingerprint = "test-pdf";

test("audio sidecars use the Partitura suffix", () => {
  assert.equal(score + audioSidecarSuffix, "Music/Opera/Brindisi.pdf.partitura-audio.json");
});

test("audio paths are portable within the vault and preserve Unicode and spaces", () => {
  const path = "Music/Practice/Øving #1.mp3";
  const relative = relativeAudioPath(score, path);
  assert.equal(relative, "../Practice/Øving #1.mp3");
  assert.equal(resolveAudioPath(score, relative!), path);
  assert.equal(relativeAudioPath("Score.pdf", "Audio/Bass.mp3"), "Audio/Bass.mp3");
});

test("rejects escapes, absolute paths, non-audio files and URL-like paths", () => {
  for (const path of ["../../../private.mp3", "/track.mp3", "C:/track.mp3", "..\\track.mp3",
    "https://example.test/track.mp3", "bass.pdf", "Audio//bass.mp3", "Audio/./bass.mp3", "a\u0000.mp3", "a\u001f.mp3", "a\u007f.mp3"]) {
    assert.equal(resolveAudioPath(score, path), null, path);
  }
});

test("multiple tracks round-trip; unsupported or foreign sidecars are rejected", () => {
  const data = {version: 1 as const, fingerprint, tracks: [
    {label: "Orchestra", path: "Piano.mp3"},
    {label: "Bass", path: "../Practice/Bass.mp3"},
  ]};
  const raw = serializeScoreAudio(data, score);
  assert.deepEqual(parseScoreAudio(raw, fingerprint, score), data);
  assert.throws(() => parseScoreAudio(raw, "other-pdf", score), /different PDF/);
  assert.throws(() => parseScoreAudio(raw.replace('"version": 1', '"version": 2'), fingerprint, score), /unsupported/);
  assert.throws(() => parseScoreAudio(raw.replace("Piano.mp3", "../../../Bad.mp3"), fingerprint, score), /unsupported/);
  assert.throws(() => parseScoreAudio(" ".repeat(262145), fingerprint, score), /too large/);
});

test("named markers round-trip per track and invalid markers are rejected", () => {
  const bass = {label: "Bass", path: "Bass.mp3", markers: [
    {id: "bass-1", label: "Første bassinnsats", seconds: 3766.45},
  ]};
  const data = {version: 1 as const, fingerprint, tracks: [bass, {label: "Orchestra", path: "Orchestra.mp3"}]};
  const raw = serializeScoreAudio(data, score);
  assert.deepEqual(parseScoreAudio(raw, fingerprint, score), data);
  for (const value of ["-1", "null", '"3766.45"', "{}"]) {
    assert.throws(() => parseScoreAudio(raw.replace("3766.45", value), fingerprint, score), /unsupported/);
  }
  assert.throws(() => serializeScoreAudio({...data, tracks: [{...bass, markers: [...bass.markers, ...bass.markers]}]}, score), /unsupported/);
});
