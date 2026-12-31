import test from "node:test";
import assert from "node:assert/strict";
import { closeRoute, withFlangeFromEnds, withInchSizes } from "../src/services/closure.js";
import { nameFromList, withBranchFlangeSize, withFlangeLengths } from "../src/services/flanges.js";
import { addGaskets } from "../src/services/gaskets.js";
import { isBetterRun, modelledItems } from "../src/services/analysis.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { withPcfData } from "../src/services/pcfData.js";
import { toPcf } from "../src/services/pcfExport.js";
import { checkEndpoints, placeRoute, routeNotes } from "../src/services/routePlacement.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const at = (component_id, side, east, north, el) => ({ component_id: String(component_id), at: side, east, north, el });
const span = (x) => Math.round(Math.hypot(x.end_x - x.start_x, x.end_y - x.start_y, x.end_z - x.start_z));
const place = (list) => placeRoute(sanitizeRouteGeometry(list));

test("Fase 6g: fall mot rørretningen gir stigning, også på rørstykket foran et bend", () => {
  const z = (fall_direction) => place([c(1, "Pipe", "E", 1000, { fall: "1:100", fall_direction })])[0].end_z;
  assert.deepEqual([z("with"), z("against")].map(Math.round), [-10, 10]);
  const leg = place([c(1, "Pipe", "E", 1000, { fall: "1:100", fall_direction: "against" }), c(2, "Elbow", "E-to-N", 200), c(3, "Pipe", "N", 500)]);
  assert.equal(Math.round(leg.at(-1).start_z), 12);
});

test("Fase 6g: overgang uten tommetegn, og flens etter standard overgang", () => {
  const items = withInchSizes(sanitizeRouteGeometry([c(1, "Pipe", "UP", 900), c(2, "Reducer", "UP", 230, { size_dn_nps: "6x4" }), c(3, "Flange", "UP", null, { size_dn_nps: "DN150" })]));
  assert.equal(items[1].size_dn_nps, "DN150xDN100");
  assert.deepEqual(placeRoute(withFlangeLengths(items, [], placeRoute)).slice(1).map(span), [140, 90]);
  assert.equal(withInchSizes([c(1, "Pipe", "UP", 900), c(2, "Reducer", "UP", 230, { size_dn_nps: "8x6" })])[1].size_dn_nps, "8x6");
});

test("Fase 6g: grenflens og spectacle blind får navn og størrelse fra listen", () => {
  const rows = modelledItems([{ component: "FIT NIPPO FLG", quantity: 1, size_dn_nps: "DN100xDN25" }, { component: "SPECTACLE BLIND", quantity: 1, size_dn_nps: "DN100" }, { component: "FLANGE", quantity: 1, size_dn_nps: "DN100" }]);
  assert.equal(rows[0].size_dn_nps, "DN25");
  assert.equal(withBranchFlangeSize({ component: "FLANGE", size_dn_nps: "DN100xDN25" }).size_dn_nps, "DN100xDN25");
  const route = (thin) => [c(1, "Pipe", "E", 900), c(2, "Flange", "E"), c(3, "Flange", "E", thin), c(4, "Flange", "UP", 210, { connects_from: "BRANCH:1", size_dn_nps: "DN100xDN25" })];
  assert.deepEqual(nameFromList(route(18), rows).map((x) => `${x.component} ${x.size_dn_nps}`), ["Pipe DN100", "Flange DN100", "Spectacle Blind DN100", "Flange DN25"]);
  assert.equal(nameFromList(route(90), rows)[2].component, "Flange");
});

test("Fase 6g: én flens uten mål regnes ut fra koordinatene, ellers ingenting", () => {
  const items = () => sanitizeRouteGeometry([c(1, "Flange", "E"), c(2, "Pipe", "E", 2), c(3, "Pipe", "E", 2000), c(4, "Elbow", "E-to-N"), c(5, "Pipe", "N", 700)]);
  const run = (east, north = 700, list = items()) => { const ends = [at(1, "start", 5000, 6000, 100), at(5, "end", 5000 + east, 6000 + north, 100)]; return { ends, out: placeRoute(withFlangeFromEnds(closeRoute(list, ends), ends)) }; };
  const { ends, out } = run(2097);
  assert.deepEqual([span(out[0]), out[0]._lengthSource, out[0]._needsReview, checkEndpoints(out, ends).notes.length], [95, "coordinates", true, 0]);
  assert.match(routeNotes(out, ends).notes.join(), /flens er regnet ut fra koordinatene/);
  assert.ok(!/rørlengde/.test(routeNotes(out, ends).notes.join()));
  for (const r of [run(2097, 900), run(2900), run(1900)]) assert.equal(r.out[0]._lengthSource === "coordinates", false);
});

test("Fase 6g: pakningen ytterst kan være med i koordinaten", () => {
  const items = () => sanitizeRouteGeometry([c(1, "Pipe", "DOWN", 800), c(2, "Flange", "DOWN", 90), c(3, "Flange", "DOWN", 90), c(4, "Elbow", "DOWN-to-E"), c(5, "Pipe", "E", 500), c(6, "Flange", "E", 90), c(7, "Valve", "E", 400)]);
  const thick = (east, el, quantity) => addGaskets(items(), [at(1, "start", 0, 0, 5000), at(7, "end", east, 0, 5000 - el)], [{ component: "GASKET", quantity, size_dn_nps: "DN100", description: "GSK RTJ" }]).filter((x) => x._gasket_mm).map((x) => x._gasket_mm);
  assert.deepEqual(thick(996, 983, 3), [3, 3]);
  assert.deepEqual(thick(996, 983, 2), []); // listen har ikke nok pakninger
  assert.deepEqual(thick(998, 983, 3), []);
});

test("Fase 6g: støtte uten mål er med i vurderingen, men ikke i PCF", () => {
  const run = (unplaced) => ({ json: {}, ends: { checked: 0, notes: [] }, structure: { hints: [] }, guessed: [], unplaced, missing: 0, result: { continuityIssues: [] } });
  assert.deepEqual([isBetterRun(run(1), run(0)), isBetterRun(run(1), run(1))], [true, false]);
  const { text, warnings } = toPcf(place([c(1, "Pipe", "E", 900), c(2, "Support", "E"), c(3, "Elbow", "E-to-N", null, { connects_from: "1" }), c(4, "Pipe", "N", 900)]));
  assert.ok(!/^SUPPORT/m.test(text));
  assert.match(warnings.join(), /plassen er ukjent/);
});

test("Fase 6g: bend får varekoden til raden med samme vinkel", () => {
  const model = place([c(1, "Pipe", "E", 900), c(2, "Elbow", "E-to-N"), c(3, "Pipe", "NE", 566, { skew: { N: 400, E: 400 } }), c(4, "Elbow", "N-to-UP"), c(5, "Pipe", "UP", 900)]);
  const rows = [["A90", '4" ELB 90° LR'], ["A45", '4" ELB 45° LR']].map(([item_code, description]) => ({ component: "ELBOW", quantity: 1, size_dn_nps: "DN100", item_code, description }));
  assert.deepEqual(withPcfData(model, { rows }).filter((x) => x.component === "Bend").map((x) => x.item_code), ["A45", "A90"]);
  assert.ok(!withPcfData(model, { rows: rows.map((r) => ({ ...r, description: '4" ELB' })) })[1].item_code);
});
