import test from "node:test";
import assert from "node:assert/strict";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { solveIsoRoute } from "../src/services/isoRoute.js";
import { missingGaskets } from "../src/services/gaskets.js";
import { readPageStrokes } from "../src/services/pdfVectors.js";
import { sampleRoute } from "./isoDrawing.js";
import { build, q, r } from "./revisjonHjelp.js";

/* [FASE 6-FIKS] 6z: det som ikke kommer fra AI. */
test("6z: en strek uten startpunkt stopper ikke lesingen av siden", async () => {
  const { OPS, Util } = pdfjs, path = (data) => ({ fnArray: [OPS.constructPath], argsArray: [[OPS.stroke, [new Float32Array(data)], null]] });
  const read = (data) => readPageStrokes({ getViewport: () => ({ transform: [1, 0, 0, 1, 0, 0], width: 100, height: 100 }), getOperatorList: async () => path(data) }, { OPS, Util });
  const strokes = await read([1, 10, 20, 1, 30, 20]);
  assert.ok(Array.isArray(strokes));
  assert.ok(Array.isArray(await read([4])));
});

test("6z: pakninger i listen som modellen ikke har plass til, telles", async () => {
  const comps = [q(1, 0, "Pipe", "DN100", "E", 713), q(2, 1, "Flange", "DN100", "E", 76), q(3, 2, "Valve", "DN100", "E", 305), q(4, 3, "Flange", "DN100", "E", 76)];
  const rows = [r(1, "Pipe", "DN100", 1, 713), r(2, "Flange", "DN100", 2), r(3, "Valve", "DN100"), r(4, "Gasket", "DN100", 2)];
  const m = await build(comps, { rows });
  assert.equal(missingGaskets(m.components, rows), 2);
  assert.match(m.d.info.join(), /2 pakninger i materiallisten er ikke med/);
  assert.equal(missingGaskets(m.components, rows.slice(0, 3)), 0);
});

test("6z: ulik høyde i et vannrett løp uten fallmerke meldes", () => {
  // Løpet øst stiger 15 mm mellom høydene 6000 og 6015.
  const plain = sampleRoute(), { c1, c2 } = plain.points;
  assert.match(solveIsoRoute(plain.content, plain.mto).warnings.join(), /15 mm forskjell i høyde, men er ikke merket med fall/);
  const marked = sampleRoute();
  marked.content.text((c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2 - 8, "F", -30);
  assert.ok(!/merket med fall/.test(solveIsoRoute(marked.content, marked.mto).warnings.join()));
  const level = sampleRoute({ el: 6000 });
  assert.ok(!/merket med fall/.test(solveIsoRoute(level.content, level.mto).warnings.join()));
});
