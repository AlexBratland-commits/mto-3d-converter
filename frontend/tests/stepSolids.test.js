import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flangeClass, flangeSize } from "../src/services/flangeStandard.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { withPcfData } from "../src/services/pcfData.js";
import { parsePCF } from "../src/services/pcfImport.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { toStep } from "../src/services/stepSolids.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const model = () => placeRoute(sanitizeRouteGeometry([
  c(1, "Pipe", "E", 900), c(2, "Elbow", "E-to-UP"), c(3, "Pipe", "UP", 800), c(4, "Reducer", "UP", 102, { size_dn_nps: "DN100xDN50" }),
  c(5, "Flange", "UP", 80, { size_dn_nps: "DN50" }), c(6, "Valve", "UP", 200, { size_dn_nps: "DN50" }), c(7, "Support", "E", null, { connects_from: "1" }),
]));
const rows = [{ component: "FLANGE", quantity: 1, size_dn_nps: "DN50", description: '2" FLG WN RF 300LB' }];
const radii = (text, kind) => [...text.matchAll(new RegExp(`${kind}\\('',[^,]*,([\\d.,]+)\\)`, "g"))].map((m) => m[1].split(",").map(Number));

/** Lukket legeme: hver kant brukes nøyaktig to ganger, én gang hver vei. */
function assertClosed(text) {
  const used = new Map();
  for (const [, edge, way] of text.matchAll(/ORIENTED_EDGE\('',\*,\*,(#\d+),\.([TF])\.\)/g)) used.set(edge, (used.get(edge) || "") + way);
  assert.ok(used.size > 0);
  assert.ok([...used.values()].every((v) => [...v].sort().join("") === "FT"));
  assert.ok(!/NaN|undefined|null|Infinity/.test(text));
  const ids = new Set([...text.matchAll(/^#(\d+)=/gm)].map((m) => m[1]));
  assert.ok([...text.matchAll(/#(\d+)/g)].every((m) => ids.has(m[1])));
}

test("Fase 6h: bend er bue, overgang er kjegle, og støtten er ikke med", () => {
  const { text, warnings } = toStep(withPcfData(model(), { rows }));
  assertClosed(text);
  assert.deepEqual(warnings, []);
  assert.deepEqual(radii(text, "TOROIDAL_SURFACE"), [[152, 57.15]]);
  assert.equal(radii(text, "CONICAL_SURFACE").length, 2); // overgang og flenshals
  assert.equal((text.match(/MANIFOLD_SOLID_BREP/g) || []).length, 6);
  assert.ok(!/Support|DeckPen/.test(text));
});

test("Fase 6h: flensen har målene til trykklassen, ellers rørets diameter og et varsel", () => {
  assert.deepEqual([flangeClass("300LB"), flangeClass("", "FLG WN RTJ 2500Lb"), flangeClass("CL150"), flangeClass("300LB", "150LB"), flangeClass("77LB")], [300, 2500, 150, null, null]);
  assert.deepEqual([flangeSize(80, 2500).od, flangeSize(200, 150).od, flangeSize(125, 900).od, flangeSize(350, 2500), flangeSize(80, null)], [305, 345, 350, null, null]);
  const cylinders = (r) => radii(toStep(withPcfData(model(), { rows: r })).text, "CYLINDRICAL_SURFACE").flat();
  assert.ok(cylinders(rows).includes(82.5));
  assert.ok(!cylinders([]).some((x) => x > 57.15));
  assert.match(toStep(withPcfData(model(), { rows: [] })).warnings.join(), /1 flens har rørets diameter/);
  assert.match(toStep(withPcfData(model(), { rows: [...rows, { ...rows[0], description: '2" FLG WN RF 600LB' }] })).warnings.join(), /trykklassen ikke er kjent/);
});

test("Fase 6h: skiven står mot ventilen", () => {
  const { text } = toStep(withPcfData(model(), { rows }));
  const flange = placeRoute(model()).find((x) => x.id === "5");
  assert.ok(text.includes(`(900.,0.,${flange.end_z}.)`));
  assert.ok(text.includes(`${flange.end_z - 20.7}`)); // skivetykkelsen ned fra skjøten
});

test("Fase 6h: PCF inn gir lukkede legemer, og tom modell gir ingen fil", () => {
  assertClosed(toStep(parsePCF(readFileSync(new URL("../../testdata/gammel-dialekt.pcf", import.meta.url), "utf8")).components).text);
  assert.equal(toStep([]).text, null);
});
