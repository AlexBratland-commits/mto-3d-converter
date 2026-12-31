import test from "node:test";
import assert from "node:assert/strict";
import { closeRoute, withFlangeFromEnds } from "../src/services/closure.js";
import { dropFlangeBeforePlug, nameFromList, nippoFromBranch, withBranchFlangeSize } from "../src/services/flanges.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";
import { withPcfData } from "../src/services/pcfData.js";
import { checkEndpoints, placeRoute } from "../src/services/routePlacement.js";
import { toStep } from "../src/services/stepSolids.js";

/* [FASE 6-FIKS] Fase 6i, bare oppdiktede tall. */
const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN100", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const at = (id, s, east, north, el) => ({ component_id: String(id), at: s, east, north, el });
const end = (x) => [x.end_x, x.end_y, x.end_z];
const row = (component, quantity, size_dn_nps, description = "") => ({ component, quantity, size_dn_nps, description });

// Riktig: ned 1000, nord 200 + 2 + 900, vest 700, sør 200 + 2 + 600.
const read = () => sanitizeRouteGeometry([
  c(1, "Pipe", "DOWN", 1000), c(2, "Pipe", "DOWN", 200), c(3, "Elbow", "DOWN-to-N"), c(4, "Pipe", "N", 2), c(5, "Pipe", "N", 900), c(6, "Elbow", "N-to-W"),
  c(7, "Pipe", "W", 700), c(8, "Pipe", "W", 2), c(9, "Pipe", "W", 200), c(10, "Elbow", "W-to-S"), c(11, "Pipe", "S", 600),
]);
const ends = [at(1, "start", 5000, 5000, 5000), at(3, "end", null, null, 4000), at(11, "end", 4300, 5300, 4000)];

test("Fase 6i: mål på feil side av to bend flyttes når bare én løsning stemmer", () => {
  const out = placeRoute(closeRoute(read(), ends));
  assert.deepEqual(end(out.at(-1)), [-700, 300, -1000]);
  assert.equal(checkEndpoints(out, ends).notes.length, 0);
  assert.equal(out.map((x) => x.id).join(), "1,3,2,4,5,6,7,10,9,8,11"); // sveiseåpningen ligger ikke inntil bendet
  assert.deepEqual(out.filter((x) => /andre siden av bendet/.test(x._reviewReasons?.join())).map((x) => x.id), ["2", "9", "8"]);
});

test("Fase 6i: stemmer ingen løsning, eller stemmer flere, flyttes ingenting", () => {
  const moved = (list) => list.some((x) => /andre siden/.test(x._reviewReasons?.join() || ""));
  assert.ok(!moved(closeRoute(read(), [...ends.slice(0, 2), at(11, "end", 4300, 5200, 4100)])));
  // To like rør foran to ulike bend gir samme svar begge steder.
  const twin = sanitizeRouteGeometry([c(1, "Pipe", "E", 500), c(2, "Pipe", "E", 300), c(3, "Elbow", "E-to-N"), c(4, "Pipe", "N", 400), c(5, "Elbow", "N-to-E"), c(6, "Pipe", "E", 300), c(7, "Pipe", "E", 800)]);
  assert.ok(!moved(closeRoute(twin, [at(1, "start", 0, 0, 0), at(7, "end", 1600, 700, 0)])));
});

test("Fase 6i: brilleblind uten lest mål kjennes igjen og får tykkelse fra koordinatene", () => {
  const items = () => sanitizeRouteGeometry([c(1, "Pipe", "UP", 800), c(2, "Flange", "UP", 80), c(3, "Flange", "UP")]);
  const rows = [row("FLANGE", 1, "DN100"), row("SPECTACLE BLIND", 1, "DN100")];
  const named = nameFromList(items(), rows);
  assert.deepEqual(named.map((x) => x.component), ["Pipe", "Flange", "Spectacle Blind"]);
  assert.equal(nameFromList(items(), [row("FLANGE", 2, "DN100"), rows[1]])[2].component, "Flange");
  const size = (el, north = 0) => withFlangeFromEnds(named, [at(1, "start", 0, 0, 1000), at(3, "end", 0, north, el)])[2];
  assert.deepEqual([size(1897).length_mm, size(1897)._lengthSource], [17, "coordinates"]);
  assert.match(size(1897)._reviewReasons.join(), /Kontroller/);
  assert.ok(!(size(1897, 12)._lengthSource === "coordinates") && !(size(1950)._lengthSource === "coordinates"));
});

test("Fase 6i: flens mellom gjenget ventil og plugg tas bort, men ikke når ventilen har flenser", () => {
  const items = sanitizeRouteGeometry([c(1, "Pipe", "E", 200), c(2, "Valve", "E", 90), c(3, "Flange", "E"), c(4, "Plug", "E")]);
  const out = dropFlangeBeforePlug(items, [row("VALVE", 1, "DN100", "V-GATE BE/FTE")]);
  assert.deepEqual(out.map((x) => [x.component, x.connects_from]), [["Pipe", "START"], ["Valve", "1"], ["Plug", "2"]]);
  assert.match(out[1]._reviewReasons.join(), /tatt bort/);
  for (const text of ["V-GATE RF", "V-GATE", "V-GATE BE/RTJ"]) assert.equal(dropFlangeBeforePlug(items, [row("VALVE", 1, "DN100", text)]).length, 4);
  assert.equal(dropFlangeBeforePlug(items, []).length, 4);
});

test("Fase 6i: nipoflange lest som olet, rør og flens", () => {
  const s = { size_dn_nps: "DN20" }, o = { size_dn_nps: "DN100xDN20" };
  const items = sanitizeRouteGeometry([c(1, "Pipe", "E", 500), c(2, "Weldlet", "UP", null, o), c(3, "Pipe", "E", 400), c(4, "Pipe", "UP", 180, { ...s, connects_from: "BRANCH:2" }), c(5, "Flange", "UP", null, s)]);
  const rows = [row("FIT NIPPO FLG", 1, "DN100xDN20", "NIPPO FLG"), row("FLANGE", 1, "DN20", "BLIND")].map(withBranchFlangeSize);
  assert.deepEqual(nippoFromBranch(items, rows).map((x) => [x.id, x.component, x.connects_from]), [["1", "Pipe", "START"], ["3", "Pipe", "1"], ["4", "Flange", "BRANCH:1"], ["5", "Flange", "4"]]);
  assert.equal(nippoFromBranch(items, [...rows, row("WELDLET", 1, "DN100xDN20")]), items);
  assert.equal(nippoFromBranch(items, rows.slice(1)), items);
});

test("Fase 6i: ventil i STEP har flensskive bare der den er skrudd til en flens", () => {
  const model = (...parts) => placeRoute(sanitizeRouteGeometry(parts));
  const discs = (m) => [...toStep(withPcfData(m, { rows: [row("FLANGE", 2, "DN100", "FLG WN RF 300LB")] })).text.matchAll(/CYLINDRICAL_SURFACE\('',[^,]*,127\.5\)/g)].length;
  assert.equal(discs(model(c(1, "Pipe", "E", 500), c(2, "Flange", "E", 90), c(3, "Valve", "E", 300), c(4, "Pipe", "E", 400))), 2);
  assert.equal(discs(model(c(1, "Pipe", "E", 500), c(2, "Flange", "E", 90), c(3, "Valve", "E", 300), c(4, "Flange", "E", 90))), 4);
  assert.equal(discs(model(c(1, "Pipe", "E", 500), c(2, "Valve", "E", 300), c(3, "Pipe", "E", 400))), 0);
});
