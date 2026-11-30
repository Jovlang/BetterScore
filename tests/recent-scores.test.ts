import {strict as assert} from "node:assert";
import {test} from "node:test";
import {normalizeRecentScores, orderScores} from "../src/recent-scores";

test("recent PDFs come first in opening order; remaining scores are alphabetical", () => {
  const scores = ["Z.pdf", "B.pdf", "A.pdf", "Folder/C.pdf"].map(path => ({path}));
  const ordered = orderScores(scores, ["Folder/C.pdf", "Missing.pdf", "Z.pdf"]);
  assert.deepEqual(ordered.map(file => file.path), ["Folder/C.pdf", "Z.pdf", "A.pdf", "B.pdf"]);
  assert.equal(scores[0]?.path, "Z.pdf");
});

test("history ignores non-PDFs, deduplicates reopened scores and is bounded", () => {
  assert.deepEqual(normalizeRecentScores(["B.pdf", "A.PDF", "B.pdf", "Note.md", null]), ["B.pdf", "A.PDF"]);
  assert.equal(normalizeRecentScores(Array.from({length: 150}, (_, i) => i + ".pdf")).length, 100);
});
