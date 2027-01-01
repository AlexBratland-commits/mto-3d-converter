import test from "node:test";
import assert from "node:assert/strict";
import { moveFlangesOffWeldedValves } from "../src/services/flanges.js";
import { addGaskets } from "../src/services/gaskets.js";
import { withPcfData } from "../src/services/pcfData.js";
import { toPcf } from "../src/services/pcfExport.js";
import { parsePCF } from "../src/services/pcfImport.js";
import { placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN50", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const small = { size_dn_nps: "DN20" };
const span = (x) => Math.round(Math.hypot(x.end_x - x.start_x, x.end_y - x.start_y, x.end_z - x.start_z));
const row = (item_no, component, quantity, description, extra = {}) => ({ item_no: String(item_no), component, quantity, description, size_dn_nps: "DN50", ...extra });
// Sør 500 + 200 + 380 + 900, opp 200 + 380 + 200. Fire skjøter.
const main = () => sanitizeRouteGeometry([
  c(1, "Pipe", "E", 500), c(2, "Elbow", "E-to-S"), c(3, "Flange", "S", 200), c(4, "Valve", "S", 380), c(5, "Flange", "S"), c(6, "Pipe", "S", 900),
  c(7, "Elbow", "S-to-UP"), c(8, "Flange", "UP", 200), c(9, "Valve", "UP", 380), c(10, "Flange", "UP", 200), c(11, "Elbow", "UP-to-W"), c(12, "Pipe", "W", 300),
]);
const ends = (south, up) => [{ component_id: "1", at: "start", east: 10000, north: 20000, el: 5000 }, { component_id: "12", at: "end", east: 10200, north: 20000 - south, el: 5000 + up }];
const gasketRow = row(9, "GASKET", 4, '2" GSK RTJ', { item_code: "GSK-1" });

test("Fase 6e: ulest flens får lengden til like flenser, og enden flyttes ikke", () => {
  const out = placeRoute(main());
  assert.deepEqual([span(out[4]), span(out[5]), out[4]._lengthSource, out.at(-1).end_y, out.at(-1).end_z], [124, 776, "equal_flange", -1480, 780]);
  const lone = placeRoute(main().map((x) => (x.id === "8" ? { ...x, length_mm: 260, dimension_text: "260" } : x))); // uenige flenser
  assert.equal(span(lone[4]), 20);
});

test("Fase 6e: pakninger får plass bare når koordinatene viser det", () => {
  const out = placeRoute(addGaskets(main(), ends(1486, 786), [gasketRow]));
  assert.deepEqual([out.at(-1).end_y, out.at(-1).end_z], [-1486, 786]);
  assert.equal(routeNotes(out, ends(1486, 786), [gasketRow]).notes.length, 0);
  for (const [e, rows] of [[ends(1480, 780), [gasketRow]], [ends(1486, 780), [gasketRow]], [ends(1486, 786), []], [ends(1486, 786), [{ ...gasketRow, quantity: 3 }]], [[], [gasketRow]]]) {
    assert.ok(addGaskets(main(), e, rows).every((x) => !x._gasket_mm));
  }
});

test("Fase 6e: PCF har ekte koordinater, pakninger, linje og materiale", () => {
  const e = ends(1486, 786);
  const rows = [gasketRow, row(1, "PIPE", 1, '2" PIPE S-160', { item_code: "PIP-1" }), row(3, "FLANGE", 4, '2" FLG WN', { item_code: "FLW-1" }), row(4, "VALVE", 1, "GATE", { item_code: "V-1" }), row(5, "VALVE", 1, "GLOBE", { item_code: "V-2" })];
  const model = placeRoute(addGaskets(main(), e, rows)), before = JSON.stringify(model);
  const { text } = toPcf(withPcfData(model, { endpoints: e, rows, process: { line_no: "LINJE-1", piping_class: "XX1", revision: "A" } }));
  assert.equal(JSON.stringify(model), before);
  const { components } = parsePCF(text);
  assert.equal(components.filter((x) => x.connects_from === "ORPHAN").length, 0);
  assert.equal(text.match(/^GASKET/gm).length, 4);
  assert.match(text, /PIPELINE-REFERENCE LINJE-1\r\n {4}PIPING-SPEC XX1\r\n {4}REVISION A/);
  assert.match(text, /END-POINT 10000\.0000 20000\.0000 5000\.0000/);
  assert.match(text, /END-POINT 10200\.0000 18514\.0000 5786\.0000/);
  assert.match(text, /ITEM-CODE PIP-1/);
  assert.match(text, /ITEM-CODE GSK-1/);
  assert.match(text, /SKEY FLWN/);
  assert.ok(!/V-1|V-2/.test(text)); // to ulike ventiler: ukjent hvilken som er hvilken
});

test("Fase 6e: flens på ventil med sveiseender flyttes til den ene åpne enden", () => {
  const branch = () => sanitizeRouteGeometry([c(1, "Pipe", "N", 300, small), c(2, "Flange", "N", null, small), c(3, "Valve", "N", 120, small), c(4, "Flange", "N", null, small), c(5, "Nipple", "N", 165, small)]);
  const valve = (text) => [row(1, "VALVE", 1, text, small), row(2, "GASKET", 1, '3/4" GSK', small)];
  const moved = moveFlangesOffWeldedValves(branch(), valve('3/4" V-GATE BE 800LB'));
  assert.deepEqual(moved.map((x) => [x.component, x.connects_from]), [["Pipe", "START"], ["Valve", "1"], ["Nipple", "3"], ["Flange", "5"], ["Flange", "2"]]);
  const out = placeRoute(moved);
  assert.deepEqual([span(out[1]), Math.round(out.at(-1).end_y)], [120, 585]); // [FASE 6-FIKS] 6t: ingen tabellverdi for DN20, så blindflensen har ikke oppdiktet tykkelse
  assert.ok(!routeNotes(out, [], valve("BE")).notes.some((n) => /pakning/.test(n)));
  assert.match(toPcf(out).text, /^PIPE/m);
  assert.ok(!/MISC-COMPONENT/.test(toPcf(out).text));
  // Flenset ventil, eller ukjente ender: ingenting flyttes, men for mange skjøter varsles.
  const kept = moveFlangesOffWeldedValves(branch(), valve('3/4" V-GATE BE/RTJ'));
  assert.deepEqual(kept.map((x) => x.id), ["1", "2", "3", "4", "5"]);
  assert.match(routeNotes(placeRoute(kept), [], valve("RTJ")).notes.join(), /2 flensskjøter i DN20, men materiallisten har en pakning/);
});
