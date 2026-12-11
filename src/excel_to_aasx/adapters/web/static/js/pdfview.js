// Draws the built PDF page by page with pdf.js instead of the browser's viewer: Safari on
// iPhone and iPad shows only the first page of a PDF in a frame.
import { getDocument, GlobalWorkerOptions } from "/static/vendor/pdf.mjs";

GlobalWorkerOptions.workerSrc = "/static/vendor/pdf.worker.mjs";

// A canvas per page at screen resolution runs a phone out of memory on long documents:
// pages are drawn when they come within a screen of view and cleared when they leave.
const MAX_PIXEL_RATIO = 2;

export function createPdfView(container) {
  const pages = new Map();
  const tasks = new Map();
  let loading = null;
  let scrollTop = 0;
  const observer = new IntersectionObserver(
    (entries) => entries.forEach((e) => (e.isIntersecting ? draw(e.target) : clear(e.target))),
    { root: container, rootMargin: "100% 0px" },
  );
  container.addEventListener("scroll", () => { scrollTop = container.scrollTop; }, { passive: true });

  function draw(box) {
    if (tasks.has(box)) return;
    const page = pages.get(box);
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    const viewport = page.getViewport({ scale: (box.clientWidth / page.getViewport({ scale: 1 }).width) * ratio });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    box.replaceChildren(canvas);
    const task = page.render({ canvas, viewport });
    task.promise.catch(() => {});
    tasks.set(box, task);
  }

  function clear(box) {
    tasks.get(box)?.cancel();
    tasks.delete(box);
    const canvas = box.firstChild;
    if (!canvas) return;
    canvas.width = canvas.height = 0;  // Safari frees canvas memory only when resized
    canvas.remove();
  }

  // Replaces the shown PDF; the scroll position stays, so a rebuild keeps the reader's place.
  async function show(url) {
    const keep = scrollTop;
    observer.disconnect();
    pages.forEach((_, box) => clear(box));
    pages.clear();
    loading?.destroy();
    loading = getDocument({ url, isEvalSupported: false, useWasm: false, enableXfa: false });
    const pdf = await loading.promise;
    const boxes = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const box = document.createElement("div");
      box.className = "pdf-page";
      const { width, height } = page.getViewport({ scale: 1 });
      box.style.aspectRatio = `${width} / ${height}`;
      pages.set(box, page);
      boxes.push(box);
    }
    container.replaceChildren(...boxes);
    container.scrollTop = keep;
    boxes.forEach((box) => observer.observe(box));
  }

  return { show };
}
