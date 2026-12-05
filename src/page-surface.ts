import type {PdfPage, PdfRenderTask, PdfViewport} from "./pdf-types";
import type {StrokePoint} from "./model";
import {referenceCropTransform, referenceRasterPlacement} from "./raster-placement";
import type {PdfRasterPlacement} from "./raster-placement";

import type {ImportedPage} from "./4sb-page-metadata";

export interface PageSurfacePointerHandlers {
  onPointerDown: (surface: PageSurface, event: PointerEvent) => void;
  onPointerMove: (surface: PageSurface, event: PointerEvent) => void;
  onPointerEnd: (surface: PageSurface, event: PointerEvent) => void;
  onSurfaceDestroy?: (surface: PageSurface) => void;
  importedPage?: (pageNumber: number) => ImportedPage | undefined;
  rasterUrl?: (pageNumber: number) => string | undefined;
  onRasterError?: (pageNumber: number) => void;
}

export interface PageSurfaceGeometry {
  cssViewport: PdfViewport;
  renderViewport: PdfViewport;
  pixelRatio: number;
}

export class PageSurface {
  readonly overlay: HTMLCanvasElement;
  readonly annotationContext: CanvasRenderingContext2D;
  private pdfCanvas: HTMLCanvasElement;
  private pendingCanvas: HTMLCanvasElement | null = null;
  private renderPromise: Promise<void> | null = null;
  private renderTask: PdfRenderTask | null = null;
  private rendered = false;
  private destroyed = false;
  private raster: HTMLImageElement | null = null;
  private rasterCanvas: HTMLCanvasElement | null = null;
  private readonly importedPage?: ImportedPage;
  private importedText: HTMLElement | null = null;
  private rasterPlacement: PdfRasterPlacement | null = null;

  constructor(
    readonly element: HTMLElement,
    readonly pageNumber: number,
    private readonly page: PdfPage,
    private geometry: PageSurfaceGeometry,
    private readonly pointerHandlers: PageSurfacePointerHandlers
  ) {
    this.element.empty();
    this.element.addClass("is-mounted");
    this.element.style.width = `${this.cssWidth}px`;
    this.element.style.height = `${this.cssHeight}px`;
    this.element.dataset.page = String(pageNumber);

    this.pdfCanvas = this.element.createEl("canvas", {cls: "betterscore-pdf-canvas"});
    this.pdfCanvas.width = 0;
    this.pdfCanvas.height = 0;

    this.overlay = this.element.createEl("canvas", {cls: "betterscore-ink-canvas"});
    const annotationContext = this.overlay.getContext("2d");
    if (!annotationContext) throw new Error("Annotation canvas is not available");
    this.annotationContext = annotationContext;
    this.importedPage = this.pointerHandlers.importedPage?.(pageNumber);
    this.mountImportedText();
    this.sizeCanvases();
    const rasterUrl = this.pointerHandlers.rasterUrl?.(pageNumber);
    if (rasterUrl) {
      const img = this.createDetachedFragment().createEl("img");
      img.onload = () => this.positionRaster();
      img.onerror = () => this.pointerHandlers.onRasterError?.(pageNumber);
      this.raster = img;
      img.src = rasterUrl;
    }

    this.overlay.addEventListener("pointerdown", this.handlePointerDown);
    this.overlay.addEventListener("pointermove", this.handlePointerMove);
    this.overlay.addEventListener("pointerup", this.handlePointerEnd);
    this.overlay.addEventListener("pointercancel", this.handlePointerEnd);
    this.overlay.addEventListener("lostpointercapture", this.handlePointerEnd);
  }

  get cssWidth(): number { return this.geometry.cssViewport.width; }
  get cssHeight(): number { return this.geometry.cssViewport.height; }

  resize(cssScale: number, renderScale: number, pixelRatio: number): boolean {
    const cssViewport = this.page.getViewport({scale: cssScale});
    const renderViewport = this.page.getViewport({scale: renderScale});
    if (this.geometry.pixelRatio === pixelRatio &&
        this.geometry.cssViewport.width === cssViewport.width &&
        this.geometry.cssViewport.height === cssViewport.height &&
        this.geometry.renderViewport.width === renderViewport.width &&
        this.geometry.renderViewport.height === renderViewport.height) return false;
    this.geometry = {cssViewport, renderViewport, pixelRatio};
    this.rendered = false;
    this.renderTask?.cancel?.();
    this.sizeCanvases();
    return true;
  }

  private sizeCanvases(): void {
    const {pixelRatio} = this.geometry;
    for (const canvas of [this.pdfCanvas, this.overlay]) {
      canvas.style.width = `${this.cssWidth}px`;
      canvas.style.height = `${this.cssHeight}px`;
    }
    this.overlay.width = Math.ceil(this.cssWidth * pixelRatio);
    this.overlay.height = Math.ceil(this.cssHeight * pixelRatio);
    this.annotationContext.scale(pixelRatio, pixelRatio);
    if (this.importedText) this.importedText.style.fontSize = this.cssWidth + "px";
    this.positionRaster();
  }

  private createDetachedFragment(): DocumentFragment {
    // Keep off-DOM elements in the page's document, even in a pop-out window.
    return this.element.ownerDocument.adoptNode(createFragment());
  }

  private mountImportedText(): void {
    if (!this.importedPage?.text?.length) return;
    const layer = this.createDetachedFragment().createDiv();
    Object.assign(layer.style, {position: "absolute", inset: "0", pointerEvents: "none"});
    for (const item of this.importedPage.text) {
      const text = layer.createDiv({text: item.text});
      Object.assign(text.style, {
        position: "absolute", left: item.x * 100 + "%", top: item.y * 100 + "%",
        width: item.width * 100 + "%", fontSize: item.size + "em", color: item.color,
        fontWeight: item.bold ? "bold" : "normal", fontFamily: "Helvetica, Arial, sans-serif",
        lineHeight: "1.2", whiteSpace: "pre-wrap", overflowWrap: "anywhere",
      });
    }
    this.overlay.before(layer);
    this.importedText = layer;
  }

  private positionRaster(): void {
    const image = this.raster;
    if (!image?.naturalWidth || !image.naturalHeight) return;
    const viewport = this.geometry.cssViewport;
    const forward = viewport.convertToViewportPoint?.bind(viewport);
    if (!forward) {
      this.pointerHandlers.onRasterError?.(this.pageNumber);
      return;
    }
    if (!this.rasterPlacement) {
      const reference = this.page.getViewport({scale: 1});
      const inverse = reference.convertToPdfPoint?.bind(reference);
      if (!inverse) {
        this.pointerHandlers.onRasterError?.(this.pageNumber);
        return;
      }
      this.rasterPlacement = referenceRasterPlacement({
        width: reference.width, height: reference.height, convertToPdfPoint: inverse,
      }, image.naturalWidth, image.naturalHeight);
    }
    const {origin, right, bottom} = this.rasterPlacement;
    const [x = 0, y = 0] = forward(...origin);
    const [rx = x, ry = y] = forward(...right);
    const [bx = x, by = y] = forward(...bottom);
    // Draw intrinsic PNG pixels into a page-sized backing store. An in-DOM
    // <img> can be resized by theme rules before its transform is applied.
    const canvas = this.rasterCanvas ?? this.createDetachedFragment().createEl("canvas");
    if (!this.rasterCanvas) {
      canvas.className = "betterscore-imported-raster";
      canvas.setAttribute("aria-hidden", "true");
      (this.importedText ?? this.overlay).before(canvas);
      this.rasterCanvas = canvas;
    }
    canvas.width = this.overlay.width;
    canvas.height = this.overlay.height;
    canvas.style.width = `${this.cssWidth}px`;
    canvas.style.height = `${this.cssHeight}px`;
    const context = canvas.getContext("2d");
    if (!context) {
      this.pointerHandlers.onRasterError?.(this.pageNumber);
      return;
    }
    const sx = canvas.width / this.cssWidth;
    const sy = canvas.height / this.cssHeight;
    context.setTransform(
      sx * (rx - x) / image.naturalWidth, sy * (ry - y) / image.naturalWidth,
      sx * (bx - x) / image.naturalHeight, sy * (by - y) / image.naturalHeight,
      sx * x, sy * y,
    );
    context.drawImage(image, 0, 0, image.naturalWidth, image.naturalHeight);
  }

  async renderPdf(): Promise<void> {
    if (this.destroyed || this.rendered) return;
    if (!this.renderPromise) {
      this.renderPromise = this.renderLatestPdf().finally(() => {
        this.renderPromise = null;
      });
    }
    await this.renderPromise;
  }

  private async renderLatestPdf(): Promise<void> {
    while (!this.destroyed && !this.rendered) {
      const geometry = this.geometry;
      // Keep the last good bitmap in the DOM until the sharp replacement is ready.
      const canvas = this.createDetachedFragment().createEl("canvas");
      canvas.className = "betterscore-pdf-canvas";
      // Apply fine rotation to the PDF, beneath screen-oriented annotation layers.
      const rotation = this.importedPage?.rotation ?? 0;
      const crop = this.importedPage?.crop;
      if (crop) {
        const {x, y, scale} = referenceCropTransform(geometry.cssViewport.width, geometry.cssViewport.height, crop);
        canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale}) rotate(${rotation}rad)`;
      } else if (rotation) {
        canvas.style.transform = "rotate(" + rotation + "rad)";
      }
      canvas.width = Math.ceil(geometry.renderViewport.width);
      canvas.height = Math.ceil(geometry.renderViewport.height);
      canvas.style.width = `${geometry.cssViewport.width}px`;
      canvas.style.height = `${geometry.cssViewport.height}px`;
      this.pendingCanvas = canvas;
      try {
        const context = canvas.getContext("2d");
        if (!context) throw new Error("PDF canvas is not available");
        const task = this.page.render({canvasContext: context, viewport: geometry.renderViewport});
        this.renderTask = task;
        await task.promise;
        if (!this.destroyed && this.geometry === geometry) {
          const previous = this.pdfCanvas;
          previous.replaceWith(canvas);
          previous.width = previous.height = 0;
          this.pdfCanvas = canvas;
          this.rendered = true;
        }
      } catch (error) {
        if (!this.destroyed && this.geometry === geometry) throw error;
      } finally {
        if (this.pdfCanvas !== canvas) canvas.width = canvas.height = 0;
        this.pendingCanvas = null;
        this.renderTask = null;
      }
    }
  }

  isPdfRendered(): boolean {
    return this.rendered;
  }

  drawAnnotations(draw: (context: CanvasRenderingContext2D, width: number, height: number) => void): void {
    if (this.destroyed) return;
    this.annotationContext.clearRect(0, 0, this.cssWidth, this.cssHeight);
    draw(this.annotationContext, this.cssWidth, this.cssHeight);
  }

  pointFromEvent(event: PointerEvent): StrokePoint {
    const bounds = this.overlay.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width),
      y: clamp((event.clientY - bounds.top) / bounds.height),
      pressure: event.pressure > 0 ? event.pressure : 0.5
    };
  }

  capturePointer(pointerId: number): void {
    this.overlay.setPointerCapture(pointerId);
  }

  releasePointer(pointerId: number): void {
    if (this.overlay.hasPointerCapture(pointerId)) {
      this.overlay.releasePointerCapture(pointerId);
    }
  }

  destroy(): boolean {
    if (this.destroyed) return false;
    this.destroyed = true;
    this.pointerHandlers.onSurfaceDestroy?.(this);
    const activeTask = this.renderTask;
    activeTask?.cancel?.();
    this.renderTask = null;
    this.overlay.removeEventListener("pointerdown", this.handlePointerDown);
    this.overlay.removeEventListener("pointermove", this.handlePointerMove);
    this.overlay.removeEventListener("pointerup", this.handlePointerEnd);
    this.overlay.removeEventListener("pointercancel", this.handlePointerEnd);
    this.overlay.removeEventListener("lostpointercapture", this.handlePointerEnd);
    // Setting bitmap dimensions to zero releases browser/GPU backing stores.
    this.pdfCanvas.width = 0;
    this.pdfCanvas.height = 0;
    this.overlay.width = 0;
    this.overlay.height = 0;
    this.pdfCanvas.remove();
    if (this.raster) {
      this.raster.onload = this.raster.onerror = null;
      this.raster.removeAttribute("src");
      this.raster.remove();
      this.raster = null;
    }
    if (this.rasterCanvas) {
      this.rasterCanvas.width = this.rasterCanvas.height = 0;
      this.rasterCanvas.remove();
      this.rasterCanvas = null;
    }
    this.importedText?.remove();
    this.importedText = null;
    this.overlay.remove();
    this.element.removeClass("is-mounted");
    if (activeTask) {
      void activeTask.promise.catch(() => undefined).finally(() => this.page.cleanup?.());
    } else {
      this.page.cleanup?.();
    }
    return activeTask !== null;
  }

  getCanvasPixelArea(): number {
    return this.pdfCanvas.width * this.pdfCanvas.height
      + this.overlay.width * this.overlay.height
      + (this.rasterCanvas ? this.rasterCanvas.width * this.rasterCanvas.height : 0)
      + (this.pendingCanvas ? this.pendingCanvas.width * this.pendingCanvas.height : 0);
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.pointerHandlers.onPointerDown(this, event);
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    this.pointerHandlers.onPointerMove(this, event);
  };

  private readonly handlePointerEnd = (event: PointerEvent): void => {
    this.pointerHandlers.onPointerEnd(this, event);
  };
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}
