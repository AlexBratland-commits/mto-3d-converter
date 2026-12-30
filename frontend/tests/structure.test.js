import test from "node:test";
import assert from "node:assert/strict";
import { checkStructure, placeRoute } from "../src/services/routePlacement.js";
import { sanitizeRouteGeometry } from "../src/services/geometryEngine.js";

const c = (id, from, component, direction, len) => ({ id, connects_from: from, component, size_dn_nps: "DN100", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null });
const check = (items) => checkStructure(placeRoute(sanitizeRouteGeometry(items)));
const run = [c("1", "START", "Pipe", "E", 610), c("2", "1", "Olet", "UP"), c("3", "2", "Pipe", "E", 330), c("4", "3", "Tee", "E"), c("5", "4", "Pipe", "E", 910)];

test("Fase 5t: riktig rute gir ingen melding, også når olet-er sitter på hver sin side", () => {
  assert.deepEqual(check([...run, c("6", "BRANCH:4", "Flange", "UP", 210)]).notes, []);
  const both = [run[0], run[1], c("2b", "2", "Olet", "DOWN"), c("3", "2b", "Pipe", "E", 330)];
  assert.deepEqual(check(both).notes, []);
});

test("Fase 5t: T-stykke uten gren og avgreininger på samme punkt meldes", () => {
  const open = check(run);
  assert.deepEqual(open.notes, ["1 T-stykke mangler gren i modellen."]);
  assert.match(open.components.find((x) => x.id === "4")._reviewReasons.join(), /Ingenting er tegnet på grenen/);
  const stacked = check([c("1", "START", "Pipe", "E", 940), c("2", "1", "Olet", "UP"), c("4", "2", "Tee", "E"), c("5", "4", "Pipe", "E", 910), c("6", "BRANCH:4", "Pipe", "UP", 210)]);
  assert.match(stacked.notes[0], /^1 sted står to avgreininger oppå hverandre/);
  assert.equal(stacked.components.filter((x) => /samme punkt/.test(x._reviewReasons?.join())).length, 2);
});
