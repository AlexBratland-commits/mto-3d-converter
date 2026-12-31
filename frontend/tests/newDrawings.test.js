import test from "node:test";
import assert from "node:assert/strict";
import { closeRoute } from "../src/services/closure.js";
import { withFlangeLengths } from "../src/services/flanges.js";
import { addGaskets } from "../src/services/gaskets.js";
import { reconcileReads } from "../src/services/mtoReader.js";
import { checkEndpoints, placeRoute, withoutJoints } from "../src/services/routePlacement.js";
import { modelledItems } from "../src/services/analysis.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const span = (x) => Math.round(Math.hypot(x.end_x - x.start_x, x.end_y - x.start_y, x.end_z - x.start_z));
const at = (component_id, side, east, north, el) => ({ component_id: String(component_id), at: side, east, north, el });
const pipe = (length_mm, size_dn_nps = "DN100") => ({ component: "PIPE", quantity: 1, size_dn_nps, length_mm });
const end = (x) => [x.end_x, x.end_y, x.end_z].map(Math.round);

test("Fase 6f: mål på feil side av et bend flyttes når bare ett svar stemmer", () => {
  // Riktig: sør 1000, opp 300 + 1500, øst 800. AI la 300 mot sør.
  const read = () => sanitizeRouteGeometry([c(1, "Pipe", "S", 1000), c(2, "Pipe", "S", 300), c(3, "Elbow", "S-to-UP"), c(4, "Pipe", "UP", 1500), c(5, "Elbow", "UP-to-E"), c(6, "Pipe", "E", 800)]);
  const ends = [at(1, "start", 5000, 6000, 7000), at(6, "end", 5800, 5000, 8800)];
  const out = placeRoute(closeRoute(read(), ends));
  assert.deepEqual([end(out.at(-1)), out.length, out.map((x) => x.id).join()], [[800, -1000, 1800], 6, "1,3,2,4,5,6"]);
  assert.match(out.find((x) => x.id === "2")._reviewReasons.join(), /andre siden av bendet/);
  assert.equal(checkEndpoints(out, ends).notes.length, 0);
  // Stemmer det ikke etter flyttingen heller, røres ingenting.
  assert.ok(closeRoute(read(), [ends[0], at(6, "end", 5800, 4900, 8900)]).every((x) => !/bendet/.test(x._reviewReasons?.join() || "")));
});

test("Fase 6f: flenslengden regnes ut fra kapplengdene, og tar plass på sin side av skjøten", () => {
  const items = sanitizeRouteGeometry([c(1, "Pipe", "E", 1000), c(2, "Flange", "E"), c(3, "Flange", "E"), c(4, "Pipe", "E", 900), c(5, "Elbow", "E-to-S"), c(6, "Pipe", "S", 700), c(7, "Flange", "S")]);
  // Flens 90, bend 152, 2 mm åpning per sveis.
  const out = placeRoute(withFlangeLengths(items, [pipe(1000 - 90 - 2), pipe(900 - 90 - 152 - 4), pipe(700 - 152 - 90 - 4)], placeRoute));
  assert.ok(out.filter((x) => x.component === "Flange").every((x) => Math.abs(span(x) - 90) <= 2 && !x._needsReview));
  assert.deepEqual([out[1].end_x, end(out.at(-1))], [1000, [1900, -700, 0]]);
  const unknown = withFlangeLengths(items, [pipe(300), pipe(400), pipe(500)], placeRoute);
  assert.ok(unknown.every((x) => !x._flange_mm));
});

test("Fase 6f: nippel og flens deler målet slik listen sier", () => {
  const items = sanitizeRouteGeometry([c(1, "Pipe", "N", 300), c(2, "Nipple", "N", 170), c(3, "Flange", "N"), c(4, "Flange", "N")]);
  const out = placeRoute(withFlangeLengths(items, [{ component: "Nipple", quantity: 1, size_dn_nps: "DN100", length_mm: 110 }], placeRoute));
  assert.deepEqual([span(out[1]), span(out[2]), out[2].end_y], [110, 60, 470]);
  assert.match(out[3]._reviewReasons.join(), /ytterste flensen/);
  assert.ok(!out[3]._estimatedLength);
});

test("Fase 6f: pakning med tykkelse i listen, og med én uteglemt sveiseåpning", () => {
  const items = () => sanitizeRouteGeometry([c(1, "Pipe", "E", 1000), c(2, "Flange", "E", 100), c(3, "Valve", "E", 300), c(4, "Flange", "E", 100), c(5, "Elbow", "E-to-UP"), c(6, "Flange", "UP", 250), c(7, "Valve", "UP", 300), c(8, "Flange", "UP", 250)]);
  const rows = (description, quantity = 4) => [{ component: "GASKET", quantity, size_dn_nps: "DN100", description }];
  const thick = (east, el, r) => addGaskets(items(), [at(1, "start", 0, 0, 0), at(8, "end", east, 0, el)], r).find((x) => x._gasket_mm)?._gasket_mm;
  assert.equal(thick(1503, 803, rows("GSK 1.5MM")), 1.5);
  assert.equal(thick(1508, 804, rows("GSK RTJ")), 3); // +2 og −2 mm sveiseåpning
  assert.equal(thick(1508, 806, rows("GSK RTJ")), undefined); // både 3 og 4 mm er mulig
  assert.equal(thick(1530, 806, rows("GSK 1.5MM")), undefined);
});

test("Fase 6f: gjennomføring og støtte målt til enden av røret", () => {
  const out = placeRoute(sanitizeRouteGeometry([c(1, "Pipe", "E", 3000), c(2, "Elbow", "E-to-N"), c(3, "Pipe", "N", 500), c(4, "DeckPenetration", "E", null, { connects_from: "1", offset_end_mm: 1700 }), c(5, "Support", "E", null, { connects_from: "1", offset_end_mm: 600, offset_from: "4" })]));
  const x = (id) => out.find((y) => y.id === id).start_x;
  assert.deepEqual([x("4"), x("5"), end(out.find((y) => y.id === "3"))], [1300, 700, [3000, 500, 0]]);
  const loose = placeRoute(sanitizeRouteGeometry([c(1, "Pipe", "E", 3000), c(2, "DeckPenetration", "E")]));
  assert.match(loose[1]._reviewReasons.join(), /gjennomføringen er ikke lest/);
});

test("Fase 6f: falske alarmer og like meldinger", () => {
  assert.deepEqual(withoutJoints([{ component: "DeckPenetration", size: "DN100", extra: 2 }, { component: "Valve", size: "DN100", extra: 1 }], []).map((x) => x.component), ["Valve"]);
  assert.equal(modelledItems([{ component: "BASE PLATE" }, { component: "PIPE" }]).length, 1);
  const read = (component) => [{ item_no: "1", component, quantity: 1 }];
  assert.ok(!reconcileReads(read("Reducer"), read("FIT RED CON"))[0]._needsReview);
  assert.ok(!reconcileReads(read("BASE PLATE"), read("BASE PLATE FOR TRUNNION"))[0]._needsReview);
  assert.ok(reconcileReads(read("Flange"), read("Valve"))[0]._needsReview);
  const out = placeRoute(sanitizeRouteGeometry([c(1, "Pipe", "E", 1000), c(2, "Tee", "E"), c(3, "Pipe", "E", 500), c(4, "Pipe", "N", 400, { connects_from: "BRANCH:2" })]));
  const { notes } = checkEndpoints(out, [at(1, "start", 0, 0, 0), at(3, "end", 1700, 0, 0), at(4, "end", 1200, 400, 0)]);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /og en ende til/);
});
