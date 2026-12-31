import test from "node:test";
import assert from "node:assert/strict";
import { checkEndpoints, checkStructure, placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN80", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const place = (items) => placeRoute(sanitizeRouteGeometry(items));
const at = (component_id, where, east, north, el) => ({ component_id: String(component_id), at: where, east, north, el });

test("Fase 5x: samme feil meldes bare én gang, med målene på strekket", () => {
  const out = place([c(1, "Pipe", "E", 500), c(2, "Elbow", "E-to-DOWN"), c(3, "Pipe", "DOWN", 800), c(4, "Elbow", "DOWN-to-E"), c(5, "Pipe", "E", 400), c(6, "Elbow", "E-to-DOWN"), c(7, "Pipe", "DOWN", 300)]);
  const run = (a, b, d) => checkEndpoints(out, [at(1, "start", 0, 0, 5000), at(2, "end", null, null, 5000), at(4, "end", null, null, a), at(6, "end", null, null, b), at(7, "end", 900, 0, d)]).notes;
  assert.deepEqual(run(4200, 4200, 3900), []);
  const once = run(4040, 4040, 3740);
  assert.equal(once.length, 1);
  assert.match(once[0], /160 mm lenger ned.*Lest på strekket: opp–ned 800\./);
  const two = run(4040, 4040, 3670);
  assert.match(two[1], /70 mm lenger ned.*opp–ned 300\./);
  assert.equal(run(4040, 4200, 3900).length, 1); // bare den ene høyden er feil
});

test("Fase 5x: umulig bend flagges, og 45°-bend telles mot listen", () => {
  const route = (skew) => [c(1, "Pipe", "DOWN", 600), c(2, "Elbow", "DOWN"), c(3, "Pipe", "N", 424, { skew }), c(4, "Elbow", "DOWN"), c(5, "Pipe", "DOWN", 700)];
  assert.deepEqual(checkStructure(place(route({ N: 300, E: 300 }))).notes, []);
  const bad = checkStructure(place(route({ N: 300, UP: 300 })));
  assert.match(bad.notes[0], /2 bend har en retning som ikke er mulig/);
  assert.match(bad.components[1]._reviewReasons[0], /135°/);
  const rows = [{ quantity: 1, description: '3" ELB 45° LR S-40' }];
  assert.match(checkStructure(place(route({ N: 300, E: 300 })), rows).notes[0], /0 bend på 45°, men materiallisten har 1/);
});

test("Fase 5x: støtte uten mål varsles, og merket blir borte når det er lest", () => {
  const items = (offset_mm) => place([c(1, "Pipe", "E", 900), c(2, "Support", "E", null, { offset_mm }), c(3, "Pipe", "E", 300, { connects_from: "1" })]); // [FASE 6-FIKS] 6l: mellom to målte rør er støtten plassert
  assert.match(routeNotes(items(null)).notes.join(), /1 støtte mangler mål/);
  assert.doesNotMatch(routeNotes(items(250)).notes.join(), /støtte/);
});
