// Binary plist generated with Python plistlib from synthetic page metadata.
import {strict as assert} from "node:assert";
import {test} from "node:test";
import {parseImportedCrop, readPageMetadata, validRotation, validateImportedText} from "../src/4sb-page-metadata";
const encoded = "YnBsaXN0MDDUAQIDBAUGBxpvEBUATABvAG4AZwB1AOkALgBwAGQAZgB8ADAAfAByAG8AdABhAHQAaQBvAG5vEBUATABvAG4AZwB1AOkALgBwAGQAZgB8ADIAfAByAG8AdABhAHQAaQBvAG5vEBwATABvAG4AZwB1AOkALgBwAGQAZgB8ADIAfAB0AGUAeAB0AEEAbgBuAG8AdABhAHQAaQBvAG4Ac1lVbnJlbGF0ZWQjP564UeuFHrgjv5R64UeuFHuiCBfXCQoLDA0ODxAREhMUFRZZZm9udENvbG9yWGZvbnRTaXplXGxheWVyVmlzaWJsZVhvcmlnaW4ueFhvcmlnaW4ueVZzaXplLnhUdGV4dFVCbGFjayNAMAAAAAAAAAkjP9MzMzMzMzMjP7mZmZmZmZojQGgAAAAAAABrAFIA6QBwAOkAdABlAHoAIAA8AGIAPtcJCgsMDQ4PEBEYExQVGQhWaGlkZGVuRmlnbm9yZQAIABEAPgBrAKYAsAC5AMIAxQDUAN4A5wD0AP0BBgENARIBGAEhASIBKwE0AT0BVAFjAWQBawAAAAAAAAIBAAAAAAAAABsAAAAAAAAAAAAAAAAAAAFy";
function fixture(): ArrayBuffer { return Uint8Array.from(Buffer.from(encoded, "base64")).buffer; }

test("projects visible plain text and a signed page rotation for the exact source PDF", () => {
  const {scores, skipped} = readPageMetadata(fixture());
  assert.equal(skipped, 1);
  assert.equal(scores.size, 1);
  const pages = scores.get("Longué.pdf");
  assert.equal(pages?.size, 1);
  assert.deepEqual(pages?.get(2), {
    rotation: -0.02,
    text: [{text: "Répétez <b>", x: 0.3, y: 0.1, size: 16 / 768, width: 0.25, color: "black", bold: false}],
  });
});

test("rejects a truncated or malformed plist and unsafe descriptor values", () => {
  assert.throws(() => readPageMetadata(fixture().slice(0, -5)), /Invalid/);
  const corrupt = fixture();
  new Uint8Array(corrupt)[corrupt.byteLength - 26] = 0;
  assert.throws(() => readPageMetadata(corrupt), /Invalid/);
  assert.equal(validRotation(Infinity), false);
  assert.equal(validateImportedText({text: "x", x: 0, y: 0, size: 0.04, width: 0.2, color: "url(a)", bold: false}), false);
});

test("recognizes proportional portrait crop rects, rejecting unsupported shapes", () => {
  assert.deepEqual(parseImportedCrop("{{-2, -2}, {760, 994}}"), {x: -2, y: -2, width: 760, height: 994});
  assert.equal(parseImportedCrop("{{0, 0}, {768, 600}}"), undefined);
  assert.equal(parseImportedCrop("{{0, 0}, {1, 1}}"), undefined);
});