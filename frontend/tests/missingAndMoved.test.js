import test from "node:test";
import assert from "node:assert/strict";
import { closeRoute } from "../src/services/closure.js";
import { placeRoute } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { readExcelRows } from "../src/services/excelReader.js";

/* Oppdiktet rute i DN100. T-stykkets mål (105) er hoppet over, og 180 mm ligger på feil side av to bend. */
const c = (id, component, direction, length_mm = null, x = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm, dimension_text: length_mm ? String(length_mm) : null, ...x });
const route = (gap = 2) => sanitizeRouteGeometry([
  c(1, "Pipe", "N", 105), c(2, "Tee", "N-to-DOWN"), c(3, "Pipe", "DOWN", gap), c(4, "Pipe", "DOWN", 410), c(5, "DeckPenetration", "DOWN"), c(6, "Pipe", "DOWN", 930),
  c(7, "Pipe", "DOWN", 180), c(8, "Elbow", "DOWN-to-N"), c(9, "Pipe", "N", 2), c(10, "Pipe", "N", 1530), c(11, "Elbow", "N-to-W"), c(12, "Pipe", "W", 2570),
  c(13, "Pipe", "W", 180), c(14, "Elbow", "W-to-S"), c(15, "Pipe", "S", 720), c(16, "Elbow", "S-to-UP"), c(17, "Pipe", "UP", 640),
]);
const end = (component_id, at, east, north, el) => ({ component_id, at, east, north, el });
const down = (gap, leg = 105) => leg + gap + 410 + 930;
const ends = (d) => [end("1", "start", 1000, 1000, 9000), end("10", "end", null, null, 9000 - d), end("17", "end", 1000 - 2570, 1000 + 105 + 180 + 2 + 1530 - 180 - 720, 9000 - d + 640)];

test("Fase 6m: manglende T-mål og to flyttede mål finnes sammen, og alt flagges", () => {
  const out = placeRoute(closeRoute(route(), ends(down(2)))), last = out.find((x) => x.id === "17");
  assert.deepEqual([last.end_x, last.end_y, last.end_z], [-2570, 917, -down(2) + 640]);
  const extra = out.find((x) => x._lengthSource === "coordinates");
  assert.deepEqual([extra.length_mm, extra.connects_from, out.find((x) => x.id === "3").connects_from], [105, "2", extra.id]);
  assert.match(extra._reviewReasons.join(), /regnet ut/);
  assert.equal(out.filter((x) => x._reviewReasons?.some((r) => /andre siden av bendet/.test(r))).length, 2);
  assert.ok(!out.find((x) => x.id === "5")._unplaced); // målet hører til T-stykket, så gjennomføringen står riktig
});

test("Fase 6m: er stedet på strekket ukjent, meldes gjennomføringen", () => {
  const out = placeRoute(closeRoute(route(), ends(down(2, 333)))), mark = out.find((x) => x.id === "5");
  assert.equal(out.find((x) => x._lengthSource === "coordinates").length_mm, 333);
  assert.ok(mark._unplaced && /usikker/.test(mark._reviewReasons.join()));
});

test("Fase 6m: stemmer ikke alle koordinater, flyttes ingenting", () => {
  const wrong = ends(down(2)).map((e, i) => (i === 2 ? { ...e, east: e.east + 77 } : e));
  assert.ok(!closeRoute(route(), wrong).some((x) => x._reviewReasons?.some((r) => /andre siden av bendet/.test(r))));
});

test("Fase 6n: Excel-prosessen stenges alltid, og feil gir norsk melding", async () => {
  const file = { name: "a.xlsx", size: 10, arrayBuffer: async () => new ArrayBuffer(1) };
  const run = async (reply, f = file) => {
    const w = { stopped: 0, terminate() { this.stopped++; }, postMessage() { reply?.(this); } };
    try { return [await readExcelRows(f, { start: () => w, limitMs: 20 }), w.stopped]; } catch (e) { return [e.message, w.stopped]; }
  };
  assert.deepEqual(await run((w) => w.onmessage({ data: { rows: [{ a: 1 }] } })), [[{ a: 1 }], 1]);
  assert.deepEqual(await run(null), ["Filen tok for lang tid å lese og ble stoppet.", 1]);
  assert.match((await run((w) => w.onmessage({ data: { failed: true } })))[0], /kunne ikke leses/);
  assert.match((await run((w) => w.onerror({})))[0], /kunne ikke leses/);
  assert.match((await run(null, { ...file, size: 21 * 1024 * 1024 }))[0], /over 20 MB/);
});
