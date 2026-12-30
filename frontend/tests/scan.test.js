import test from "node:test";
import assert from "node:assert/strict";
import { lengthFromQuantity } from "../src/services/mtoReader.js";
import { inkShare } from "../src/services/drawingRaster.js";

const pipe = (quantity, length_mm, extra) => lengthFromQuantity({ component: "PIPE", quantity, length_mm, ...extra });

test("Fase 5l: rørlengde i antallskolonnen blir lengde, med flagg", () => {
  const row = pipe(777, null);
  assert.deepEqual([row.quantity, row.length_mm, row._needsReview], [1, 777, true]);
  assert.deepEqual([pipe(777, 777).quantity, pipe(777, 777)._needsReview], [1, undefined]);
  assert.deepEqual([pipe(777, 300).quantity, pipe(777, 300)._needsReview], [777, true]);
  assert.equal(pipe(2, null).quantity, 2);
  assert.equal(pipe(777, null, { length_ambiguous: true }).length_mm, null);
  assert.equal(lengthFromQuantity({ component: "STUD BOLT", quantity: 64, length_mm: null }).quantity, 64);
});

test("Fase 5l: hvitt ark har ikke blekk", () => {
  assert.equal(inkShare({ data: new Uint8ClampedArray(400).fill(255) }), 0);
  assert.equal(inkShare({ data: new Uint8ClampedArray(400) }), 1);
});
