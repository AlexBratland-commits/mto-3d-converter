import test from "node:test";
import assert from "node:assert/strict";
import { readNumbers, resolveMarks, withMarkAnswer } from "../src/services/marks.js";
import { nippoFromBranch } from "../src/services/flanges.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

/* [FASE 6-FIKS] 6q. Oppdiktet: 3000 mm rør mellom en sveiseåpning og et bend. Riktig: gjennomføring 1200 fra bendet, støtte 500 videre. */
const c = (id, component, direction, length_mm = null, x = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm, dimension_text: length_mm ? String(length_mm) : null, ...x });
const route = (parents = ["2", "2"]) => [c(1, "Pipe", "E", 2), c(2, "Pipe", "E", 3000), c(3, "Elbow", "E-to-N"), c(4, "Pipe", "N", 900), c(5, "Support", "E", null, { connects_from: parents[0] }), c(6, "DeckPenetration", "E", null, { connects_from: parents[1] })];
const x = (support, deck, order, parents) => {
  const items = route(parents), marks = [{ id: "5", ...support }, { id: "6", ...deck }];
  const out = placeRoute(sanitizeRouteGeometry(withMarkAnswer(items, resolveMarks(items, marks, order), ["5", "6"])));
  return ["5", "6"].map((id) => { const m = out.find((k) => k.id === id); return m._unplaced ? null : m.start_x; });
};
const deck = { on_pipe: "2", mm: 1200, from: "3" }, support = { on_pipe: "2", mm: 500, from: "6" };

test("Fase 6q: målet settes fra riktig ende uansett hvordan AI knytter delene", () => {
  for (const parents of [["2", "2"], ["3", "3"], ["1", "5"], ["6", "2"]]) {
    assert.deepEqual(x(support, deck, undefined, parents), [1302, 1802], parents.join());
    for (const on_pipe of ["1", null, "3"]) assert.deepEqual(x({ ...support, on_pipe }, { ...deck, on_pipe }, [{ on_pipe: "2", ids: ["5", "6"] }], parents), [1302, 1802], `${parents} ${on_pipe}`);
    assert.deepEqual(x({ mm: "500 mm", from: "START" }, deck, undefined, parents), [502, 1802]);
    assert.deepEqual(x({ mm: 500, from: "1" }, deck, undefined, parents), [502, 1802]);
  }
});

test("Fase 6q: tvetydig eller umulig svar gir ingen plass", () => {
  assert.deepEqual(x(support, deck, [{ on_pipe: "2", ids: ["6", "5"] }]), [null, null]); // rekkefølgen er i strid med målene
  assert.deepEqual(x({ mm: 500, from: null }, deck), [null, 1802]);
  assert.deepEqual(x({ mm: 500, from: "99" }, deck), [null, 1802]);
  assert.deepEqual(x({ mm: 1900, from: "6" }, deck), [null, 1802]); // utenfor røret
  assert.deepEqual(x({ mm: 500, from: "6" }, { mm: 1200, from: "5" }), [null, null]); // peker på hverandre
  assert.deepEqual(x({ mm: 500, from: "5" }, { mm: null, from: "3" }), [null, null]);
  assert.equal(readNumbers([{ id: "6", mm: 1200, from: "3" }], route()).get("6"), "1200 mm målt fra Bend DN100");
});

test("Fase 6q: nipoflange kjennes igjen også uten grenmerke", () => {
  const rows = [{ component: "Flange", size_dn_nps: "DN20", quantity: 1, _branchFlange: "DN100xDN20" }, { component: "Flange", size_dn_nps: "DN20", quantity: 1 }];
  for (const link of ["BRANCH:2", "2"]) {
    const items = [c(1, "Pipe", "E", 800), c(2, "Weldlet", "UP", null, { size_dn_nps: "DN100xDN20" }), c(3, "Pipe", "UP", 210, { size_dn_nps: "DN20", connects_from: link }), c(4, "Flange", "UP", null, { size_dn_nps: "DN20" }), c(5, "Pipe", "E", 300, { connects_from: "2" })];
    const out = nippoFromBranch(items, rows);
    assert.deepEqual(out.map((k) => [k.id, k.component, k.connects_from]), [["1", "Pipe", "START"], ["3", "Flange", "BRANCH:1"], ["4", "Flange", "3"], ["5", "Pipe", "1"]]);
  }
});
