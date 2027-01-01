import { REGIONS, renderRegion } from "./drawingRaster.js";

/* ================================================================
   [FASE 8-FIKS] 8a: Hvor på arket tegningen og listen står. Utsnittene er laget for ISOGEN-ark.
   Her undersøkes siden først, så deler utenfor den vanlige flaten ikke forsvinner før AI ser dem.
   ================================================================ */

const LOOK_PX = 1600, EDGE = 0.015;             // grov oppløsning, og rammen ytterst som ikke teller
const SHORT = 0.05, LONG = 0.1, MAX_GAP = 3;     // lengden på en skrå strek, som andel av arkets bredde
const TABLE_LINE = 0.45, TABLE_FROM = 0.5;       // loddrett tabellinje: hvor lang, og hvor langt til venstre den kan stå
const IN_TABLE = 0.76;                           // streker godt inne der listen pleier å stå. Litt over kanten er vanlig.
const NEAR = 0.01;                               // så nær kanten kan måltallet være utenfor
const TILE = { w: 0.39, h: 0.47 }, [AREA] = REGIONS.drawing;

/** Terskel for blekk i samme bilde. Svak blyant på hvitt ark er også blekk. */
export function inkLimit(data) {
  const bins = new Uint32Array(766);
  for (let i = 0; i < data.length; i += 4) bins[data[i] + data[i + 1] + data[i + 2]] += 1;
  let left = data.length / 8, paper = 765; // medianen er papiret
  while (paper > 0 && (left -= bins[paper]) > 0) paper -= 1;
  return Math.max(Math.min(600, paper - 60), paper - 90);
}

function maskOf({ data, width, height }) {
  const limit = inkLimit(data), mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) if (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < limit) mask[i] = 1;
  return mask;
}

/** Skrå streker (26–34°) på arket, med lengde, midtpunkt og ytterpunkter. Tekst og tabellinjer gir ingen så lange. */
function slantedLines(mask, width, height) {
  const x0 = Math.round(EDGE * width), x1 = width - x0, y0 = Math.round(EDGE * height), y1 = height - y0, min = SHORT * width, found = [];
  const ink = (x, y) => mask[y * width + x] || (y > 0 && mask[(y - 1) * width + x]) || (y + 1 < height && mask[(y + 1) * width + x]);
  for (let deg = 26; deg <= 34; deg += 1) for (const sign of [1, -1]) {
    const slope = sign * Math.tan((deg * Math.PI) / 180), rise = Math.ceil(Math.abs(slope) * (x1 - x0));
    for (let c = y0 - (sign > 0 ? rise : 0); c < y1 + (sign > 0 ? 0 : rise); c += 1) {
      let from = -1, last = -1;
      const close = () => { const n = (last - from) / Math.cos(Math.atan(slope)); if (from >= 0 && n >= min) { const x = (from + last) / 2, y = (at) => c + slope * (at - x0); found.push({ n, x, y: y(x), right: last / width, bottom: Math.max(y(from), y(last)) / height }); } from = -1; };
      for (let x = x0; x < x1; x += 1) {
        const y = Math.round(c + slope * (x - x0));
        if (y < y0 || y >= y1 || !ink(x, y)) { if (from >= 0 && x - last > MAX_GAP) close(); continue; }
        if (from < 0) from = x;
        last = x;
      }
      close();
    }
  }
  // Samme strek treffes av flere vinkler og naborader. Den lengste beholdes.
  const lines = [];
  found.sort((a, b) => b.n - a.n).forEach((l) => { if (!lines.some((k) => Math.hypot(k.x - l.x, k.y - l.y) < 0.02 * width)) lines.push(l); });
  return lines;
}
const isDrawing = (lines, width) => lines.length >= 2 || lines.some((l) => l.n >= LONG * width);

/** Den lengste tabellinjen til venstre for det vanlige utsnittet, som andel av bredden, eller null. */
function tableEdge(mask, width, height, normal) {
  for (let x = Math.round(TABLE_FROM * width); x < (normal - 0.005) * width; x += 1) {
    let run = 0, gap = 0;
    for (let y = 0; y < height; y += 1) {
      if (mask[y * width + x] || mask[y * width + x + 1]) { run += gap + 1; gap = 0; if (run >= TABLE_LINE * height) return x / width; } else if (run && (gap += 1) > MAX_GAP) { run = 0; gap = 0; }
    }
  }
  return null;
}

const AUTO = { area: { w: AREA.w, h: AREA.h }, listAnywhere: false, tableX: null };
export const WHOLE_SHEET = { area: { w: 1, h: 1 }, listAnywhere: true, tableX: null };

/** image: ImageData for hele arket. */
export function findLayout({ data, width, height }) {
  const mask = maskOf({ data, width, height }), lines = slantedLines(mask, width, height), any = (test) => isDrawing(lines.filter(test), width);
  // Hele streken teller, også når bare en bit av den stikker over kanten. Måltallet står gjerne ved den biten.
  if (any((l) => l.x > IN_TABLE * width && l.y < 0.45 * height)) return WHOLE_SHEET;
  return { area: { w: any((l) => l.right > AREA.w - NEAR) ? 1 : AREA.w, h: any((l) => l.bottom > AREA.h - NEAR) ? 1 : AREA.h }, listAnywhere: false, tableX: tableEdge(mask, width, height, REGIONS.ocr.x) };
}

/** Undersøker siden. Kan den ikke tegnes opp, brukes de vanlige utsnittene. */
export async function readLayout(source, whole = false) {
  if (whole) return WHOLE_SHEET;
  try {
    const canvas = await renderRegion(source, undefined, LOOK_PX);
    const layout = findLayout(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height));
    canvas.width = canvas.height = 0;
    return layout;
  } catch (err) { console.warn("Siden kunne ikke undersøkes, bruker vanlige utsnitt:", err); return AUTO; }
}

export const isExtended = ({ area }) => area.w !== AREA.w || area.h !== AREA.h;
const spread = (size, tile, n) => Array.from({ length: n }, (_, i) => Math.round(((size - tile) * i * 1e4) / (n - 1)) / 1e4);
/** Oversikt og nærbilder av tegneflaten. Nærbildene er like store som før, så et større ark gir flere. */
export function drawingRegions({ area }) {
  if (!isExtended({ area })) return REGIONS.drawing;
  const xs = spread(area.w, TILE.w, area.w > AREA.w ? 3 : 2), ys = spread(area.h, area.h > AREA.h ? 0.55 : TILE.h, 2), side = xs.length === 3 ? ["venstre", "midt på", "høyre"] : ["venstre", "høyre"];
  return [{ ...AREA, ...area }, ...ys.flatMap((y, r) => xs.map((x, k) => ({ label: `ZOOM av samme tegning: ${r ? "nedre" : "øvre"} ${side[k]}`, x, y, w: TILE.w, h: area.h > AREA.h ? 0.55 : TILE.h })))];
}

/** Utsnitt til materialliste og tittelfelt. `ocr` er null når det ikke er kjent hvor listen står. */
export function listRegions({ listAnywhere, tableX }) {
  if (listAnywhere) return { mto: [0, 0.45].flatMap((y) => [0, 0.45].map((x) => ({ label: `UTSNITT av arket: ${y ? "nedre" : "øvre"} ${x ? "høyre" : "venstre"}`, x, y, w: 0.55, h: 0.55 }))), ocr: null };
  if (tableX === null) return { mto: REGIONS.mto, ocr: REGIONS.ocr };
  const wide = (r) => ({ ...r, x: Math.max(0, tableX - 0.01), w: 1 - Math.max(0, tableX - 0.01) });
  return { mto: [...REGIONS.mto.slice(0, 2).map(wide), ...REGIONS.mto.slice(2)], ocr: wide(REGIONS.ocr) };
}
