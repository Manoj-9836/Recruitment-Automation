import { getDocument, GlobalWorkerOptions, TextLayer, type RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function renderResumePdf(
  file: Blob, host: HTMLElement, signal: AbortSignal, onError: () => void,
) {
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = getDocument({ data });
  const spans: HTMLElement[] = [];
  const cleanups: (() => void)[] = [];
  signal.addEventListener("abort", () => {
    for (const cleanup of cleanups) cleanup();
    host.replaceChildren();
    void task.destroy();
  }, { once: true });

  const pdf = await task.promise;
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    signal.throwIfAborted();
    const viewport = page.getViewport({ scale: 1 });
    const sheet = document.createElement("div");
    sheet.className = "iq-sheet";
    sheet.style.aspectRatio = viewport.width + " / " + viewport.height;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const layer = document.createElement("div");
    layer.className = "iq-text-layer";
    sheet.append(canvas, layer);
    host.append(sheet);

    const resize = new ResizeObserver(([entry]) => {
      const scale = entry.contentRect.width * viewport.userUnit / viewport.width;
      layer.style.setProperty("--total-scale-factor", String(scale));
    });
    resize.observe(sheet);

    // Index every page for hover, but only allocate large canvases near the viewport.
    let drawing: RenderTask | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (signal.aborted) return;
      if (!entry.isIntersecting) {
        drawing?.cancel();
        drawing = undefined;
        canvas.width = canvas.height = 0;
        return;
      }
      const scale = 2100 / Math.max(viewport.width, viewport.height);
      const raster = page.getViewport({ scale });
      canvas.width = Math.ceil(raster.width);
      canvas.height = Math.ceil(raster.height);
      const render = page.render({ canvas, viewport: raster });
      drawing = render;
      render.promise.catch(() => {
        if (!signal.aborted && drawing === render) onError();
      });
    }, { rootMargin: "500px" });
    observer.observe(sheet);

    const textLayer = new TextLayer({ container: layer, viewport, textContentSource: page.streamTextContent() });
    cleanups.push(() => {
      resize.disconnect();
      observer.disconnect();
      drawing?.cancel();
      textLayer.cancel();
    });
    await textLayer.render();
    signal.throwIfAborted();
    for (const span of textLayer.textDivs) {
      if (span.textContent) spans.push(span);
    }
  }
  return spans;
}
