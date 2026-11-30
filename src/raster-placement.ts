// Experimental forScore reference fit, not used by production import.
// PDF.js owns both the forward and inverse PDF page transforms.
type Point = readonly [number, number];

export interface ReferenceViewport {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
}

export interface PdfRasterPlacement {
  origin: Point;
  right: Point;
  bottom: Point;
}

export function referencePageRect(
  canvasWidth: number, canvasHeight: number, pageWidth: number, pageHeight: number,
) {
  if (![canvasWidth, canvasHeight, pageWidth, pageHeight].every(n => Number.isFinite(n) && n > 0)) {
    throw new Error("Expected positive finite raster and viewport dimensions");
  }
  const scale = Math.min(canvasWidth / pageWidth, canvasHeight / pageHeight);
  const width = pageWidth * scale;
  const height = pageHeight * scale;
  return { x: (canvasWidth - width) / 2, y: 0, width, height };
}

/** The three points are the full PNG's top-left, top-right and bottom-left in PDF space. */
export function referenceRasterPlacement(
  viewport: ReferenceViewport, canvasWidth: number, canvasHeight: number,
): PdfRasterPlacement {
  const rect = referencePageRect(canvasWidth, canvasHeight, viewport.width, viewport.height);
  const pdf = (x: number, y: number): Point => {
    const p = viewport.convertToPdfPoint(
      (x - rect.x) / rect.width * viewport.width,
      (y - rect.y) / rect.height * viewport.height,
    );
    const [px, py] = p;
    if (px === undefined || py === undefined || !Number.isFinite(px) || !Number.isFinite(py)) {
      throw new Error("Invalid PDF viewport inverse");
    }
    return [px, py];
  };
  return { origin: pdf(0, 0), right: pdf(canvasWidth, 0), bottom: pdf(0, canvasHeight) };
}

/** Crop is expressed in the annotation canvas, not PDF points. Keep the ink
 * stationary and adjust the PDF underneath, including on height-fit pages. */
export function referenceCropTransform(
  pageWidth: number, pageHeight: number, crop: {x: number; y: number; width: number},
) {
  const canvasWidth = 768;
  const fitted = referencePageRect(canvasWidth, 1004, pageWidth, pageHeight);
  const scale = canvasWidth / crop.width;
  const units = pageWidth / fitted.width;
  return {
    scale,
    x: -crop.x * scale * units + (scale - 1) * pageWidth / 2,
    y: -crop.y * scale * units + (scale - 1) * pageHeight / 2,
  };
}