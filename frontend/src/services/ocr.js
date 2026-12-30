import Tesseract from "tesseract.js";

/* [FASE 5-FIKS] OCR i nettleseren. Filene ligger i appen (se vite.config.js), så ingen andre nettsider trengs. */
const here = (path) => new URL(path, window.location.origin).href;
const TIMEOUT_MS = 40000;

/** Teksten i bildet, eller "" når OCR feiler eller bruker for lang tid. Kaster aldri. */
export async function ocrText(image, { columns = false, onProgress = () => {} } = {}) {
  let worker = null, timer, done = false;
  const read = (async () => {
    worker = await Tesseract.createWorker("eng", 1, {
      workerPath: here("/ocr/worker.min.js"), corePath: here("/ocr"), langPath: here("/ocr"), workerBlobURL: false,
      logger: (m) => { if (!done && m.status === "recognizing text") onProgress(`OCR ${Math.round(m.progress * 100)} %`); },
      errorHandler: () => {},
    });
    // Modus 6: én tekstblokk linje for linje. Ellers leses kolonnene hver for seg.
    if (columns) await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
    return done ? "" : (await worker.recognize(image)).data.text;
  })().catch((err) => { console.warn("OCR feilet, fortsetter uten:", err); return ""; });
  const text = await Promise.race([read, new Promise((resolve) => { timer = setTimeout(() => resolve(""), TIMEOUT_MS); })]);
  done = true;
  clearTimeout(timer);
  if (worker) worker.terminate().catch(() => {}); else read.then(() => worker?.terminate().catch(() => {}));
  return text || "";
}
