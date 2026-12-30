import * as pdfjsLib from "pdfjs-dist";
import { readPageContent, readPageDeterministic } from "./pdfTextLayer.js";
import { readPageStrokes } from "./pdfVectors.js";
import { solveIsoRoute } from "./isoRoute.js";
import { pdfOptions } from "./pdfOptions.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

export const isPdfFile = (file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");

const EMPTY = { hasTextLayer: false, mto: null, process: null, dimensions: [], coordinates: [], annotations: [] };

/**
 * [FASE 3a] Leser en fil side for side. source holdes i minnet (rendering ved behov),
 * page er ren data som kan lagres i prosjektet.
 */
export async function readDrawingFile(file, onPage) {
  if (!isPdfFile(file)) {
    const bitmap = await createImageBitmap(file);
    // Et bilde har ingen tekst å klassifisere på. Brukeren har valgt det, så det regnes som iso.
    onPage({ key: `${file.name}#1`, fileName: file.name, pageNum: 1, label: file.name, kind: "PIPING_ISO", isImage: true, ...EMPTY }, { bitmap });
    return;
  }
  const pdf = await pdfjsLib.getDocument(pdfOptions(await file.arrayBuffer())).promise;
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const result = readPageDeterministic(await readPageContent(page, pdfjsLib.Util));
    onPage({
      key: `${file.name}#${n}`, fileName: file.name, pageNum: n, isImage: false,
      label: pdf.numPages > 1 ? `${file.name.replace(/\.pdf$/i, "")}, side ${n}` : file.name.replace(/\.pdf$/i, ""), ...result,
    }, { page });
  }
}

/** [FASE 4] Rørruten fra strekene på siden. Kaster RouteError når den ikke kan beregnes sikkert. */
export async function readDrawingRoute({ page }, mtoRows) {
  const content = await readPageContent(page, pdfjsLib.Util);
  return solveIsoRoute({ ...content, strokes: await readPageStrokes(page, pdfjsLib) }, mtoRows);
}
