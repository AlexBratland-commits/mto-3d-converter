import test from "node:test";
import assert from "node:assert/strict";
import { toPcf } from "../src/services/pcfExport.js";
import { parsePCF } from "../src/services/pcfImport.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { bendPcf, networkPcf } from "./fixtures.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN80", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const model = (items) => placeRoute(sanitizeRouteGeometry(items));
const read = (items) => { const out = toPcf(items); return { ...out, back: parsePCF(out.text) }; };
const of = (list, type) => list.filter((x) => x.component === type);

test("Fase 6b: rute med bend, T, olet og støtte leses tilbake sammenhengende", () => {
  const items = model([
    c(1, "Pipe", "E", 500), c(2, "Support", "E", null, { tag: "S1" }), c(3, "Pipe", "E", 500), c(4, "Tee", "E", null, { size_dn_nps: "DN80xDN50" }), c(5, "Pipe", "E", 600),
    c(6, "Elbow", "E-to-UP"), c(7, "Pipe", "UP", 900), c(8, "Weldlet", "E", null, { size_dn_nps: "DN80xDN25" }), c(9, "Pipe", "UP", 400),
    c(10, "Pipe", "N", 300, { connects_from: "BRANCH:4", size_dn_nps: "DN50" }), c(11, "Pipe", "E", 200, { connects_from: "BRANCH:8", size_dn_nps: "DN25" }),
  ]);
  const { text, warnings, back } = read(items);
  assert.match(text, /^ISOGEN-FILES ISOGEN\.FLS\r\nUNITS-BORE MM\r\nUNITS-CO-ORDS MM/);
  assert.ok(!/NaN|undefined|null/.test(text));
  assert.deepEqual([back.warnings, back.components.filter((x) => x.connects_from === "ORPHAN").length], [[], 0]);
  // T: 86 i løpet og 76 mot DN50. Bend: 114. Olet: halv ytterdiameter, 44,45.
  assert.deepEqual(of(back.components, "Pipe").map((x) => x.length_mm).sort((a, b) => a - b), [155.55, 300 - 76, 600 - 86 - 114, 1000 - 86, 900 + 400 - 114]);
  const [bend] = of(back.components, "Bend"), [tee] = of(back.components, "Tee"), [olet] = of(back.components, "Weldlet");
  assert.deepEqual([bend.bend_angle_deg, bend.centre, tee.size_dn_nps, olet.start_z, of(back.components, "Support")[0].start_x], [90, [1600, 0, 0], "DN80xDN50", 900, 500]);
  assert.deepEqual(warnings.slice(1), []); // [FASE 6-FIKS] 6l: støtten står mellom to målte rør
  assert.match(warnings[0], /høyden på oletten/);
});

test("Fase 6b: PCF inn og ut gir samme deler og ender", () => {
  for (const source of [bendPcf(), bendPcf({ bore: "8", unit: "INCH" }), networkPcf]) {
    const before = parsePCF(source).components, { back } = read(before);
    const key = (x) => [x.component, x.size_dn_nps, x.bend_angle_deg ?? "", ...["start", "end"].map((e) => ["x", "y", "z"].map((a) => Math.round(x[`${e}_${a}`] * 10) / 10 + 0).join()).sort()].join("|");
    assert.deepEqual(back.components.map(key).sort(), before.map(key).sort());
  }
});

test("Fase 6b: det som ikke kan regnes ut, gjettes ikke", () => {
  const odd = read(model([c(1, "Pipe", "E", 500), c(2, "Elbow", "E-to-UP"), c(3, "Pipe", "UP", 400)].map((x) => ({ ...x, size_dn_nps: "" }))));
  assert.ok(!/^ELBOW/m.test(odd.text));
  assert.match(odd.warnings.join(), /ikke standardmål/);
  const tight = read(model([c(1, "Pipe", "E", 500), c(2, "Elbow", "E-to-UP"), c(3, "Pipe", "UP", 100), c(4, "Elbow", "UP-to-E"), c(5, "Pipe", "E", 500)]));
  assert.match(tight.warnings.join(), /er 100 mm, men delene i endene trenger 228 mm/);
  const back = read(model([c(1, "Pipe", "E", 500), c(2, "Elbow", "E-to-UP"), c(3, "Pipe", "UP", 225), c(4, "Elbow", "UP-to-E"), c(5, "Pipe", "E", 500)]));
  assert.deepEqual([back.warnings, of(back.back.components, "Pipe").length, back.back.components.filter((x) => x.connects_from === "ORPHAN").length], [[], 2, 0]);
  assert.deepEqual(toPcf([]).warnings, []);
});
