import test from "node:test";
import assert from "node:assert/strict";
import { analyzePcf, analyzeRoute } from "../src/services/analysis.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { approve, canApprove, parseSum, placeMark, readPlaces, regionAround, spindleDirections, withMarkAnswer } from "../src/services/marks.js";
import { withPcfData } from "../src/services/pcfData.js";
import { toPcf } from "../src/services/pcfExport.js";
import { placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { toStep } from "../src/services/stepSolids.js";

/* [FASE 6-FIKS] Fase 6j, bare oppdiktede tall. */
const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const route = () => [c(1, "Pipe", "E", 3000), c(2, "Elbow", "E-to-N"), c(3, "Pipe", "N", 900), c(4, "DeckPenetration", "E", null, { connects_from: "1" }), c(5, "Support", "E", null, { connects_from: "1" }), c(6, "Support", "E", null, { connects_from: "1" })];
const answer = [{ id: "4", on_pipe: "1", offset_end_mm: 1200 }, { id: "5", on_pipe: "1", offset_end_mm: 500, offset_from: "4" }, { id: "6", at_bend: "2" }];
const ids = ["4", "5", "6"];
const spot = (list, id) => { const x = list.find((k) => k.id === id); return [x.start_x, x.start_y, x.start_z]; };

test("Fase 6j: støttemål legges bare på merkene", () => {
  const out = withMarkAnswer(route(), answer, ids), placed = placeRoute(sanitizeRouteGeometry(out));
  assert.deepEqual([spot(placed, "4"), spot(placed, "5"), spot(placed, "6")], [[1800, 0, 0], [1300, 0, 0], [3000, 0, 0]]);
  assert.ok(placed.every((x) => !x._unplaced));
  assert.deepEqual(out.slice(0, 3), route().slice(0, 3));
  // Ukjent id, rør, tomt svar, begge mål samtidig og bend et annet sted endrer ingenting.
  for (const bad of [[{ id: "1", offset_mm: 5 }], [{ id: "99", offset_mm: 5 }], [{ id: "4", offset_mm: 5, offset_end_mm: 6 }], [{ id: "4", offset_mm: 5, offset_from: "3" }], [{ id: "4", offset_mm: 1200, offset_end_mm: 1200 }], [{ id: "6", at_bend: "3" }], [{ id: "4" }], null]) assert.deepEqual(withMarkAnswer(route(), bad, ids), route());
});

const analyse = async (marks) => {
  const calls = [], old = [globalThis.fetch, globalThis.window];
  globalThis.window = { location: { origin: "http://x" } };
  globalThis.fetch = async (_u, o) => {
    const isMarks = /Se BARE etter dem/.test(o.body);
    calls.push(isMarks ? "merker" : "rute");
    if (isMarks && marks === "feil") throw new Error("nede");
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(isMarks ? { marks } : { components: route(), endpoints: [] }) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  };
  try { return { calls, ...(await analyzeRoute({ images: [], apiKey: "x", model: "m" })) }; } finally { [globalThis.fetch, globalThis.window] = old; }
};

test("Fase 6j: eget spørsmål stilles én gang, og modellen beholdes når det ikke hjelper", async () => {
  const good = await analyse(answer);
  assert.equal(good.calls.filter((x) => x === "merker").length, 1);
  assert.ok(!good.components.some((x) => x._unplaced));
  assert.ok(!good.diagnostics.drawingNotes.some((n) => /mangler mål/.test(n)));
  assert.ok(!good.components.some((x) => /ny gjennomgang/.test(x._reviewReasons?.join() || "")));
  for (const bad of [[], "feil", [{ id: "4", on_pipe: "1", offset_mm: 9000 }]]) assert.equal((await analyse(bad)).components.filter((x) => x._unplaced).length, 3);
});

test("Fase 6j: mennesket plasserer en støtte med tall, også på tvers av delte rør", () => {
  assert.deepEqual(["800+300", "1 100 mm", "12,5", "a", "", "5+"].map(parseSum), [1100, 1100, 12.5, null, null, null]);
  const model = placeRoute(sanitizeRouteGeometry(withMarkAnswer(route(), answer.slice(0, 1), ids)));
  const out = placeMark(model, "5", 1700, "end");
  assert.deepEqual([spot(out, "5"), out.find((x) => x.id === "5")._unplaced, out.find((x) => x.id === "5")._needsReview], [[1300, 0, 0], undefined, false]);
  assert.deepEqual(spot(placeMark(model, "5", 2500), "5"), [2500, 0, 0]);
  assert.deepEqual([placeMark(model, "5", 3100), placeMark(model, "1", 10)], [null, null]);
  const pipes = (l) => l.filter((x) => x.component === "Pipe").map((x) => [x.id, x.start_x, x.end_x]);
  assert.deepEqual(pipes(out), pipes(model));
  assert.equal((toPcf(out).text.match(/^SUPPORT/gm) || []).length, 1); // den siste støtten mangler fortsatt mål
});

test("Fase 6j: godkjent rad er ferdig, men et mål som ikke er lest kan ikke godkjennes", () => {
  const model = [{ id: "1", component: "Pipe", length_mm: 90, _lengthSource: "coordinates", _needsReview: true, _reviewReasons: ["Kontroller"] }, { id: "2", component: "Support", _unplaced: true, _needsReview: true, _reviewReasons: ["Ukjent"] }];
  const out = approve(approve(model, "1"), "2");
  assert.deepEqual([out[0]._needsReview, out[0]._approved, out[1]._needsReview, canApprove(out[1])], [false, true, true, false]);
  assert.ok(!canApprove({ component: "Valve", length_mm: 292, _reviewReasons: ["Lengden er ikke lest. Modellen bruker standardmålet 292 mm"] }));
  assert.ok(canApprove({ component: "Flange", length_mm: 8, _lengthSource: "ASME_estimate", _reviewReasons: ["Tykkelsen på den ytterste flensen er ikke oppgitt. Modellen viser 8 mm"] }));
  assert.ok(routeNotes(model, []).notes.some((n) => /regnet ut/.test(n)) && !routeNotes(out, []).notes.some((n) => /regnet ut/.test(n)));
});

test("Fase 6j: steder på tegningen utenfor bildet eller for ukjente deler forkastes", () => {
  assert.deepEqual(readPlaces({ places: [{ id: 4, x: 250, y: 500 }, { id: "5", x: 1200, y: 5 }, { id: "9", x: 1, y: 1 }, { id: "6", x: null, y: 4 }] }, ids), { 4: { x: 0.25, y: 0.5 } });
  assert.deepEqual(readPlaces(null, ids), {});
});

test("Fase 6j: ventilmål gir omhylling i STEP, og tomme felt gir ingenting", () => {
  const step = (valve) => toStep(withPcfData(placeRoute(sanitizeRouteGeometry([c(1, "Pipe", "E", 500), c(2, "Valve", "E", 300), c(3, "Pipe", "E", 400)])).map((x) => (x.component === "Valve" && valve ? { ...x, _valve: valve } : x)), { rows: [] }));
  const solids = (r) => (r.text.match(/MANIFOLD_SOLID_BREP/g) || []).length;
  assert.deepEqual([solids(step()), solids(step({ body: 260 })), solids(step({ body: 260, height: 600, wheel: 350, direction: "UP" }))], [3, 3, 4]);
  assert.match(step({ body: 260 }).text, /CYLINDRICAL_SURFACE\('',[^,]*,130\.\)/);
  for (const direction of [undefined, "E"]) { const r = step({ height: 600, direction }); assert.equal(solids(r), 3); assert.match(r.warnings.join(), /mangler gyldig retning/); }
  assert.deepEqual(spindleDirections({ direction: "E" }), ["UP", "DOWN", "N", "S"]);
});

test("Fase 6j: deler som allerede har plass, beholder lengde og koordinater", () => {
  const at = (id, component, a, b, length_mm, _lengthSource) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction: "E", length_mm, _lengthSource, start_x: a, start_y: 7, start_z: 0, end_x: b, end_y: 7, end_z: 0 });
  const parsed = [at(1, "Pipe", 0, 500, 500, "drawing"), at(2, "Valve", 500, 1700, 1200, "drawing"), at(3, "Reducer", 1700, 1802, 102, "ASME_estimate"), at(4, "Pipe", 1802, 2000, 198, "pcf")];
  const { components, diagnostics } = analyzePcf(parsed, []);
  assert.deepEqual(components.map((x) => [x.start_x, x.end_x, x.start_y, x.length_mm]), parsed.map((x) => [x.start_x, x.end_x, 7, x.length_mm]));
  assert.ok(!components.some((x) => /standardmål/.test(x._reviewReasons?.join() || "")));
  assert.deepEqual(diagnostics.continuityIssues, []);
});

test("Fase 6l: støtte mellom to målte rør er plassert, og merker uten mål blir alltid meldt", () => {
  const lost = (list) => placeRoute(sanitizeRouteGeometry(list)).filter((x) => x._unplaced).map((x) => x.id);
  assert.deepEqual(lost([c(1, "Pipe", "E", 700), c(2, "Support", "E"), c(3, "Pipe", "E", 160)]), []);
  assert.deepEqual(lost([c(1, "Pipe", "E", 700), c(2, "DeckPenetration", "E"), c(3, "Pipe", "E", 160)]), []);
  assert.deepEqual(lost([c(1, "Pipe", "E", 3), c(2, "Support", "E"), c(3, "Pipe", "E", 160)]), ["2"]); // sveiseåpning
  assert.deepEqual(lost([c(1, "Pipe", "E", 700), c(2, "Support", "E", null, { connects_from: "1" }), c(3, "Pipe", "E", 160, { connects_from: "1" })]), ["2"]);
  assert.deepEqual(lost([c(1, "Pipe", "E", 700), c(2, "Support", "E"), c(3, "Pipe", "N", 160)]), ["2"]);
  assert.deepEqual(lost([c(1, "Pipe", "E", 700), c(2, "Support", "E"), c(3, "DeckPenetration", "E")]), ["2", "3"]);
  assert.deepEqual(lost([c(1, "Pipe", "E", 700), c(2, "Elbow", "E-to-N"), c(3, "Pipe", "N", 500), c(4, "DeckPenetration", "E", null, { connects_from: "2" }), c(5, "Support", "E", null, { connects_from: "2" })]), ["4"]);
});

test("Fase 6l: entydige svar brukes, tvetydige ikke", () => {
  const list = () => [c(1, "Pipe", "E", 2), c(2, "Pipe", "E", 3000), c(3, "Elbow", "E-to-N"), c(4, "Pipe", "N", 900), c(5, "DeckPenetration", "E", null, { connects_from: "2" })];
  const x = (m) => { const p = placeRoute(sanitizeRouteGeometry(withMarkAnswer(list(), [{ id: "5", ...m }], ["5"]))).find((k) => k.id === "5"); return p._unplaced ? null : p.start_x; };
  assert.equal(x({ on_pipe: "2", offset_end_mm: "1200 mm" }), 1802);
  assert.equal(x({ on_pipe: "2", offset_end_mm: 1200, offset_from: "3" }), 1802);
  assert.equal(x({ on_pipe: "2", offset_end_mm: 1200, offset_from: "2" }), 1802);
  assert.equal(x({ on_pipe: "2", offset_mm: 1800, offset_from: "1" }), 1802);
  assert.equal(x({ on_pipe: "2", offset_mm: 1800, offset_end_mm: 1200 }), 1802);
  assert.equal(x({ on_pipe: "1", offset_end_mm: 1200 }), 1802);
  for (const m of [{ on_pipe: "2", offset_mm: 1200, offset_end_mm: 1200 }, { on_pipe: "2", offset_mm: 1200, offset_from: "3" }, { on_pipe: "2", offset_end_mm: 1200, offset_from: "4" }, { on_pipe: "1", offset_mm: 1200 }]) assert.equal(x(m), null);
});

test("Fase 6l: uten svar zoomes det inn én gang, og et ubrukelig tall vises på raden", async () => {
  const calls = [], old = [globalThis.fetch, globalThis.window];
  const run = async (second, zoomIn) => {
    calls.length = 0;
    globalThis.window = { location: { origin: "http://x" } };
    globalThis.fetch = async (_u, o) => {
      const kind = /Se BARE etter dem/.test(o.body) ? "merker" : /Finn hvor disse/.test(o.body) ? "steder" : "rute";
      calls.push(kind);
      const json = { rute: { components: route(), endpoints: [] }, steder: { places: ids.map((id) => ({ id, x: 500, y: 500 })) }, merker: { marks: calls.filter((k) => k === "merker").length === 2 ? second : [] } }[kind];
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
    };
    try { return (await analyzeRoute({ images: [{ dataUrl: "data:," }], apiKey: "x", model: "m", zoomIn })).components; } finally { [globalThis.fetch, globalThis.window] = old; }
  };
  assert.ok(!(await run(answer, async () => "data:,")).some((x) => x._unplaced));
  assert.deepEqual(calls.filter((k) => k !== "rute"), ["merker", "steder", "merker"]);
  const unclear = (await run([{ id: "4", on_pipe: "1", offset_mm: 640, offset_end_mm: 640 }], async () => "data:,")).find((x) => x.id === "4");
  assert.ok(unclear._unplaced && unclear._reviewReasons.some((r) => /^AI leste 640 mm/.test(r)));
  assert.equal((await run([], async () => { throw new Error("nede"); })).filter((x) => x._unplaced).length, 3);
  const area = { x: 0, y: 0, w: 0.7, h: 0.86 };
  for (const p of [{ x: 0, y: 0 }, { x: 0.35, y: 0.5 }, { x: 1, y: 1 }]) { const r = regionAround(p, area); assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 0.7 + 1e-9 && r.y + r.h <= 0.86 + 1e-9 && p.x * 0.7 >= r.x && p.x * 0.7 <= r.x + r.w + 1e-9); }
});
