import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRoute, checkAgainstDimensions } from "../src/services/analysis.js";
import { readDimension, validateDimensionText } from "../src/services/geometryEngine.js";
import { getPipeLengthAnomalies } from "../src/services/parseUtils.js";
import { recheck } from "../src/services/modelCheck.js";
import { isKnownPart } from "../src/services/dictionary.js";
import { resolveMarks } from "../src/services/marks.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { withListLengths } from "../src/services/listLengths.js";
import { classifyPage, extractDimensions } from "../src/services/pdfTextLayer.js";

/* [FASE 10-FIKS] Oppdiktede mål. */
const row = (component, dn, mm = null, quantity = 1) => ({ component, size_dn_nps: dn, quantity, length_mm: mm });
const at = (id, x, y, z) => ({ component_id: id, at: id === "1" ? "start" : "end", east: 1000 + x, north: 2000 + y, el: 500 + z });
const chain = (parts) => parts.map(([component, size_dn_nps, direction, length_mm = null, from], i) => ({ id: String(i + 1), connects_from: from || (i ? String(i) : "START"), component, size_dn_nps, direction, length_mm, dimension_text: length_mm ? String(length_mm) : null, confidence: 0.9 }));
async function run(answers, endpoints, lomItems) {
  const queue = Array.isArray(answers[0]) ? [...answers] : [answers];
  const old = [globalThis.fetch, globalThis.window, console.warn];
  globalThis.window = { location: { origin: "http://x" } }; console.warn = () => {};
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ components: queue.length > 1 ? queue.shift() : queue[0], endpoints }) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  try { return await analyzeRoute({ images: [], apiKey: "x", model: "m", lomItems, facts: {} }); } finally { [globalThis.fetch, globalThis.window, console.warn] = old; }
}
const end = (out, id) => { const c = out.components.find((x) => String(x.id) === id); return [c.end_x, c.end_y, c.end_z].map((v) => Math.round(v)); };
const len = (out, id) => out.components.find((c) => String(c.id) === id).length_mm;

// DN100: bend 152 mm inn i strekket. Målene 1630 og 1420 går til ytterkanten av flensene på 24 mm.
const flanged = () => chain([["Flange", "DN100", "E", 24], ["Pipe", "DN100", "E", 1630], ["Bend", "DN100", "E-to-N"], ["Pipe", "DN100", "N", 1420], ["Flange", "DN100", "N", 24]]);
const flangedList = (a = 1452, b = 1242) => [row("Pipe", "DN100", a), row("Pipe", "DN100", b), row("90 Deg Elbow", "DN100"), row("Flange", "DN100", null, 2)];

test("Fase 10a: flenser i endene ligger i målet når kapplengder og koordinater viser det", async () => {
  const out = await run(flanged(), [at("1", 0, 0, 0), at("5", 1630, 1420, 0)], flangedList());
  assert.deepEqual([len(out, "2"), len(out, "4"), end(out, "5")], [1606, 1396, [1630, 1420, 0]]);
  assert.equal(out.components.find((c) => String(c.id) === "2").dimension_text, "1630");
  assert.ok(out.diagnostics.info.some((t) => /har allerede med/.test(t)) && !out.diagnostics.drawingNotes.length);
});

test("Fase 10a: målene står urørt når de stemmer fra før", async () => {
  const out = await run(flanged(), [at("1", 0, 0, 0), at("5", 1654, 1444, 0)], flangedList(1478, 1268));
  assert.deepEqual([len(out, "2"), len(out, "4"), end(out, "5")], [1630, 1420, [1654, 1444, 0]]);
  assert.ok(!out.components.some((c) => c._includes_mm));
});

test("Fase 10a: ett bevis er ikke nok", async () => {
  const noList = await run(flanged(), [at("1", 0, 0, 0), at("5", 1630, 1420, 0)], []);
  const noCoords = await run(flanged(), [], flangedList());
  const otherCuts = await run(flanged(), [at("1", 0, 0, 0), at("5", 1630, 1420, 0)], flangedList(1300, 1100));
  [noList, noCoords, otherCuts].forEach((out) => assert.ok(!out.components.some((c) => c._includes_mm)));
  assert.ok(otherCuts.diagnostics.reconciliationStatus !== "safe");
});

test("Fase 10a: mål til midten av ventilen", async () => {
  // Ventil 200 og to flenser på 24: 124 mm ligger i hvert av målene 1000 og 1200.
  const parts = () => chain([["Pipe", "DN100", "E", 1000], ["Flange", "DN100", "E", 24], ["Valve", "DN100", "E", 200], ["Flange", "DN100", "E", 24], ["Pipe", "DN100", "E", 1200], ["Bend", "DN100", "E-to-UP"], ["Pipe", "DN100", "UP", 900]]);
  const list = [row("Pipe", "DN100", 874), row("Pipe", "DN100", 922), row("Pipe", "DN100", 746), row("90 Deg Elbow", "DN100"), row("Flange", "DN100", null, 2), row("Gate Valve", "DN100")];
  const out = await run(parts(), [at("1", 0, 0, 0), at("7", 2200, 0, 900)], list);
  assert.deepEqual([len(out, "1"), len(out, "5"), end(out, "7")], [876, 1076, [2200, 0, 900]]);
});

test("Fase 10a: overgang og plugg i samme grad", async () => {
  const parts = chain([["Pipe", "DN100", "E", 1000], ["Reducer", "DN100xDN80", "E", 102], ["Pipe", "DN80", "E", 800], ["Cap", "DN80", "E", 30]]);
  const out = await run(parts, [at("1", 0, 0, 0), at("4", 1800, 0, 0)], [row("Pipe", "DN100", 947), row("Pipe", "DN80", 717), row("Reducer", "DN100xDN80"), row("Cap", "DN80")]);
  assert.deepEqual([len(out, "1"), len(out, "3"), end(out, "4")], [949, 719, [1800, 0, 0]]);
});

test("Fase 10a: flere mulige tolkninger endrer ingenting", async () => {
  // Hele flenstykkelsen kan ligge i det ene eller det andre målet, og listen passer med begge.
  const parts = chain([["Flange", "DN100", "E", 24], ["Pipe", "DN100", "E", 1000], ["Flange", "DN100", "E", 24]]);
  const out = await run(parts, [at("1", 0, 0, 0), at("3", 1024, 0, 0)], [row("Pipe", "DN100", 974), row("Flange", "DN100", null, 2)]);
  assert.ok(!out.components.some((c) => c._includes_mm));
});

test("Fase 10a: sveiseåpning som er med i målene", async () => {
  const parts = () => chain([["Pipe", "DN100", "E", 1300], ["Pipe", "DN100", "E", 2], ["Pipe", "DN100", "E", 1100]]);
  const list = [row("Pipe", "DN100", 1299), row("Pipe", "DN100", 1099)];
  const out = await run(parts(), [at("1", 0, 0, 0), at("3", 2400, 0, 0)], list);
  assert.deepEqual([len(out, "1"), len(out, "3"), end(out, "3")], [1299, 1099, [2400, 0, 0]]);
  const fits = await run(parts(), [at("1", 0, 0, 0), at("3", 2402, 0, 0)], list);
  const gasket = await run(parts(), [at("1", 0, 0, 0), at("3", 2400, 0, 0)], [...list, row("Gasket", "DN100")]);
  [fits, gasket].forEach((o) => assert.ok(!o.components.some((c) => c._includes_mm)));
});

test("Fase 10b: mål med desimaler", () => {
  assert.deepEqual([readDimension("1234.567").mm, readDimension("1234,567").mm, readDimension("1.234").mm, readDimension("1,200").mm], [1234.567, 1234.567, 1234, 1200]);
  const [c] = validateDimensionText([{ component: "Pipe", length_mm: 1235, dimension_text: "1234.567" }]);
  assert.ok(!c._needsReview && c.length_mm === 1235);
  const pipe = (length_mm) => ({ component: "Pipe", length_mm });
  assert.equal(checkAgainstDimensions([pipe(1235)], [1234.567]).unmatched, 0);
  assert.equal(checkAgainstDimensions([pipe(1237)], [1234.567]).unmatched, 1);
  assert.equal(checkAgainstDimensions([pipe(1235)], [1234]).unmatched, 1); // hele tall må være like
});

test("Fase 10b: desimaler i materiallisten er mistenkelige til de er bekreftet", () => {
  const r = { component: "Pipe", length_mm: 1132.567 };
  assert.ok(getPipeLengthAnomalies(r));
  assert.equal(getPipeLengthAnomalies({ ...r, _doubleRead: true }), null);
  assert.equal(getPipeLengthAnomalies({ ...r, _ocrKey: "x" }), null);
  assert.ok(getPipeLengthAnomalies({ ...r, _doubleRead: true, _reviewReasons: ["De to lesningene er uenige om lengde: 1132.567 og 1132"] }));
  assert.ok(getPipeLengthAnomalies({ ...r, length_mm: 1.5, _doubleRead: true }));
});

const bare = (parts) => parts.map((c) => (["Flange", "Valve", "Reducer", "Cap"].includes(c.component) ? { ...c, length_mm: null, dimension_text: null } : c));
test("Fase 10d: flenslengden fra listen brukes uten varsel når målet ikke er lest", async () => {
  const list = [row("Pipe", "DN100", 1452), row("Pipe", "DN100", 1242), row("90 Deg Elbow", "DN100"), row("Flange", "DN100", 24), row("Flange", "DN100", 24)];
  const out = await run(bare(flanged()), [at("1", 0, 0, 0), at("5", 1630, 1420, 0)], list);
  assert.deepEqual([len(out, "1"), len(out, "5"), end(out, "5")], [24, 24, [1630, 1420, 0]]);
  assert.ok(!out.components.some((c) => c._reviewReasons?.length));
  assert.ok(out.diagnostics.info.some((x) => /2 deler har lengde fra materiallisten/.test(x)));
});

test("Fase 10d: ventil og plugg med lengde fra listen", async () => {
  const valve = bare(chain([["Pipe", "DN100", "E", 1000], ["Flange", "DN100", "E"], ["Valve", "DN100", "E"], ["Flange", "DN100", "E"], ["Pipe", "DN100", "E", 1200], ["Bend", "DN100", "E-to-UP"], ["Pipe", "DN100", "UP", 900]]));
  const list = [row("Pipe", "DN100", 874), row("Pipe", "DN100", 922), row("Pipe", "DN100", 746), row("90 Deg Elbow", "DN100"), row("Flange", "DN100", 24), row("Flange", "DN100", 24), row("Gate Valve", "DN100", 200)];
  const out = await run(valve, [at("1", 0, 0, 0), at("7", 2200, 0, 900)], list), v = out.components.find((c) => c.component === "Valve");
  assert.deepEqual([v.length_mm, v._lengthSource, v.start_x, v.end_x, end(out, "7")], [200, "MTO", 900, 1100, [2200, 0, 900]]);
  const cap = () => bare(chain([["Pipe", "DN100", "E", 1000], ["Cap", "DN100", "E"]]));
  const proven = await run(cap(), [at("1", 0, 0, 0), at("2", 1000, 0, 0)], [row("Pipe", "DN100", 970), row("Cap", "DN100", 30)]);
  assert.deepEqual([len(proven, "1"), len(proven, "2"), end(proven, "2")], [970, 30, [1000, 0, 0]]);
  const unproven = await run(cap(), [], [row("Pipe", "DN100", 970), row("Cap", "DN100", 30)]);
  assert.deepEqual([len(unproven, "1"), len(unproven, "2")], [1000, null]);
});

test("Fase 10d: usikker eller ulik lengde i listen brukes ikke, og uenighet flagges", () => {
  const flange = { id: "1", component: "Flange", size_dn_nps: "DN100", length_mm: 20, _lengthSource: "ASME_estimate" }, used = (rows) => withListLengths([flange], rows)[0]._flange_mm;
  assert.equal(used([row("Flange", "DN100", 24)]), 24);
  assert.equal(used([row("Flange", "DN100", 24), row("Flange", "DN100", 30)]), undefined);
  assert.equal(used([row("Flange", "DN100", 24), row("Flange", "DN100")]), undefined);
  assert.equal(used([row("Flange", "DN100", 48, 2)]), undefined);
  assert.equal(used([{ ...row("Flange", "DN100", 48, 2), piece_mm: 24 }]), 24);
  assert.equal(used([row("Flange", "DN80", 24)]), undefined);
  const [c] = withListLengths([{ ...flange, _lengthSource: "AI_vision", length_mm: 34 }], [row("Flange", "DN100", 24)]);
  assert.ok(c.length_mm === 34 && /34 mm, men materiallisten har 24 mm/.test(c._reviewReasons[0]));
});

test("Fase 10e: støttemål lest i ny gjennomgang er ikke en endring av rørene", async () => {
  const read = (offset_mm, length = 1630) => {
    const list = chain([["Pipe", "DN100", "E", length], ["Bend", "DN100", "E-to-N"], ["Pipe", "DN100", "N", 1420]]);
    return [...list, { id: "9", connects_from: offset_mm ? "1" : "BRANCH:1", component: "Support", size_dn_nps: "DN100", direction: "E", length_mm: null, offset_mm, confidence: 0.9 }];
  };
  const list = [row("Pipe", "DN100", 1478), row("Pipe", "DN100", 1268), row("90 Deg Elbow", "DN100"), row("Support", "DN100")], ends = [at("1", 0, 0, 0), at("3", 1630, 1420, 0)];
  const changed = (out) => out.components.flatMap((c) => c._reviewReasons || []).filter((r) => /i ny gjennomgang/.test(r));
  const out = await run([read(null), read(700)], ends, list);
  assert.equal(out.components.find((c) => c.component === "Support").start_x, 700);
  assert.deepEqual(changed(out), []);
  // Et mål AI leste ulikt, skal fortsatt synes, på begge sider av støtten.
  assert.deepEqual([...new Set(changed(await run([read(null, 1680), read(700)], ends, list)))], ["Lengden er endret fra 1680 til 1630 i ny gjennomgang. Kontroller mot tegningen"]);
});

// Rør 1 på 1200, T-stykke, rør 3 på 1100 rett fram og gren 4. Støtte 8 på 800, støtte 9 målt 700 videre: 300 mm inn på rør 3.
const line = () => chain([["Pipe", "DN100", "E", 1200], ["Tee", "DN100", "E"], ["Pipe", "DN100", "E", 1100], ["Pipe", "DN100", "N", 900, "BRANCH:2"], ["Bend", "DN100", "E-to-UP", null, "3"], ["Pipe", "DN100", "UP", 600]]);
const mark = (id, connects_from, offset_mm, offset_from = null) => ({ id, connects_from, component: "Support", size_dn_nps: "DN100", direction: "E", length_mm: null, offset_mm, offset_from });
const placedAt = (out, id) => { const c = out.find((x) => x.id === id); return [c.start_x, !!c._unplaced]; };

test("Fase 10f: støtte målt fra forrige støtte forbi et T-stykke", () => {
  ["3", "8", "1", "BRANCH:3"].forEach((host) => {
    const out = placeRoute([...line(), mark("8", "1", 800), mark("9", host, 700, "8")]);
    assert.deepEqual([placedAt(out, "8"), placedAt(out, "9")], [[800, false], [1500, false]], host);
    const last = out.find((c) => c.id === "6");
    assert.deepEqual([last.end_x, last.end_z], [2300, 600]);
  });
  // Neste støtte i kjeden følger med, og en støtte på samme rør er som før.
  const three = placeRoute([...line(), mark("8", "1", 800), mark("9", "8", 700, "8"), mark("10", "9", 200, "9")]);
  assert.deepEqual([placedAt(three, "9"), placedAt(three, "10")], [[1500, false], [1700, false]]);
  assert.deepEqual(placedAt(placeRoute([...line(), mark("8", "1", 800), mark("9", "1", 200, "8")]), "9"), [1000, false]);
});

test("Fase 10f: samme støttemål gjennom hele analysen", async () => {
  const list = [row("Pipe", "DN100", 1095), row("Pipe", "DN100", 843), row("Pipe", "DN100", 795), row("Pipe", "DN100", 448), row("Equal Tee", "DN100"), row("90 Deg Elbow", "DN100"), row("Support", "DN100", null, 2)];
  const out = await run([...line(), mark("8", "1", 800), mark("9", "3", 700, "8")], [at("1", 0, 0, 0), at("6", 2300, 0, 600), at("4", 1200, 900, 0)], list);
  assert.deepEqual([placedAt(out.components, "8"), placedAt(out.components, "9"), end(out, "6")], [[800, false], [1500, false], [2300, 0, 600]]);
});

test("Fase 10f: motstridende eller for langt støttemål er ukjent", () => {
  [["4", 700], ["3", 200], ["3", 1900]].forEach(([host, mm]) => assert.equal(placedAt(placeRoute([...line(), mark("8", "1", 800), mark("9", host, mm, "8")]), "9")[1], true, `${host} ${mm}`));
});

test("Fase 10f: det samme i spørsmålet om støtter", () => {
  const parts = [...line(), mark("8", "1", null), mark("9", "3", null)], answer = (on_pipe, mm) => resolveMarks(parts, [{ id: "8", on_pipe: "1", mm: 800, from: "START" }, { id: "9", on_pipe, mm, from: "8" }])[1];
  assert.deepEqual([answer("3", 700).on_pipe, answer("3", 700).offset_mm], ["3", 300]);
  assert.equal(answer(null, 700).offset_mm, 300);
  assert.equal(answer("1", 700).offset_mm, undefined);
  assert.equal(answer("3", 200).offset_mm, undefined);
});

test("Fase 10g: sveiseåpningen i listen er et kort rør i modellen", async () => {
  ["FIELD FIT WELD GAP", "Field Weld", "FFW", "WELD GAP"].forEach((n) => assert.ok(isKnownPart(n), n));
  const parts = (name) => chain([["Pipe", "DN100", "E", 1300], [name, "DN100", "E", 2], ["Pipe", "DN100", "E", 1100]]);
  const list = [row("Pipe", "DN100", 1299), row("Pipe", "DN100", 1099), row("FIELD FIT WELD GAP", "DN100", 2)];
  for (const name of ["Pipe", "Field Fit Weld"]) {
    const out = await run(parts(name), [at("1", 0, 0, 0), at("3", 2400, 0, 0)], list);
    assert.deepEqual([out.components.map((c) => c.component), end(out, "3")], [["Pipe", "Pipe", "Pipe"], [2400, 0, 0]]);
    assert.deepEqual([out.diagnostics.lomIssues, out.diagnostics.extraIssues, out.diagnostics.info.filter((x) => /sveiseåpning i/.test(x))], [[], [], []]);
  }
  const without = await run(chain([["Pipe", "DN100", "E", 2400]]), [at("1", 0, 0, 0), at("1", 2400, 0, 0)], list);
  const again = recheck(without.components, without.diagnostics, list);
  assert.equal(again.info.filter((x) => /1 sveiseåpning i materiallisten/.test(x)).length, 1);
});

const t = (str, x = 10, y = 10, angle = 0) => ({ str, x, y, width: str.length * 5, height: 8, angle });
test("Fase 10c: kjenner igjen en isometri på tittelen sammen med en liste eller koordinater", () => {
  const list = [t("DESCRIPTION", 400, 10), t("QTY", 500, 10)];
  assert.equal(classifyPage({ items: [t("PIPING ISOMETRIC"), ...list], annotations: [] }), "PIPING_ISO");
  assert.equal(classifyPage({ items: [t("PIPING ISOMETRIC")], annotations: [] }), "UNKNOWN");
  assert.equal(classifyPage({ items: list, annotations: [] }), "UNKNOWN");
  assert.notEqual(classifyPage({ items: [t("HEAT TRACING ISOMETRIC"), ...list], annotations: [] }), "PIPING_ISO");
});
