import test from "node:test";
import assert from "node:assert/strict";
import { withInsulation, insulationSummary } from "../src/services/insulation.js";

const rows = [
  { item_no: "1", component: "Pipe", size_dn_nps: "DN50", quantity: 1, source_page: "k" },
  { item_no: "2", component: "Valve", size_dn_nps: "DN50", quantity: 1, tag: "99XV0001", source_page: "k" },
  { item_no: "3", component: "Valve", size_dn_nps: "DN50", quantity: 1, tag: "99XV0002", source_page: "k" },
];
const comps = [...rows, { item_no: "4", component: "Support" }];
const page = { key: "k", label: "ark", annotations: [["99XV0002", "Klasse 7"]], process: { insulation_class: "02", insulation_thickness_mm: 40 } };

test("Fase 5h: tykkelsen kommer fra arket, og ukjent klasse gir null", () => {
  const out = withInsulation(comps, rows, page);
  assert.deepEqual(out.map((c) => c.insulation_thickness_mm), [40, 40, null, null]);
  assert.deepEqual(insulationSummary(out), { thicknesses: [40], missing: ["99XV0002"] });
});

test("Fase 5h: uten tittelfelt gjettes ingen tykkelse", () => {
  assert.equal(withInsulation(comps, rows, { key: "k" }), comps);
  assert.deepEqual(insulationSummary(comps), { thicknesses: [], missing: [] });
});

test("Fase 5h: kundens merking på P&ID-siden gjelder også i modellen", () => {
  const iso = { ...page, annotations: [] }, pid = { key: "p", label: "pid", annotations: [["99XV0002", "Klasse 7"]] };
  assert.deepEqual(withInsulation(comps, rows, iso, [pid, iso]).map((c) => c.insulation_thickness_mm), [40, 40, null, null]);
});
