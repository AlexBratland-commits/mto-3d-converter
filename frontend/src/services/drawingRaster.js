/* ================================================================
   [FASE 3b] F1: rendering i utsnitt. En hel A1 på 2200 px gir ~66 DPI og
   uleselige måltall. Her rendres hvert utsnitt for seg, så modellen får
   samme skarphet på målene som et menneske som zoomer inn.
   ================================================================ */

const TILE_PX = 2600;      // lengste side per utsnitt
const MAX_SCALE = 6;       // 432 DPI – mer gir ikke mer informasjon
const FULL = { x: 0, y: 0, w: 1, h: 1 };

// Felles oppsett for ISOGEN-ark og eldre skjema: MTO i høyre tredjedel, tittelfelt nederst.
// Utsnittene overlapper, så ingen tekst deles i to.
export const REGIONS = {
  mto: [
    { label: "UTSNITT: materialliste, øvre del", x: 0.655, y: 0, w: 0.345, h: 0.45 },
    { label: "UTSNITT: materialliste, midtre del", x: 0.655, y: 0.38, w: 0.345, h: 0.4 },
    // [FASE 5-FIKS] Ett bredt utsnitt ga ~157 DPI, for grovt for liten tekst.
    { label: "UTSNITT: tittelfelt, venstre del", x: 0, y: 0.78, w: 0.44, h: 0.22 },
    { label: "UTSNITT: tittelfelt, midtre del", x: 0.38, y: 0.78, w: 0.36, h: 0.22 },
    { label: "UTSNITT: tittelfelt, høyre del", x: 0.66, y: 0.76, w: 0.34, h: 0.24 },
  ],
  // [FASE 5-FIKS] Hele listen i ett utsnitt til OCR, så hver rad blir én linje.
  ocr: { x: 0.655, y: 0, w: 0.345, h: 0.8 },
  drawing: [
    { label: "OVERSIKT: hele tegneflaten", x: 0, y: 0, w: 0.7, h: 0.86 },
    { label: "ZOOM av samme tegning: øvre venstre", x: 0, y: 0, w: 0.39, h: 0.47 },
    { label: "ZOOM av samme tegning: øvre høyre", x: 0.31, y: 0, w: 0.39, h: 0.47 },
    { label: "ZOOM av samme tegning: nedre venstre", x: 0, y: 0.39, w: 0.39, h: 0.47 },
    { label: "ZOOM av samme tegning: nedre høyre", x: 0.31, y: 0.39, w: 0.39, h: 0.47 },
  ],
};

function newCanvas(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

/** source: { page } (pdf.js) eller { bitmap } (ImageBitmap). region i brøkdeler av arket. */
export async function renderRegion(source, region = FULL, maxPx = TILE_PX) {
  if (source.bitmap) {
    const { width, height } = source.bitmap;
    const sw = width * region.w, sh = height * region.h;
    const scale = Math.min(maxPx / Math.max(sw, sh), 2); // moderat oppskalering av små skann
    const { canvas, ctx } = newCanvas(sw * scale, sh * scale);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source.bitmap, width * region.x, height * region.y, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  const base = source.page.getViewport({ scale: 1 });
  const scale = Math.min(MAX_SCALE, maxPx / Math.max(base.width * region.w, base.height * region.h));
  const viewport = source.page.getViewport({ scale, offsetX: -base.width * region.x * scale, offsetY: -base.height * region.y * scale });
  const { canvas, ctx } = newCanvas(base.width * region.w * scale, base.height * region.h * scale);
  await source.page.render({ canvasContext: ctx, canvas, viewport }).promise;
  return canvas;
}

// [FASE 5-FIKS] Andel piksler som ikke er hvite. Et ark uten blekk er lest feil og skal ikke til AI.
const MIN_INK = 0.0003; // [FASE 8-FIKS] 8a: en tynn blyantskisse har under 0,002. En blank side har ingenting.
export function inkShare({ data }) {
  let ink = 0;
  // [FASE 8-FIKS] 8a: svak blyant er lysere enn 600, men tydelig mørkere enn arket rundt.
  let paper = 0;
  for (let i = 0; i < data.length; i += 4) paper = Math.max(paper, data[i] + data[i + 1] + data[i + 2]);
  const limit = Math.max(600, paper - 75);
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < limit) ink++;
  return data.length ? ink / (data.length / 4) : 0;
}

export async function renderRegions(source, regions) {
  const out = [];
  let ink = 0;
  for (const region of regions) {
    const canvas = await renderRegion(source, region);
    ink = Math.max(ink, inkShare(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height)));
    out.push({ label: region.label || "", dataUrl: canvas.toDataURL("image/png") });
    canvas.width = canvas.height = 0; // frigjør minne før neste utsnitt
  }
  if (ink < MIN_INK) throw new Error("Siden ble blank og er ikke sendt til AI. Prøv å laste den opp som bilde (PNG eller JPG).");
  return out;
}

export async function renderThumbnail(source, maxPx = 420) {
  return (await renderRegion(source, FULL, maxPx)).toDataURL("image/jpeg", 0.8);
}
