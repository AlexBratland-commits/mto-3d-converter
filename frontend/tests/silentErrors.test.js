import test from "node:test";
import assert from "node:assert/strict";
import { checkCuts } from "../src/services/cutCheck.js";
import { modelledItems } from "../src/services/analysis.js";
import { cutHints, placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { isGuess, reviewReasons } from "../src/services/marks.js";

/* [FASE 6-FIKS] 6o. DN80: 90° bend = 114 mm. Alle tall er oppdiktet. */
const dirs = ["E", "UP", "E", "N", "E", "UP", "E"], lengths = [1000, 700, 900, 1200, 640, 1500, 830];
const route = (len = lengths, d = dirs) => len.flatMap((l, i) => [
  { id: `p${i}`, connects_from: i ? `b${i - 1}` : "START", component: "Pipe", size_dn_nps: "DN80", direction: d[i], length_mm: l, dimension_text: String(l) },
  ...(i < len.length - 1 ? [{ id: `b${i}`, connects_from: `p${i}`, component: "Elbow", size_dn_nps: "DN80", direction: `${d[i]}-to-${d[i + 1]}` }] : []),
]);
const rows = lengths.map((l, i) => ({ item_no: String(i + 1), component: "Pipe", size_dn_nps: "DN80", quantity: 1, length_mm: l - 114 * (i === 0 || i === 6 ? 1 : 2) - 3 }));
const place = (items) => placeRoute(sanitizeRouteGeometry(items));
const notes = (items, ends = [], list = rows) => routeNotes(place(items), ends, list).notes.join("\n");

test("Fase 6o: et rør som er hoppet over, meldes fra materiallisten", () => {
  assert.doesNotMatch(notes(route()), /finnes ikke igjen/);
  // Strekk 3 (E) mangler: ruten går fra UP rett til N.
  const short = route(lengths.toSpliced(2, 1), dirs.toSpliced(2, 1));
  assert.match(notes(short), /Et rør i materiallisten finnes ikke igjen i modellen: DN80, 669 mm/);
  assert.match(cutHints(checkCuts(place(short), rows)).join(), /DN80 på 669 mm/);
  assert.doesNotMatch(notes(short, [], [...rows, { component: "BASE PLATE", size_dn_nps: "DN80", quantity: 1 }]), /finnes ikke igjen/);
  assert.doesNotMatch(notes(short, [], modelledItems([...rows, { component: "BASE PLATE", size_dn_nps: "DN80", quantity: 1 }])), /finnes ikke igjen/);
  // Kan ett strekk ikke kontrolleres, vet vi ikke om røret mangler.
  assert.doesNotMatch(notes(short.map((c) => (c.id === "p1" ? { ...c, length_mm: null, dimension_text: null } : c))), /finnes ikke igjen/);
});

test("Fase 6o: monteringstillegg er bare bekreftet når koordinater ligger på begge sider", () => {
  const extra = route(lengths.with(3, 1400)); // 200 mm lengre enn kapplengden
  const end = (component_id, at, p) => ({ component_id, at, east: 5000 + p[0], north: 6000 + p[1], el: 700 + p[2] });
  const at = (id) => { const c = place(extra).find((x) => x.id === id); return [c.end_x, c.end_y, c.end_z]; };
  assert.doesNotMatch(notes(extra, [end("p0", "start", [0, 0, 0]), end("p6", "end", at("p6"))]), /passer ikke med kapplengdene/);
  assert.match(notes(extra, [end("p0", "start", [0, 0, 0]), end("p2", "end", at("p2"))]), /1 rett strekk passer ikke/);
});

test("Fase 6o: rundt tall som er skrevet av og passer med kapplengden, er ikke gjettet", () => {
  const r = { length_mm: 100, dimension_text: "100", _suspiciousLength: true, _cutOk: true };
  assert.deepEqual([isGuess(r), reviewReasons(r)], [false, []]);
  assert.ok(isGuess({ ...r, dimension_text: null }) && isGuess({ ...r, _cutOk: undefined }));
});
