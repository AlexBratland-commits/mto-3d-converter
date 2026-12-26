import test from "node:test";
import assert from "node:assert/strict";
import { joinParts, toCad, toView } from "../src/services/cadSegments.js";

/* Oppdiktet rute: rør, flens, pakning (åpning), ventil, og en olet på røret. */
const part = (id, component, size, a, b, from) => ({ id, component, size_dn_nps: size, start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2], connects_from: from });
const route = () => [
  part("1", "Pipe", "DN50", [0, 0, 0], [500, 0, 0], "START"),
  part("2", "Flange", "DN50", [500.4, 0, 0], [580, 0, 0], "1"),
  part("3", "Valve", "DN50", [584, 0, 0], [800, 0, 0], "2"),
  part("4", "Weldlet", "DN50xDN25", [200, 0, 0], [200, 0, 90], "1"),
  part("5", "Reducer", "DN50xDN40", [800, 0, 0], [876, 0, 0], "3"),
  part("6", "Pipe", "DN40", [976, 0, 0], [1076, 0, 0], "5"),
];

test("Fase 5: pakningsåpning fylles og avrunding lukkes, uten at modellen endres", () => {
  const parts = route(), before = JSON.stringify(parts), joined = joinParts(parts);
  assert.equal(JSON.stringify(parts), before);
  const gaskets = joined.filter((c) => c.component === "Pakning");
  assert.equal(gaskets.length, 1);
  assert.deepEqual([gaskets[0].start_x, gaskets[0].end_x, gaskets[0].size_dn_nps], [580, 584, "DN50"]);
  assert.equal(joined[0].end_x, 500.4);
  // Et hull på 100 mm er en mangel og skal fortsatt synes.
  assert.equal(joined.find((c) => c.id === "6").start_x, 976);
});

test("Fase 5: olet har grenens størrelse, og flens og reduksjon vender riktig", () => {
  assert.equal(toCad(route()).find((c) => c.id === "4").size_dn_nps, "DN25");
  const view = toView(route());
  assert.equal(view.find((c) => c.id === "2")._face, "end");
  assert.equal(view.find((c) => c.id === "5")._smallAtStart, false);
});

test("Fase 5: vinkelventil får rundt hjørne med samme inn- og utløp", () => {
  const body = toCad([{ ...part("1", "Valve", "DN50xDN40", [0, 0, 0], [0, 140, 109], "START"), centre: [0, 0, 109] }]);
  assert.deepEqual([body[0].start_x, body[0].start_y, body[0].start_z], [0, 0, 0]);
  const last = body.at(-1);
  assert.deepEqual([last.end_x, last.end_y, last.end_z], [0, 140, 109]);
  body.slice(1).forEach((c, i) => assert.deepEqual([c.start_x, c.start_y, c.start_z], [body[i].end_x, body[i].end_y, body[i].end_z]));
  assert.ok(body.length > 10);
  assert.equal(body[0]._text, "109 + 140 mm");
});
