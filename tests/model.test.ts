import assert from "node:assert/strict";
import test from "node:test";
import {
  createAnnotationDocument,
  parseAnnotationDocument,
  rewriteAnnotationSourcePath,
  serializeAnnotationDocument,
  SourceFingerprintMismatchError,
  SourceIdentity,
  sidecarPath
} from "../src/model";

function source(path: string, fingerprint = "sha256-partial:test"): SourceIdentity {
  return {path, fingerprint, size: 1234};
}

test("sidecarPath keeps annotations beside the score", () => {
  assert.equal(sidecarPath("Scores/Requiem.pdf"), "Scores/Requiem.betterscore.json");
  assert.equal(sidecarPath("Score.PDF"), "Score.betterscore.json");
});

test("sidecars serialize compact tuple points and round-trip", () => {
  const document = createAnnotationDocument(source("Score.pdf"));
  document.pages["1"] = {
    strokes: [
      {
        id: "compact",
        tool: "highlighter",
        color: "#ffd60a",
        opacity: 0.2,
        width: 0.022,
        points: Array.from({length: 500}, (_, index) => ({
          x: index / 500,
          y: 0.5,
          pressure: 0.5
        }))
      }
    ],
    texts: []
  };
  const serialized = serializeAnnotationDocument(document, "2026-01-01T00:00:00.000Z");
  assert.equal(serialized.includes("\n"), false);
  assert.equal(serialized.includes('"x"'), false);
  assert.ok(serialized.length < 500);
  const parsed = parseAnnotationDocument(serialized, source("Score.pdf"));
  assert.ok((parsed.pages["1"]?.strokes[0]?.points.length ?? 0) <= 3);
});

test("annotation documents round-trip", () => {
  const document = createAnnotationDocument(source("Scores/Requiem.pdf"));
  document.pages["1"] = {
    strokes: [
      {
        id: "stroke-1",
        tool: "pen",
        color: "#e53935",
        opacity: 0.92,
        width: 0.0045,
        points: [{x: 0.2, y: 0.3, pressure: 0.5}]
      }
    ],
    texts: [
      {
        id: "text-1",
        x: 0.4,
        y: 0.5,
        text: "Watch the conductor",
        color: "#e53935",
        fontSize: 0.025
      }
    ]
  };
  assert.deepEqual(
    parseAnnotationDocument(JSON.stringify(document), source("Scores/Requiem.pdf")),
    document
  );
});

test("strokes without opacity receive a tool-appropriate default", () => {
  const document = createAnnotationDocument(source("Score.pdf"));
  const legacy = {
    ...document,
    pages: {
      "1": {
        strokes: [
          {
            id: "old-highlighter",
            tool: "highlighter",
            color: "#ffd60a",
            width: 0.018,
            points: [{x: 0.1, y: 0.2, pressure: 0.5}]
          }
        ]
      }
    }
  };
  const parsed = parseAnnotationDocument(JSON.stringify(legacy), source("Score.pdf"));
  assert.equal(parsed.pages["1"]?.strokes[0]?.opacity, 0.2);
  assert.equal(parsed.version, 7);
});

test("version 1 highlighters migrate away from the dark segmented opacity", () => {
  const legacy = {
    version: 1,
    source: "Score.pdf",
    updatedAt: new Date(0).toISOString(),
    pages: {
      "1": {
        strokes: [
          {
            id: "v1-highlighter",
            tool: "highlighter",
            color: "#ffd60a",
            opacity: 0.35,
            width: 0.022,
            points: [
              {x: 0.1, y: 0.2, pressure: 0.5},
              {x: 0.3, y: 0.2, pressure: 0.5}
            ]
          }
        ]
      }
    }
  };
  const parsed = parseAnnotationDocument(JSON.stringify(legacy), source("Score.pdf"));
  assert.equal(parsed.pages["1"]?.strokes[0]?.opacity, 0.2);
  assert.equal(parsed.version, 7);
});

test("a sidecar cannot silently attach to different PDF content", () => {
  const document = createAnnotationDocument(source("Score.pdf", "sha256-partial:first"));
  assert.throws(
    () => parseAnnotationDocument(
      JSON.stringify(document),
      source("Score.pdf", "sha256-partial:second")
    ),
    SourceFingerprintMismatchError
  );
});

test("a matching fingerprint self-heals a stale source path", () => {
  const document = createAnnotationDocument(source("Old/Score.pdf"));
  const expected = source("New/Score.pdf");
  const parsed = parseAnnotationDocument(JSON.stringify(document), expected);
  assert.deepEqual(parsed.source, expected);
});

test("legacy sidecars still require their original path", () => {
  const legacy = {
    version: 4,
    source: "Old/Score.pdf",
    updatedAt: new Date(0).toISOString(),
    pages: {}
  };
  assert.throws(
    () => parseAnnotationDocument(JSON.stringify(legacy), source("New/Score.pdf")),
    /does not match/
  );
});

test("source paths can be rewritten without changing annotations", () => {
  const document = createAnnotationDocument(source("Old/Score.pdf"));
  document.pages["1"] = {strokes: [], texts: []};
  const rewritten = rewriteAnnotationSourcePath(
    serializeAnnotationDocument(document),
    "New/Score.pdf"
  );
  const parsed = parseAnnotationDocument(rewritten, source("New/Score.pdf"));
  assert.equal(parsed.source.path, "New/Score.pdf");
  assert.deepEqual(parsed.pages["1"], {strokes: [], texts: []});
});

test("version 5 sidecars migrate to document spread settings", () => {
  const legacy = {
    version: 5,
    source: source("Score.pdf"),
    updatedAt: new Date(0).toISOString(),
    pages: {}
  };
  const parsed = parseAnnotationDocument(JSON.stringify(legacy), source("Score.pdf"));
  assert.equal(parsed.version, 7);
  assert.deepEqual(parsed.settings, {spreadOffset: 0});
});

test("spread offset round-trips as a document property", () => {
  const document = createAnnotationDocument(source("Score.pdf"));
  document.settings.spreadOffset = 1;
  const parsed = parseAnnotationDocument(
    serializeAnnotationDocument(document),
    source("Score.pdf")
  );
  assert.equal(parsed.settings.spreadOffset, 1);
});

test("named page bookmarks round-trip with annotations and follow a score rename", () => {
  const original = source("Scores/Original.pdf");
  const moved = source("Concert/Renamed.pdf");
  const document = createAnnotationDocument(original);
  document.settings.spreadOffset = 1;
  document.pages["3"] = {strokes: [], texts: []};
  document.bookmarks = [
    {id: "first", label: "Rehearsal A", page: 3},
    {id: "second", label: "Repeat", page: 3}
  ];
  const serialized = serializeAnnotationDocument(document);
  assert.equal(JSON.parse(serialized).version, 7);
  const parsed = parseAnnotationDocument(rewriteAnnotationSourcePath(serialized, moved.path), moved);
  assert.deepEqual(parsed.bookmarks, document.bookmarks);
  assert.deepEqual(parsed.pages, document.pages);
  assert.deepEqual(parsed.settings, document.settings);
  assert.deepEqual(createAnnotationDocument(source("Another.pdf")).bookmarks, []);
});

test("scores without bookmarks retain a v6 sidecar", () => {
  const identity = source("Score.pdf");
  const raw = serializeAnnotationDocument(createAnnotationDocument(identity));
  assert.equal(JSON.parse(raw).version, 6);
  assert.equal("bookmarks" in JSON.parse(raw), false);
  assert.deepEqual(parseAnnotationDocument(raw, identity).bookmarks, []);
});

test("invalid bookmark entries do not prevent valid bookmarks from loading", () => {
  const identity = source("Score.pdf");
  const raw = JSON.stringify({
    version: 7, source: identity, pages: {}, bookmarks: [
      {id: "one", label: "  Intro  ", page: 1},
      {id: "one", label: "Duplicate", page: 2},
      {id: "two", label: "Invalid page", page: 0},
      {id: "three", label: "Fraction", page: 1.5},
      {id: "four", label: " ", page: 2}
    ]
  });
  assert.deepEqual(parseAnnotationDocument(raw, identity).bookmarks, [{id: "one", label: "Intro", page: 1}]);
});
