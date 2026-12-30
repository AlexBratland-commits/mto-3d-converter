import test from "node:test";
import assert from "node:assert/strict";
import { mergePages, mergeRows } from "../src/services/reupload.js";
import { classifyDescription } from "../src/services/pdfTextLayer.js";
import { normalizeComponentName, sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { modelledItems } from "../src/services/analysis.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { buildUnits } from "../src/services/units.js";

test("Fase 5s: samme skannede fil på nytt beholder liste og prosessdata", () => {
  const rows = [{ item_no: "1", source_page: "a.pdf#1" }, { item_no: "2", source_page: "a.pdf#2" }, { item_no: "3" }, { item_no: "4", source_page: "b.pdf#1" }];
  const found = [{ key: "a.pdf#1", fileName: "a.pdf", label: "a", process: null }];
  assert.deepEqual(mergeRows(rows, found).map((r) => r.item_no), ["1", "3", "4"]); // side 2 finnes ikke lenger
  assert.deepEqual(mergeRows(rows, [{ ...found[0], mto: [{ item_no: "9" }] }]).map((r) => r.item_no), ["3", "4", "9"]);
  const pages = mergePages([{ key: "a.pdf#1", fileName: "a.pdf", process: { line_no: "L" } }], found);
  assert.deepEqual([pages.length, pages[0].process.line_no], [1, "L"]);
});

test("Fase 5s: blindnav er eget navn, og støttens nummer er enhetens tag", () => {
  assert.deepEqual(["MEJ BL HUB 9Ln", "MEJ HUB S-80"].map(classifyDescription), ["Blindnav", "Hub"]);
  assert.equal(normalizeComponentName("Blindnav"), "Blindnav");
  assert.equal(modelledItems([{ component: "Blindnav" }]).length, 0);
  const units = buildUnits([{ item_no: "8", component: "Support", size_dn_nps: "DN80", quantity: 1, tag: "PS-X1-0001/A", source_page: "a" }], [{ key: "a", label: "a", annotations: [], process: {} }]);
  assert.deepEqual(units.map((u) => u.tag), ["PS-X1-0001/A"]);
});

test("Fase 5s: manglende mål ut av bendet meldes", () => {
  const c = (id, from, component, direction, len) => ({ id, connects_from: from, component, size_dn_nps: "DN40", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null });
  const start = [c("1", "START", "Pipe", "UP", 310), c("2", "1", "Elbow", "UP-to-W", 57)];
  const bad = placeRoute(sanitizeRouteGeometry([...start, c("3", "2", "Valve", "W", 220)]));
  assert.equal(bad.at(-1)._missingLeg, true);
  const good = placeRoute(sanitizeRouteGeometry([...start, c("3", "2", "Pipe", "W", 57), c("4", "3", "Valve", "W", 220), c("5", "4", "Nipple", "W", 100), c("6", "5", "Hose Coupling", "W")]));
  assert.equal(good.some((x) => x._missingLeg), false);
  assert.deepEqual([good.at(-1).end_x, good.at(-1).end_z], [-377, 367]);
});
