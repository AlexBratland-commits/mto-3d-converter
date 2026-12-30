import test from "node:test";
import assert from "node:assert/strict";
import { applyLengthEdits, placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, from, component, direction, len) => ({ id, connects_from: from, component, size_dn_nps: "DN80", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null });
// Hovedrør østover og en gren mot sør som svinger øst. 130 er feillest, skal være 230.
const route = placeRoute(sanitizeRouteGeometry([
  c("1", "START", "Pipe", "E", 610), c("2", "1", "Olet", "S"), c("3", "2", "Pipe", "E", 330),
  c("4", "BRANCH:2", "Pipe", "S", 420), c("5", "4", "Elbow", "S-to-E"), c("6", "5", "Pipe", "E", 130), c("7", "6", "Valve", "E", 290),
]));
const ends = [["1", "start", 1000, 500], ["3", "end", 1940, 500], ["7", "end", 2130, 80]].map(([component_id, at, east, north]) => ({ component_id, at, east, north, el: 0 }));
const edit = (id, patch) => applyLengthEdits(route, route.map((r) => (r.id === id ? { ...r, ...patch } : r)));
const get = (rows, id) => rows.find((r) => r.id === id);

test("Fase 5u: rettet lengde flytter enden og alt etter, og meldingen forsvinner", () => {
  assert.match(routeNotes(route, ends).notes[0], /100 mm lenger øst/);
  const fixed = edit("6", { length_mm: "230" });
  assert.deepEqual([get(fixed, "6").end_x, get(fixed, "7").start_x, get(fixed, "7").end_x, get(fixed, "7").end_y], [840, 840, 1130, -420]);
  assert.deepEqual(get(fixed, "3"), get(route, "3"));
  assert.equal(get(fixed, "6")._lengthSource, "manual");
  assert.deepEqual(routeNotes(fixed, ends).notes, []);
});

test("Fase 5u: lengden på hovedrøret flytter også grenen, men tom lengde og egne koordinater gjør ikke", () => {
  assert.deepEqual([get(edit("1", { length_mm: 710 }), "4").start_x, get(edit("1", { length_mm: 710 }), "3").end_x], [710, 1040]);
  assert.equal(get(edit("6", { length_mm: "" }), "7").end_x, get(route, "7").end_x);
  assert.equal(get(edit("6", { length_mm: 230, end_x: 777 }), "7").end_x, get(route, "7").end_x);
});

test("Fase 5u: et rør uten mål får lengde fra tabellen", () => {
  const blank = placeRoute(sanitizeRouteGeometry([c("1", "START", "Pipe", "N", 610), c("2", "1", "Pipe", "N"), c("3", "2", "Valve", "N", 290)]));
  assert.ok(routeNotes(blank, []).notes.some((n) => /1 rør mangler mål/.test(n)));
  const fixed = applyLengthEdits(blank, blank.map((r) => (r.id === "2" ? { ...r, length_mm: 500 } : r)));
  assert.equal(get(fixed, "3").end_y, 1400);
  assert.ok(!routeNotes(fixed, []).notes.some((n) => /mangler mål og/.test(n)));
});
