import test from "node:test";
import assert from "node:assert/strict";
import { placeRoute, checkEndpoints, withoutJoints } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { mergeAndCalculate } from "../src/services/analysis.js";
import { withInsulation } from "../src/services/insulation.js";

const c = (id, from, component, size_dn_nps, direction, len = null) => ({ id, connects_from: from, component, size_dn_nps, direction, length_mm: len, dimension_text: len ? String(len) : null });
const route = (extra = []) => sanitizeRouteGeometry([
  c("1", "START", "Pipe", "DN200", "E", 700), c("2", "1", "Olet", "DN200xDN80", "E"), c("3", "2", "Pipe", "DN200", "E", 400),
  c("4", "3", "Flange", "DN200", "E"), c("5", "4", "Valve", "DN200", "E", 900),
  c("6", "BRANCH:2", "Pipe", "DN80", "S", 500), c("7", "6", "Elbow", "DN80", "S-to-E"), ...extra,
]);
const placed = (extra) => new Map(placeRoute(route(extra)).map((p) => [p.id, p]));

test("Fase 5o: leste mål gir riktig ende, olet tar ingen lengde, flens ligger inni målet", () => {
  const p = placed([c("8", "7", "Valve", "DN80", "E", 300)]);
  assert.equal(p.get("5").end_x, 2000);
  assert.deepEqual([p.get("5").start_x, p.get("4").end_x, p.get("4").start_x], [1100, 1100, 1070]);
  assert.deepEqual([p.get("2").start_x, p.get("2").end_x, p.get("6").start_x, p.get("6").end_y], [700, 700, 700, -500]);
  assert.equal(p.get("8").end_x, 1000); // 300 er et rundt tall, men avskrevet
  assert.match(p.get("4")._reviewReasons.join(), /anslag på 30 mm/); // [FASE 6-FIKS] 6t: et anslag skal synes
  const result = mergeAndCalculate([], [...p.values()], { x: 0, y: 0, z: 0 });
  assert.deepEqual(result.continuityIssues, []);
  assert.equal(result.components.find((x) => x.id === "5").end_x, 2000);
});

test("Fase 5o: ulest mål flagges, og koordinatene avslører det", () => {
  const p = placed([c("8", "7", "Valve", "DN80", "E", 300), c("9", "8", "Valve", "DN80", "E")]);
  assert.match(p.get("9")._reviewReasons[0], /ikke lest/);
  const all = [...p.values()], at = (component_id, where, east, north) => ({ component_id, at: where, east, north, el: 10 });
  const good = [at("1", "start", 5000, 8000), at("5", "end", 7015, 8000)];
  assert.deepEqual(checkEndpoints(all, good), { checked: 1, notes: [], hints: [], residual: 15 });
  const bad = checkEndpoints(all, [...good, at("8", "end", 6150, 7500)]);
  assert.match(bad.notes[0], /150 mm lenger øst/);
  assert.deepEqual(checkEndpoints(all, undefined), { checked: 0, notes: [], hints: [], residual: 0 });
  assert.equal(checkEndpoints(all, [good[0], { component_id: "5", at: "end", east: null, north: null, el: null }]).checked, 0);
  assert.equal(checkEndpoints(all, [good[0], { component_id: "5", at: "end", east: null, north: null, el: 10 }]).checked, 1); // Fase 5w: bare høyde
});

test("Fase 5o: endeflens inni ventilmålet gir ikke falskt avvik", () => {
  const all = [...placed([c("8", "5", "Flange", "DN200", "E")]).values()];
  assert.deepEqual([all.at(-1).end_x, all.find((x) => x.id === "5").end_x], [2000, 1970]);
  const ends = (id) => checkEndpoints(all, [{ component_id: "1", at: "start", east: 0, north: 0, el: 0 }, { component_id: id, at: "end", east: 2025, north: 0, el: 0 }]).notes;
  assert.deepEqual([ends("5"), ends("8")], [[], []]);
});

test("Fase 5o: flens rett etter bend uten mål flagges", () => {
  const p = placed([c("8", "7", "Flange", "DN80", "E"), c("9", "8", "Valve", "DN80", "E", 310)]);
  assert.match(p.get("8")._reviewReasons[0], /ikke lest/);
  assert.equal(p.get("9").end_x - p.get("9").start_x, 310);
});

test("Fase 5o: løs rute og sirkel krasjer ikke", () => {
  assert.equal(placeRoute([{ id: "1", connects_from: "2", component: "Pipe" }, { id: "2", connects_from: "1", component: "Pipe" }])[0].start_x, undefined);
  assert.equal(placed([c("9", "77", "Pipe", "DN80", "N", 210)]).get("9").start_x, 3000);
});

test("Fase 5o: kobling og nav forklarer flenssymbolene, og ukjent isolasjon arver ikke linjen", () => {
  const issue = { component: "Flange", size: "DN200", found: 3, extra: 3 };
  const rows = [{ component: "Kobling", size_dn_nps: "DN200", quantity: 2 }, { component: "Hub", size_dn_nps: "DN200", quantity: 1 }];
  assert.deepEqual(withoutJoints([issue], rows), []);
  assert.equal(withoutJoints([issue], rows.slice(1))[0].extra, 2);
  const page = { key: "a", label: "a", process: { insulation_class: "X", insulation_thickness_mm: 40 }, annotations: [["VLV-10-HV-1"], ["INSULATION CLASS CHANGE TO PG"]] };
  const list = [{ item_no: "5", component: "Valve", size_dn_nps: "DN200", quantity: 1, tag: "10-HV-1", source_page: "a" }];
  const [valve, pipe] = withInsulation([{ component: "Valve", size_dn_nps: "DN200" }, { component: "Pipe", size_dn_nps: "DN200" }], list, page);
  assert.deepEqual([valve.insulation_thickness_mm, pipe.insulation_thickness_mm], [null, 40]);
});

test("Fase 5p: bendmål, støtte på eget mål og fall", () => {
  const items = sanitizeRouteGeometry([
    { ...c("1", "START", "Pipe", "DN80", "E", 2010), fall: "1:100", fall_direction: "with" }, { ...c("2", "1", "Support", "DN80", "E"), offset_mm: 1500 },
    c("3", "2", "Elbow", "DN80", "E-to-DOWN", 90), c("4", "3", "Pipe", "DN80", "DOWN", 410),
  ]);
  const p = placeRoute(items);
  assert.deepEqual(p.map((x) => x.component), ["Pipe", "Support", "Pipe", "Pipe", "Bend", "Pipe"]);
  assert.deepEqual([p[1].start_x, p[1].start_z], [1500, -15]);
  assert.deepEqual([p[4].start_x, p[4].start_z, p[4].length_mm], [2100, -21, null]);
  assert.deepEqual([p[5].end_x, p[5].end_z], [2100, -431]);
  assert.equal(p.filter((x) => x.component === "Pipe").reduce((n, x) => n + x.length_mm, 0), 2510);
  assert.deepEqual(mergeAndCalculate([], p, { x: 0, y: 0, z: 0 }).continuityIssues, []);
  assert.equal(items[0].length_mm, 2010); // observasjonen endres ikke
  const guess = placeRoute(sanitizeRouteGeometry([c("1", "START", "Pipe", "DN80", "E", 2010), { ...c("2", "1", "Elbow", "DN80", "E-to-DOWN", 90), dimension_text: null }]));
  assert.equal(guess.at(-1).start_x, 2010);
});
