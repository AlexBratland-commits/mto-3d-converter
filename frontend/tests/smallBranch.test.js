import test from "node:test";
import assert from "node:assert/strict";
import { checkRows } from "../src/services/rowChecks.js";
import { checkWithOcr } from "../src/services/ocrCheck.js";
import { withInchSizes } from "../src/services/closure.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN50", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const place = (items) => placeRoute(withInchSizes(sanitizeRouteGeometry(items)));
const span = (x) => Math.round(Math.hypot(x.end_x - x.start_x, x.end_y - x.start_y, x.end_z - x.start_z));

test("Fase 6d: antall på en nippel er lengden når den har ett posisjonsnummer", () => {
  const row = (item_no, quantity) => ({ item_no, quantity, component: "PIPE NIPPLE", size_dn_nps: "DN20", description: '3/4" PIPE NIPPLE S-160' });
  const [long, few, many] = checkRows([row("8", 120), row("9", 3), row("10 11", 120)]);
  assert.deepEqual([long.component, long.quantity, long.length_mm, long._needsReview], ["Nipple", 1, 120, undefined]);
  assert.deepEqual([few.quantity, few.length_mm ?? null, many.quantity, many.length_mm ?? null], [3, null, 120, null]);
  const lines = Array.from({ length: 6 }, (_, i) => ({ ...row(String(i + 1), 110 + i), description: `3/4" PIPE NIPPLE S-160 BE/TE A790 SMLS` }));
  const { rows } = checkWithOcr(checkRows(lines), lines.map((l) => `${l.item_no} ${l.quantity} ${l.description}`).join("\n"), []);
  assert.ok(rows.every((r) => !r._needsReview && r._ocrKey));
});

test("Fase 6d: flens mellom ventil og rør tar plass fra røret, og enden flyttes ikke", () => {
  const out = place([c(1, "Pipe", "S", 500), c(2, "Flange", "S"), c(3, "Valve", "S", 380), c(4, "Flange", "S"), c(5, "Pipe", "S", 900)]);
  assert.deepEqual(out.map(span), [480, 20, 380, 20, 880]);
  assert.equal(Math.round(out.at(-1).end_y), -1780);
  const last = place([c(1, "Pipe", "S", 500), c(2, "Valve", "S", 380), c(3, "Flange", "S")]); // uten rør etter: som før
  assert.deepEqual(last.map(span), [500, 360, 20]);
});

test("Fase 6d: liten gren med alle mål lest får riktig rekkefølge, størrelse og lengde", () => {
  const small = { size_dn_nps: "DN20" };
  const out = place([
    c(1, "Pipe", "DOWN", 300), c(2, "Tee", "DOWN-to-S", null, { size_dn_nps: "2x2" }), c(3, "Pipe", "S", 400),
    c(4, "Pipe", "N", 55, { connects_from: "BRANCH:2" }), c(5, "Reducer", "N", 90, { size_dn_nps: "2x3/4" }), c(6, "Valve", "N", 120, small), c(7, "Nipple", "N", 165, small), c(8, "Flange", "N", null, small),
  ]);
  const reducer = out.find((x) => x.id === "5");
  assert.deepEqual([reducer.size_dn_nps, span(reducer), out.find((x) => x.id === "6").start_y], ["DN50xDN20", 90, 145]);
  assert.equal(Math.round(out.find((x) => x.id === "8").end_y), 55 + 90 + 120 + 165);
  assert.ok(out.every((x) => !x._estimatedLength));
  const direct = place([c(1, "Pipe", "DOWN", 300), c(2, "Tee", "DOWN-to-S", null, { size_dn_nps: "2x2" }), c(3, "Reducer", "N", null, { connects_from: "BRANCH:2", size_dn_nps: "2x3/4" })]).at(-1);
  assert.deepEqual([direct.size_dn_nps, direct._estimatedLength], ["DN50xDN20", true]);
});
