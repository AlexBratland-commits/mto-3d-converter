import test from "node:test";
import assert from "node:assert/strict";
import { drawingRegions, findLayout, listRegions, WHOLE_SHEET } from "../src/services/sheetLayout.js";
import { inkShare, REGIONS } from "../src/services/drawingRaster.js";
import { validateDimensionText } from "../src/services/geometryEngine.js";
import { checkAgainstDimensions, isBetterRun, markChanges, selectRescanItems } from "../src/services/analysis.js";
import { reviewReasons } from "../src/services/marks.js";
import { reconcileReads } from "../src/services/mtoReader.js";
import { validateMTOPlausibility } from "../src/services/parseUtils.js";
import { checkWithOcr } from "../src/services/ocrCheck.js";
import { compareSmallSizes, openFindings } from "../src/services/modelCheck.js";
import { extractDimensions } from "../src/services/pdfTextLayer.js";
import { getTargetedRescanPrompt } from "../src/services/aiPrompts.js";
import { callVision } from "../src/services/aiClient.js";
import { measure } from "./fasit/feilprove.js";

/** Et oppdiktet ark. Streker er [x1, y1, x2, y2] som andel av arket. */
function sheet(lines, { width = 1600, height = 1130, paper = 255, ink = 0 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4).fill(paper);
  lines.forEach(([a, b, c, d]) => {
    const n = Math.ceil(Math.hypot((c - a) * width, (d - b) * height) * 2);
    for (let i = 0; i <= n; i++) for (const t of [0, 1]) { const x = Math.round((a + ((c - a) * i) / n) * width), y = Math.round((b + ((d - b) * i) / n) * height) + t; data.fill(ink, (y * width + x) * 4, (y * width + x) * 4 + 3); }
  });
  return { data, width, height };
}
const iso = (x, y, len, up = 1) => [x, y, x + len * Math.cos(Math.PI / 6), y - up * len * 0.5 * (1600 / 1130)];
const frame = [[0.005, 0.005, 0.995, 0.005], [0.005, 0.995, 0.995, 0.995], [0.005, 0.005, 0.005, 0.995], [0.995, 0.005, 0.995, 0.995]];
const table = (x) => [[x, 0.01, x, 0.75], ...Array.from({ length: 30 }, (_, i) => [x, 0.02 + i * 0.024, 0.99, 0.02 + i * 0.024])];
const normal = [...frame, ...table(0.67), iso(0.1, 0.6, 0.3), iso(0.3, 0.3, 0.2, -1)];

test("Fase 8a: vanlig ark gir samme utsnitt som før", () => {
  const layout = findLayout(sheet(normal));
  assert.equal(drawingRegions(layout), REGIONS.drawing);
  assert.deepEqual([listRegions(layout).mto, listRegions(layout).ocr], [REGIONS.mto, REGIONS.ocr]);
});

test("Fase 8a: streker utenfor tegneflaten tas med", () => {
  const covers = (layout, x, y) => drawingRegions(layout).slice(1).some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  const low = findLayout(sheet([...normal, iso(0.2, 0.98, 0.15), iso(0.4, 0.97, 0.1)]));
  assert.ok(low.area.h === 1 && !low.listAnywhere && covers(low, 0.25, 0.95));
  const crossing = findLayout(sheet([...normal, iso(0.3, 0.9, 0.15)])); // bare starten av streken er utenfor
  assert.ok(crossing.area.h === 1 && covers(crossing, 0.31, 0.95));
  const right = findLayout(sheet([...frame, iso(0.1, 0.6, 0.3), iso(0.78, 0.3, 0.18), iso(0.8, 0.6, 0.15)]));
  assert.ok(right.area.w === 1 && right.listAnywhere && covers(right, 0.9, 0.2));
  assert.equal(listRegions(right).ocr, null);
  for (const x of [0, 0.25, 0.5, 0.75, 1]) for (const y of [0, 0.25, 0.5, 0.75, 1]) assert.ok(covers(WHOLE_SHEET, x, y) && listRegions(WHOLE_SHEET).mto.some((r) => x >= r.x && x <= r.x + r.w + 1e-9 && y >= r.y && y <= r.y + r.h + 1e-9));
});

test("Fase 8a: bred tabell og svak blyant", () => {
  const wide = findLayout(sheet([...frame, ...table(0.56), iso(0.05, 0.6, 0.3)]));
  assert.ok(Math.abs(wide.tableX - 0.56) < 0.01 && listRegions(wide).ocr.x < 0.56);
  const pencil = [...frame, iso(0.1, 0.6, 0.3), iso(0.78, 0.3, 0.18), iso(0.8, 0.6, 0.15)];
  assert.ok(findLayout(sheet(pencil, { ink: 220 })).listAnywhere);
  assert.ok(findLayout(sheet(pencil, { paper: 190, ink: 90 })).listAnywhere); // grått papir
  assert.ok(inkShare(sheet(pencil, { ink: 220 })) > 0.0003);
  assert.equal(inkShare(sheet([], { paper: 250 })), 0);
});

test("Fase 8b: mål uten avskrift, og avskrift uten lengde", () => {
  const [c] = validateDimensionText([{ component: "Pipe", dimension_text: "1430", length_mm: null }]);
  assert.deepEqual([c.length_mm, c._needsReview], [1430, true]);
  assert.equal(validateDimensionText([{ component: "Support", dimension_text: "500", length_mm: null }])[0].length_mm, null);
  const why = (r) => reviewReasons({ component: "Pipe", length_mm: 1437, _unwritten: true, ...r }).join();
  assert.match(why(), /ikke skrevet av/);
  assert.equal(why({ _cutOk: true }) + why({ _onDrawing: true }) + why({ _lengthSource: "coordinates" }), "");
  const { items } = checkAgainstDimensions([{ component: "Pipe", length_mm: 1000, dimension_text: "1000", _suspiciousLength: true }, { component: "Pipe", length_mm: 1010, dimension_text: "1010" }], [1000]);
  assert.equal(reviewReasons(items[0]).length, 0); // rundt tall som står på tegningen
  assert.ok(reviewReasons(items[1]).length > 0);
});

test("Fase 8b: måltall i PDF-teksten beholdes uten kjent liste, bare når tegningen har nok av dem", () => {
  const slanted = (str, i) => ({ str, x: 100 + i * 80, y: 200, w: 20, h: 8, rot: 30, angle: 30, transform: [7, 4, -4, 7, 100 + i * 80, 200] });
  assert.deepEqual(extractDimensions({ items: [], width: 1000 }), []);
  assert.deepEqual(extractDimensions({ items: [slanted("1200", 0)], width: 1000 }), []);
  assert.deepEqual(extractDimensions({ items: ["1200", "85", "640"].map(slanted), width: 1000 }), [85, 640, 1200]);
});

test("Fase 8b: minste størrelse mot listen", () => {
  const part = (size_dn_nps, component = "Reducer") => ({ component, size_dn_nps });
  assert.match(compareSmallSizes([part("DN200xDN40")], [part("DN200xDN100")])[0], /DN200xDN40.*DN200xDN100/);
  assert.deepEqual(compareSmallSizes([part("DN100xDN200"), part("DN200")], [part("DN200xDN100")]), []);
  assert.deepEqual(compareSmallSizes([part("DN200xDN40")], [part("DN200")]), []); // listen sier ikke noe
});

test("Fase 8c: ny gjennomgang", () => {
  const run = (extra) => ({ ends: { notes: [], checked: 1 }, structure: { notes: [], hints: [] }, guessed: [], missing: 0, unplaced: 0, extra, dims: { unmatched: 0 }, json: {}, base: [], result: { continuityIssues: [], components: [] } });
  assert.equal(isBetterRun(run(0), run(2)), false);
  assert.equal(isBetterRun(run(2), run(0)), true);
  const old = { id: "1", component: "Pipe", size_dn_nps: "DN80", direction: "N", length_mm: 500, connects_from: "START" };
  const [turned, same] = markChanges([old, { ...old, id: "2" }], [{ ...old, direction: "E" }, { ...old, id: "2" }]);
  assert.match(turned._reviewReasons[0], /Retningen er endret fra N til E/);
  assert.equal(same._needsReview, undefined);
  const flange = (from) => ({ component: "Flange", size_dn_nps: "DN80", connects_from: from });
  const picked = selectRescanItems([flange("99"), flange("1")], [{ component: "Flange", size: "DN80", missing: 1 }], new Set(["1"]));
  assert.deepEqual(picked.map((c) => c.connects_from), ["1"]);
  assert.match(getTargetedRescanPrompt([{ component: "Flange", size: "DN80", missing: 1 }], [old]), /1: Pipe DN80 N 500 mm, etter START/);
});

test("Fase 8d: to lesninger uten posisjonsnummer", () => {
  const a = { component: "Flange", size_dn_nps: "DN80", quantity: 2, rating: "CL300", schedule: "40", weight_kg: 8 }, b = { ...a, component: "Valve", quantity: 1 };
  assert.ok(reconcileReads([a, b], [{ ...b }, { ...a }]).every((r) => r._doubleRead && !r._needsReview));
  assert.match(reconcileReads([a], [{ ...a, rating: "CL150" }])[0]._reviewReasons.join(), /trykklasse/);
  assert.ok(!reconcileReads([a], [{ ...a, rating: "300LB", schedule: "SCH 40", weight_kg: null }])[0]._needsReview);
  const doubt = { ...a, length_ambiguous: true, _needsReview: true, _reviewReasons: ["Utydelig"] };
  for (const [r] of [reconcileReads([a], [doubt]), reconcileReads([doubt], [a])]) assert.ok(r.length_ambiguous && r._reviewReasons.includes("Utydelig"));
});

test("Fase 8d: advarsel på riktig rad, og OCR av lister med DN", () => {
  const warned = validateMTOPlausibility([{ component: "Pipe", quantity: 1, length_mm: 1200 }, { component: "Pipe", quantity: 1, length_mm: 999999 }]);
  assert.deepEqual(warned.map((w) => w.index), [1]);
  const row = (item_no, component, size, quantity, description, length_mm = null) => ({ item_no, component, size_raw: size, size_dn_nps: size, quantity, length_mm, description });
  const rows = [row("1", "Pipe", "DN150", 1, "PIPE S-40 BE A106 GR.B SMLS", 1410), row("2", "Flange", "DN150", 2, "FLG WN S-40 BE RF 300LB A105"), row("3", "Weldlet", "DN150xDN25", 1, "OLET WOL S-40 BE A105")];
  const text = "1 1410 DN150 PIPE S-40 BE A106 GR.B SMLS 15.90\n2 2 DN150 FLG WN S-40 BE RF 300LB A105 8.00\n3 1 DN150xDN25 OLET WOL S-40 BE A105 0.20";
  assert.equal(checkWithOcr(rows, text).confirmed, 3);
  const wrong = checkWithOcr([rows[0], { ...rows[1], size_raw: "DN200", size_dn_nps: "DN200" }, rows[2]], text).rows[1];
  const front = text.replace(/^(\d) (\d+) (DN\S+)/gm, "$1 $3 $2"); // størrelsen før antallet
  assert.equal(checkWithOcr(rows.map((r) => ({ ...r, description: `${r.size_raw} ${r.description}` })), front).confirmed, 3);
  assert.match(wrong._reviewReasons.join(), /størrelse DN150, AI leser DN200/);
});

test("Fase 8f: modellen finnes ikke lenger", async () => {
  const old = [globalThis.fetch, globalThis.window];
  globalThis.window = { location: { origin: "http://x" } };
  globalThis.fetch = async () => Response.json({ error: { message: "No endpoints found" } }, { status: 404 });
  try { await assert.rejects(callVision({ apiKey: "x", model: "gammel/modell", images: [], prompt: "", retry: false }), /gammel\/modell er ikke tilgjengelig.*Velg en annen/); } finally { [globalThis.fetch, globalThis.window] = old; }
});

test("Fase 8f: feil uten varsel er ikke flere enn sist", async () => {
  const { table, clean } = await measure(), at = (name, kind) => table[name][kind].silent, both = "liste og koordinater";
  const limits = { "Ett siffer feil i et mål": 14, "To mål byttet om": 6, "Ett ben snudd": 6, "Nord lest 90° eller 180° feil": 4, "Gjettet lengde, ikke skrevet av": 0, "AI er selv usikker": 0, "Feil deltype": 0, "Feil mindre størrelse": 0 };
  Object.entries(limits).forEach(([name, max]) => assert.ok(at(name, both) <= max, `${name}: ${at(name, both)}`));
  // Bare to mål byttet om på samme rette strekk blir grønt. Summen er den samme, og det står i meldingen.
  const green = Object.entries(table).flatMap(([name, row]) => Object.values(row).filter((c) => c.green).map((c) => [name, c.green]));
  assert.deepEqual(green, [["To mål byttet om", 1]]);
  assert.ok(Object.values(clean).every((c) => c.flagged <= 12));
});

test("Fase 8e: nedlasting nevner rør som ikke er kontrollert", () => {
  assert.deepEqual(openFindings({ unproven: "2 av 3 rør", reconciliationStatus: "unchecked" }), ["2 av 3 rør"]);
});
