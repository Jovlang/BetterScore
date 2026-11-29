import assert from "node:assert/strict";
import { test } from "node:test";
import { referencePageRect, referenceRasterPlacement } from "../src/raster-placement.ts";

const dimensions = [2732, 3572] as const;
const screenScale = .5617;
// Approximate viewport rectangles from the iPad landmark measurements.
const examples = [
  [612, 792, -.57, 47.95, 1535.57, 1987.03],
  [500, 660, 7.39, 48, 1520.25, 2006.76],
  [520, 760, 81.04, 47.99, 1372.55, 2007.30],
  [446, 618, 43.06, 48.49, 1448.82, 2006.55],
] as const;

test("top-aligned contain matches the four measured forScore page rectangles within 2 screen pixels", () => {
  for (const [w, h, x, y, sw, sh] of examples) {
    const p = referencePageRect(...dimensions, w, h);
    for (const delta of [p.x * screenScale - x, p.y * screenScale + 48 - y,
      p.width * screenScale - sw, p.height * screenScale - sh]) {
      assert.ok(Math.abs(delta) < 2, `screen residual: ${delta}`);
    }
  }
});

test("delegates shifted and rotated page placement to the reference viewport inverse", () => {
  // Test double for the fixture's offset CropBox + /Rotate 270 viewport.
  const viewport = {
    width: 446, height: 618,
    convertToPdfPoint(x: number, y: number) { return [660 - y, 500 - x]; },
  };
  const placement = referenceRasterPlacement(viewport, ...dimensions);
  assert.equal(placement.origin[0], 660);
  assert.ok(placement.origin[1] > 500); // canvas starts before the visible page
  assert.ok(placement.right[1] < 54); // canvas ends after the visible page
  assert.ok(Math.abs(placement.bottom[0] - 42) < 1e-8);
});

test("rejects unusable dimensions", () => {
  assert.throws(() => referencePageRect(0, 3572, 612, 792), /positive finite/);
});
