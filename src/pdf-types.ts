export interface PdfViewport {
  width: number;
  height: number;
  convertToPdfPoint?(x: number, y: number): number[];
  convertToViewportPoint?(x: number, y: number): number[];
}

export interface PdfRenderTask {
  promise: Promise<void>;
  cancel?: () => void;
}

export interface PdfPage {
  getViewport(options: {scale: number}): PdfViewport;
  render(options: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewport;
  }): PdfRenderTask;
  cleanup?: () => void;
}

export interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  destroy(): Promise<void>;
}

export interface PdfJs {
  getDocument(options: {data: ArrayBuffer}): {promise: Promise<PdfDocument>};
}
