import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { analyzePcf, analyzeRoute } from "../src/services/analysis.js";
import { solveIsoRoute } from "../src/services/isoRoute.js";
import { reviewReasons } from "../src/services/marks.js";
import { withPcfData } from "../src/services/pcfData.js";
import { toPcf } from "../src/services/pcfExport.js";
import { parsePCF } from "../src/services/pcfImport.js";
import { readPageContent, readPageDeterministic } from "../src/services/pdfTextLayer.js";
import { readPageStrokes } from "../src/services/pdfVectors.js";
import { toStep } from "../src/services/stepSolids.js";
import { drawings, toPdf } from "./fasit/lagTegninger.js";

/* [FASE 6-FIKS] Fase 6k: hele løypen fra PDF-fil til PCF og STEP, mot håndregnet fasit. AI-svaret er en fast avlesning. */
const FOLDER = new URL("../../testdata/fasit/", import.meta.url);
const fasit = JSON.parse(readFileSync(new URL("fasit.json", FOLDER), "utf8"));
const TOL = 1;
const near = (a, b, what, tol = TOL) => { assert.equal(a.length, b.length, what); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, `${what}: ${a.map((x) => Math.round(x * 10) / 10)} ≠ ${b}`)); };
const endOf = (c) => [c.end_x, c.end_y, c.end_z];
const startOf = (c) => [c.start_x, c.start_y, c.start_z];

async function readPdf(name) {
  const page = await (await pdfjs.getDocument({ data: new Uint8Array(readFileSync(new URL(`${name}.pdf`, FOLDER))), verbosity: 0 }).promise).getPage(1);
  const content = await readPageContent(page, pdfjs.Util);
  return { ...content, strokes: await readPageStrokes(page, pdfjs), read: readPageDeterministic(content) };
}

async function withReading(answer, options) {
  const old = [globalThis.fetch, globalThis.window];
  globalThis.window = { location: { origin: "http://x" } };
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  try { return await analyzeRoute({ images: [], apiKey: "x", model: "m", ...options }); } finally { [globalThis.fetch, globalThis.window] = old; }
}

/** PCF-filen leses inn igjen: absolutte koordinater, kapplengder og sammenheng. */
function checkPcf(text, answer) {
  const { components } = parsePCF(text), pipes = components.filter((c) => c.component === "Pipe" && c.size_dn_nps !== "DN20");
  const lengths = pipes.map((c) => Math.hypot(...endOf(c).map((v, i) => v - startOf(c)[i])));
  near(lengths.sort((a, b) => a - b), [...answer.rorlengder_ferdig_kappet].sort((a, b) => a - b), "kapplengder i PCF", answer.kapp_toleranse_mm);
  const points = components.flatMap((c) => [startOf(c), endOf(c)]);
  assert.ok(points.some((p) => p.every((v, i) => Math.abs(v - answer.start[i]) <= TOL)), "startpunktet i PCF");
  answer.avlesning.components.filter((c) => c.component === "Support" && answer.punkter[c.id]).forEach((c) => assert.ok(components.some((x) => x.component === "Support" && startOf(x).every((v, i) => Math.abs(v - answer.start[i] - answer.punkter[c.id][i]) <= TOL)), `støtte ${c.id} i PCF`));
}

function checkStep(text) {
  assert.ok((text.match(/MANIFOLD_SOLID_BREP/g) || []).length > 0);
  assert.ok(!/NaN|undefined|null|Infinity/.test(text));
}

Object.entries(fasit).forEach(([name, answer]) => {
  test(`Fase 6k: ${name} – materiallisten i PDF-en`, async () => {
    assert.equal(readFileSync(new URL(`${name}.pdf`, FOLDER), "latin1"), toPdf(drawings[name]())); // filen er den koden tegner
    const { read } = await readPdf(name);
    assert.equal(read.kind, "PIPING_ISO");
    assert.deepEqual(read.mto.filter((r) => r.component !== "Stud Bolt").map((r) => [r.item_no, r.component, r.size_dn_nps, r.quantity, r.length_mm]), answer.mto);
    if (answer.start) assert.deepEqual(Object.values(read.coordinates[0]), answer.start);
  });

  test(`Fase 6k: ${name} – fra riktig avlesning til PCF og STEP`, async () => {
    const { read } = await readPdf(name);
    const { components, diagnostics } = await withReading(answer.avlesning, { lomItems: read.mto, facts: read });
    const part = (id) => components.find((c) => String(c.id) === id);
    const piece = (id) => (part(id).component === "Pipe" && part(`${id}b`)) || part(id); // delt av en støtte: enden er enden av siste stykke
    Object.entries(answer.punkter).forEach(([id, p]) => near(endOf(piece(id)), p, `del ${id}`));
    Object.entries(answer.lengder || {}).forEach(([id, mm]) => assert.equal(part(id).length_mm, mm));
    const data = withPcfData(components, { endpoints: diagnostics.endpoints, rows: read.mto, process: read.process });
    if (answer.ukjent_lengde) {
      answer.ukjent_lengde.forEach((id) => { assert.ok(!(Number(part(id).length_mm) > 0)); assert.ok(reviewReasons(part(id)).length > 0); });
      answer.varsler.forEach((w) => assert.ok(diagnostics.drawingNotes.some((n) => n.includes(w)), diagnostics.drawingNotes.join()));
      assert.ok(toPcf(data).warnings.length > 0);
      return;
    }
    assert.deepEqual(diagnostics.drawingNotes, answer.varsler);
    assert.deepEqual([diagnostics.lomIssues, diagnostics.extraIssues, diagnostics.continuityIssues], [[], [], []]);
    assert.deepEqual([diagnostics.pipeIssues, diagnostics.topologyWarnings, diagnostics.reconciliationStatus], [[], [], components.some((c) => reviewReasons(c).length) ? "deviation" : diagnostics.unproven ? "unchecked" : "safe"]); // [FASE 6-FIKS] 6r: åpne rader holder den gul
    assert.equal(!!diagnostics.unproven, ["1-to-bend", "2-t-stykke-og-olet"].includes(name), diagnostics.unproven); // [FASE 8-FIKS] 8e: rør uten koordinater i begge ender
    if (answer.pakning_mm) assert.ok(components.filter((c) => c._gasket_mm).every((c) => c._gasket_mm === answer.pakning_mm));
    checkPcf(toPcf(data).text, answer);
    checkStep(toStep(withPcfData(components, { rows: read.mto })).text);
  });

  if (answer.utenAI) test(`Fase 6k: ${name} – samme rute uten AI`, async () => {
    const page = await readPdf(name), { components: parsed, warnings, origin } = solveIsoRoute(page, page.read.mto);
    const { components, diagnostics } = analyzePcf(parsed, warnings, page.read.mto);
    near(components.filter((c) => c.component === "Pipe").map((c) => c.length_mm), answer.rorlengder_ferdig_kappet, "kapplengder");
    near(endOf(components.filter((c) => c.component === "Pipe").at(-1)), Object.entries(answer.punkter).filter(([id]) => answer.avlesning.components.find((c) => c.id === id).component === "Pipe").at(-1)[1], "enden");
    if (!page.read.mto.some((r) => r.component === "Support")) checkPcf(toPcf(withPcfData(components, { origin, rows: page.read.mto, process: page.read.process })).text, answer);
    // Støtter som ikke kan plasseres uten AI, skal meldes som manglende.
    const lost = page.read.mto.filter((r) => r.component === "Support").length;
    assert.equal(diagnostics.lomIssues.some((i) => i.component === "Support"), lost > 0);
  });
});
