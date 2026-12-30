import test from "node:test";
import assert from "node:assert/strict";
import { checkCuts, straightRuns } from "../src/services/cutCheck.js";
import { closeRoute } from "../src/services/closure.js";
import { placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

// DN80: 90° bend = 114 mm, T-stykke = 86 mm. Alle tall er oppdiktet.
const lengths = [1000, 700, 900, 1200, 640, 1500, 830];
const dirs = ["E", "UP", "E", "N", "E", "UP", "E"];
const route = (len = lengths) => len.flatMap((l, i) => [
  { id: `p${i}`, connects_from: i ? `b${i - 1}` : "START", component: "Pipe", size_dn_nps: "DN80", direction: dirs[i], length_mm: l, dimension_text: String(l) },
  ...(i < len.length - 1 ? [{ id: `b${i}`, connects_from: `p${i}`, component: "Elbow", size_dn_nps: "DN80", direction: `${dirs[i]}-to-${dirs[i + 1]}` }] : []),
]);
const cut = (l, i) => l - 114 * (i === 0 || i === lengths.length - 1 ? 1 : 2) - 3;
const rows = lengths.map((l, i) => ({ item_no: String(i + 1), component: "Pipe", size_dn_nps: "DN80", quantity: 1, length_mm: cut(l, i) }));
const place = (items) => placeRoute(sanitizeRouteGeometry(items));

test("Fase 6a: mål minus bend er kapplengden, og feil mål flagges", () => {
  const ok = checkCuts(place(route()), rows);
  assert.deepEqual([ok.trusted, ok.matched, ok.total, ok.bad.length], [true, 7, 7, 0]);
  const wrong = lengths.with(3, 1130), { components, notes } = routeNotes(place(route(wrong)), [], rows);
  assert.match(notes.join(), /1 rett strekk passer ikke.*1130 mm/);
  assert.deepEqual(components.filter((c) => c._reviewReasons?.some((r) => /kapplengde/.test(r))).map((c) => c.id), ["p3"]);
  assert.equal(components.find((c) => c.id === "p0")._cutOk, true);
  const fixed = routeNotes(placeRoute(components.map((c) => (c.id === "p3" ? { ...c, length_mm: 1200 } : c))), [], rows);
  assert.ok(!/kapplengde/.test(fixed.notes.join() + JSON.stringify(fixed.components.map((c) => c._reviewReasons))));
});

test("Fase 6a: summerte rør, for få rader og ukjent standardmål gir ingen flagg", () => {
  const silent = (r, items = route()) => assert.ok(!/kapplengde/.test(routeNotes(place(items), [], r).notes.join()));
  silent([{ component: "Pipe", size_dn_nps: "DN80", quantity: 1, length_mm: 6770 }]);
  silent(lengths.map((l) => ({ component: "Pipe", size_dn_nps: "DN80", quantity: 1, length_mm: l * 3 })));
  silent([]);
  assert.ok(straightRuns(place(route().map((c) => ({ ...c, size_dn_nps: "DN90" })))).every((r) => r.cut === null || r.pipes[0].size_dn_nps !== "DN90"));
});

test("Fase 6a: skjøt av to rør og fast monteringstillegg godtas", () => {
  const joined = rows.flatMap((r, i) => (i === 5 ? [{ ...r, length_mm: 800 }, { ...r, length_mm: r.length_mm - 800 }] : [r]));
  assert.equal(checkCuts(place(route()), joined).matched, 7);
  const extra = rows.map((r, i) => (i === 2 || i === 4 ? { ...r, length_mm: r.length_mm + 150 } : r));
  assert.equal(checkCuts(place(route()), extra).matched, 7);
  const once = rows.map((r, i) => (i === 2 ? { ...r, length_mm: r.length_mm + 150 } : r));
  assert.equal(checkCuts(place(route()), once).bad.length, 1);
});

test("Fase 6a: kapplengdene avgjør hvor koordinatenes manglende mål hører til", () => {
  // Tre rør mot øst mangler til sammen 60 mm. Bare listen vet at det er rør p2.
  const total = { e: 1000 + 900 + 640 + 830, n: 1200, u: 2200 };
  const ends = [{ component_id: "p0", at: "start", east: 0, north: 0, el: 0 }, { component_id: "p6", at: "end", east: total.e, north: total.n, el: total.u }];
  const items = sanitizeRouteGeometry(route(lengths.with(2, 840)));
  const out = closeRoute(items, ends, rows), added = out.find((c) => c._lengthSource === "coordinates");
  assert.deepEqual([added.length_mm, added.connects_from], [60, "p2"]);
  assert.match(added._reviewReasons.join(), /Kapplengdene i materiallisten viser/);
  assert.equal(closeRoute(items, ends), items); // uten liste: vet ikke hvilket
  assert.equal(closeRoute(items, ends, rows.map((r) => ({ ...r, length_mm: 5555 }))), items);
  assert.equal(closeRoute(items, [ends[0]], rows), items); // kapplengder alene endrer aldri et mål
});
