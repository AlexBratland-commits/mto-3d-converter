import test from "node:test";
import assert from "node:assert/strict";
import { solveIsoRoute, RouteError } from "../src/services/isoRoute.js";
import { arcPoints, toCad } from "../src/services/cadSegments.js";
import { sampleRoute, DIR } from "./isoDrawing.js";

const near = (a, b, tol = 0.6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const nearPoint = (p, q, tol = 2) => p.forEach((v, i) => near(v, q[i], tol));
const start = (c) => [c.start_x, c.start_y, c.start_z];
const end = (c) => [c.end_x, c.end_y, c.end_z];

test("Fase 4: retning, hjørner og bend regnes ut fra mål og nordpil", () => {
  const { content, mto } = sampleRoute();
  const { components, origin } = solveIsoRoute(content, mto);
  assert.deepEqual(components.map((c) => c.component), ["Pipe", "Bend", "Pipe", "Bend", "Pipe"]);
  assert.deepEqual(origin, { x: 10000, y: 20000, z: 5000 });
  nearPoint(components[1].centre, [0, 0, 1000]);
  nearPoint(components[3].centre, [1500, 0, 1015]);
  nearPoint(end(components[4]), [1500, 700, 1015]);
  assert.deepEqual([components[0].direction, components[2].direction, components[4].direction], ["UP", "E", "N"]);
  near(components[0].length_mm, 698); near(components[2].length_mm, 893);
  assert.ok(components.every((c) => c._lengthSource === "drawing" || c._lengthSource === "bend_zero_length"));
  components.slice(1).forEach((c, i) => { assert.equal(c.connects_from, components[i].id); nearPoint(start(c), end(components[i]), 0.5); });
  const arc = arcPoints(start(components[1]), components[1].centre, end(components[1]));
  near(arc.radius, 305);
  assert.ok(toCad(components).length > 20);
});

test("Fase 4: feil i et mål flagges, og koordinatene bestemmer ikke stille", () => {
  // Høyden på hjørne 1 er forankret i EL-etiketten. Et mål på 1000 mot EL +6040 er en motstrid.
  const { content, mto } = sampleRoute();
  content.items.find((i) => i.str === "EL +6000").str = "EL +6040";
  const { warnings } = solveIsoRoute(content, mto);
  assert.ok(warnings.some((w) => /Målet 1000 mm.*stemmer ikke.*40 mm/.test(w)));
});

test("Fase 4: rør som avviker fra kuttlengden i MTO flagges", () => {
  const { content, mto } = sampleRoute();
  const pipes = mto.map((r) => (r.item_no === "2" ? { ...r, length_mm: 640 } : r));
  const { checks, missing } = solveIsoRoute(content, pipes);
  assert.ok(checks.some((c) => /^Sum rør/.test(c.label) && !c.ok));
  assert.deepEqual(missing.map((m) => m.nr), ["2"]);
});

test("Fase 4: uten LR i MTO er bendet et punkt med flagg, ikke en gjettet radius", () => {
  const { content, mto } = sampleRoute({ description: "ELB 90 BE" });
  const bends = solveIsoRoute(content, mto).components.filter((c) => c.component === "Bend");
  assert.equal(bends.length, 2);
  bends.forEach((b) => { assert.equal(b.centre, undefined); assert.ok(b._needsReview); });
});

test("Fase 4: uten nordpil, med skrå rør eller med manglende mål blir ruten avvist", () => {
  const noNorth = sampleRoute({ options: { north: false } });
  assert.throws(() => solveIsoRoute(noNorth.content, noNorth.mto), RouteError);
  const slanted = sampleRoute();
  const { end: e } = slanted.points;
  slanted.content.pipe(e, [e[0] - 60, e[1] - 5]);
  assert.throws(() => solveIsoRoute(slanted.content, slanted.mto), /skrå rør/);
  const noDim = sampleRoute();
  noDim.content.items.splice(noDim.content.items.findIndex((i) => i.str === "1500"), 1);
  assert.throws(() => solveIsoRoute(noDim.content, noDim.mto), RouteError);
  assert.throws(() => solveIsoRoute({ strokes: [], items: [], width: 800 }, []), RouteError);
});

test("Fase 4: en rørende uten mål tegnes ikke", () => {
  const { content, mto } = sampleRoute();
  content.items.splice(content.items.findIndex((i) => i.str === "700"), 1);
  const { components, warnings } = solveIsoRoute(content, mto);
  assert.equal(components.filter((c) => c.component === "Pipe").length, 2);
  assert.ok(warnings.some((w) => /mangler mål og er ikke tegnet/.test(w)));
  assert.ok(DIR.UP);
});
