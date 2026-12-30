import test from "node:test";
import assert from "node:assert/strict";
import { closeRoute, withInchSizes } from "../src/services/closure.js";
import { checkEndpoints, placeRoute, routeNotes } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, component, direction, len, extra = {}) => ({ id: String(id), connects_from: id === 1 ? "START" : String(id - 1), component, size_dn_nps: "DN80", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null, ...extra });
const at = (component_id, where, east, north, el) => ({ component_id: String(component_id), at: where, east, north, el });
const close = (items, ends) => { const base = closeRoute(sanitizeRouteGeometry(items), ends); return { base, out: placeRoute(base), notes: checkEndpoints(placeRoute(base), ends).notes }; };
const route = (down, last = 300) => [c(1, "Pipe", "E", 500), c(2, "Elbow", "E-to-DOWN"), c(3, "Pipe", "DOWN", down), c(4, "Elbow", "DOWN-to-E"), c(5, "Pipe", "E", 400), c(6, "Elbow", "E-to-DOWN"), c(7, "Pipe", "DOWN", last)];
const ends = [at(1, "start", 0, 0, 5000), at(4, "end", null, null, 4040), at(6, "end", null, null, 4040), at(7, "end", 900, 0, 3740)];

test("Fase 5z: manglende mål regnes ut, flagges og beholder det som er lest", () => {
  const { base, out, notes } = close(route(800), ends);
  assert.deepEqual(notes, []);
  const extra = base.find((x) => x._lengthSource === "coordinates");
  assert.deepEqual([extra.length_mm, extra.connects_from, base.find((x) => x.id === "3").length_mm], [160, "3", 800]);
  assert.match(extra._reviewReasons[0], /160 mm er regnet ut fra koordinatene/);
  assert.match(routeNotes(out, ends).notes.join(), /1 rørlengde er regnet ut/);
  assert.deepEqual(placeRoute(out.map((x) => ({ ...x }))).map((x) => x.end_z), out.map((x) => x.end_z)); // samme svar om igjen
  const blank = close(route(null), ends);
  assert.deepEqual([blank.base.length, blank.base[2].length_mm, blank.notes.length], [7, 960, 0]);
});

test("Fase 5z: flertydige avvik og feil høyde på tegningen flytter ingenting", () => {
  const untouched = (items, e) => { const s = sanitizeRouteGeometry(items); assert.equal(closeRoute(s, e), s); };
  untouched(route(960), [ends[0], at(4, "end", null, null, 4300), ends[2], ends[3]]); // én høyde feil
  untouched(route(800), [ends[0], ends[3]]); // to loddrette rør, vet ikke hvilket
  untouched(route(1100), ends); // for langt: lest feil, ikke manglende
  untouched(route(800), []);
  const valve = route(800); valve.splice(3, 0, c(8, "Valve", "DOWN", 90, { connects_from: "3" })); valve[4].connects_from = "8";
  untouched(valve, ends);
});

test("Fase 5z: skrå retning finnes fra koordinatene bare når ett svar passer", () => {
  const items = (skew) => [c(1, "Pipe", "DOWN", 600), c(2, "Elbow", "DOWN"), c(3, "Pipe", "N", 424, { skew }), c(4, "Elbow", "DOWN"), c(5, "Pipe", "DOWN", 700)];
  const e = [at(1, "start", 0, 0, 5000), at(5, "end", 300, 300, 3700)];
  const { base, notes } = close(items({ N: 300, W: 300 }), e);
  assert.deepEqual([notes, base[2].skew, base[2]._computedSkew], [[], { E: 300, N: 300 }, true]);
  assert.match(base[2]._reviewReasons.join(), /E 300 og N 300/);
  const right = sanitizeRouteGeometry(items({ N: 300, E: 300 }));
  assert.equal(closeRoute(right, e), right);
  const vague = sanitizeRouteGeometry(items({ N: 300, UP: 300 }));
  assert.equal(closeRoute(vague, [e[0], at(5, "end", null, null, 3700)]), vague); // bare høyde: fire mulige svar
});

test("Fase 5z: størrelse uten tommetegn tolkes bare når den passer med røret", () => {
  const sizes = (size) => withInchSizes([c(1, "Pipe", "E", 500), c(2, "Tee", "E", null, { size_dn_nps: size })])[1].size_dn_nps;
  assert.deepEqual(["3x3", "3x1/2", "3", "4x3", "DN80"].map(sizes), ["DN80", "DN80xDN15", "DN80", "4x3", "DN80"]);
});
