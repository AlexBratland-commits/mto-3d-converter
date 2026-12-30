import test from "node:test";
import assert from "node:assert/strict";
import { checkEndpoints, placeRoute, staleNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { classifyDescription } from "../src/services/pdfTextLayer.js";
import { lengthFromQuantity } from "../src/services/mtoReader.js";
import { buildStepFile } from "../src/services/stepExport.js";

const c = (id, from, component, direction, len, extra = {}) => ({ id, connects_from: from, component, size_dn_nps: "DN80", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const place = (items) => placeRoute(sanitizeRouteGeometry(items));

test("Fase 5w: avskrevet mål over 10 m og på 2 mm beholdes, gjettet mål gjør ikke", () => {
  const [a, b, x] = place([c("1", "START", "Pipe", "W", 13500), c("2", "1", "Pipe", "W", 2), c("3", "2", "Pipe", "W", 13500, { dimension_text: null })]);
  assert.deepEqual([a.end_x, b.end_x, x.length_mm, x._needsLengthReview], [-13500, -13502, null, true]);
});

test("Fase 5w: skrått rør følger det skraverte feltet, og feil mål flagges", () => {
  const items = (len, skew) => [c("1", "START", "Pipe", "W", 710), c("2", "1", "Elbow", "W"), c("3", "2", "Pipe", "W", len, { skew }), c("4", "3", "Elbow", "N"), c("5", "4", "Pipe", "N", 430)];
  const out = place(items(198, { N: 140, DOWN: 140 }));
  assert.deepEqual([out.at(-1).end_x, out.at(-1).end_y, out.at(-1).end_z], [-710, 570, -140]);
  assert.ok(!out[2]._needsReview);
  assert.doesNotMatch(buildStepFile(out), /NaN/);
  assert.equal(place(items(null, { N: 300, E: 400 }))[2].length_mm, 500);
  assert.match(place(items(250, { N: 140, DOWN: 140 }))[2]._reviewReasons.join(), /passer ikke med 140 og 140/);
});

test("Fase 5w: støtter målt på rekke havner riktig", () => {
  const out = place([c("1", "START", "Pipe", "W", 4300), c("2", "1", "Support", "W", null, { offset_mm: 610 }), c("3", "2", "Support", "W", null, { offset_mm: 2100, offset_from: "2" }), c("4", "3", "Pipe", "W", 500)]);
  assert.deepEqual(out.filter((x) => x.component === "Support").map((x) => x.start_x), [-610, -2710]);
  assert.equal(out.find((x) => x.id === "4").end_x, -4800);
  // Begge festet rett på røret, og neste del festet på den første støtten.
  const flat = place([c("1", "START", "Pipe", "W", 4300), c("2", "1", "Support", "W", null, { offset_mm: 610 }), c("3", "1", "Support", "W", null, { offset_mm: 2710 }), c("4", "2", "Pipe", "W", 500)]);
  assert.deepEqual([flat.filter((x) => x.component === "Support").map((x) => x.start_x), flat.find((x) => x.id === "4").end_x], [[-610, -2710], -4800]);
});

test("Fase 5w: høyde alene ved et bend avslører feil", () => {
  const out = place([c("1", "START", "Pipe", "DOWN", 300), c("2", "1", "Elbow", "DOWN-to-S"), c("3", "2", "Pipe", "S", 640)]);
  const check = (el) => checkEndpoints(out, [{ component_id: "1", at: "start", east: 10, north: 10, el: 5000 }, { component_id: "2", at: "end", east: null, north: null, el }]).notes;
  assert.deepEqual(check(4700), []);
  assert.match(check(4550)[0], /150 mm lenger ned/);
});

test("Fase 5w: navn i listen, negativt rør og gammel melding", () => {
  assert.deepEqual(["PIPE NIPPLE A790", "WN. FLG A182", "WELD NECK FLANGE", "BLIND FLG. A182", "PIPE S-10S"].map(classifyDescription), ["Nipple", "Flange", "Flange", "Blind Flange", "Pipe"]);
  assert.match(lengthFromQuantity({ component: "Pipe", quantity: -3, length_mm: null })._reviewReasons[0], /-3 mm/);
  assert.match(staleNotes(["Enden ved Valve skal ligge", "Annet"])[0], /Bygg 3D på nytt/);
});
