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

test("Fase 4: T-rør får grenpunkt, og en brutt pil følges til riktig del", () => {
  const { content: d, mto, points: { c1, c2 } } = sampleRoute();
  const at = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k];
  // T-rør midt på østløpet, 750 mm fra hjørne 1, med en gren opp på 300 mm.
  const m = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2], top = at(m, DIR.UP, 60);
  d.pipe(m, top);
  [at(m, DIR.E, -12), at(m, DIR.E, 12), at(m, DIR.UP, 12)].forEach(d.weld);
  d.dim(c1, m, DIR.N, 750, 45); d.dim(m, top, DIR.N, 300);
  // Pilen har et hull der den krysser en annen strek.
  const tip = at(m, DIR.S, 3), dir = [0.6, 0.8], p = (k) => at(tip, dir, k);
  d.text(p(45)[0] + 2, p(45)[1] + 3, "7");
  const x = p(45)[0], y = p(45)[1];
  d.line([[x, y - 5], [x + 9, y - 5], [x + 9, y + 3.7], [x, y + 3.7], [x, y - 5]]);
  d.line([p(45), p(26)]); d.line([p(20), tip]);
  const n = [-dir[1], dir[0]];
  d.line([at(at(tip, dir, 2.8), n, 0.5), tip, at(at(tip, dir, 2.8), n, -0.5)]);
  const rows = [...mto.filter((r) => r.item_no !== "2"), { item_no: "7", quantity: 1, component: "Tee", size_dn_nps: "DN200xDN100", length_mm: null, description: "TEE RED" }];
  const tee = solveIsoRoute(d, rows).components.find((c) => c.component === "Tee");
  assert.ok(tee);
  nearPoint(tee.centre, [750, 0, 1007.5]);
  near(tee.length_mm, 356, 1);
  nearPoint(tee.branch_points[0], [750, 0, 1163.5]);
  assert.match(tee._reviewReasons[0], /B16\.9/);
});

test("Fase 4: gren uten rørstrek følger oleten til koordinaten på enden", () => {
  const build = () => {
    const { content: d, mto, points: { c1, c2 } } = sampleRoute();
    const at = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k];
    const m = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2], a = at(m, DIR.UP, 40), end = at(m, DIR.UP, 62);
    d.dim(c1, m, DIR.N, 750, 45); d.dim(m, a, DIR.W, 260);
    d.label(m[0] + 60, m[1] - 90, ["7"], at(m, DIR.UP, 9), true);
    d.label(m[0] + 60, m[1] - 60, ["8"], at(m, DIR.UP, 51), true);
    d.label(m[0] - 120, m[1] - 130, ["E 10750", "N 20000", "EL +6400"], end);
    const rows = [...mto, { item_no: "7", quantity: 1, component: "Weldlet", size_dn_nps: "DN200xDN25", length_mm: null, description: "OLET" },
      { item_no: "8", quantity: 1, component: "Valve", size_dn_nps: "DN25", length_mm: null, description: "GATE" }];
    return solveIsoRoute(d, rows).components;
  };
  const parts = build(), olet = parts.find((c) => c.component === "Weldlet"), valve = parts.find((c) => c.component === "Valve");
  near(olet.length_mm, 260, 0.1);
  nearPoint(end(valve), [750, 0, 1400]);
  assert.equal(valve.connects_from, olet.id);
});

test("Fase 5: plugg settes som punkt på enden av flensen, med flagg og uten lengde", () => {
  const build = (offset) => {
    const { content: d, mto, points: { c1, c2 } } = sampleRoute();
    const at = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k];
    const m = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2], a = at(m, DIR.UP, 40), tip = at(m, DIR.UP, 62);
    d.dim(c1, m, DIR.N, 750, 45); d.dim(m, a, DIR.W, 260);
    d.label(m[0] + 60, m[1] - 90, ["7"], at(m, DIR.UP, 9), true);
    d.label(m[0] + 60, m[1] - 60, ["F8"], at(m, DIR.UP, 51), true);
    d.label(m[0] + 60, m[1] - 120, ["9"], at(tip, DIR.UP, offset), true);
    d.label(m[0] - 120, m[1] - 130, ["E 10750", "N 20000", "EL +6400"], tip);
    const row = (item_no, component, size_dn_nps) => ({ item_no, quantity: 1, component, size_dn_nps, length_mm: null, description: component });
    return solveIsoRoute(d, [...mto, row("7", "Weldlet", "DN200xDN25"), row("8", "Flange", "DN25"), row("9", "Plug", "DN20")]);
  };
  const plug = build(6).components.find((c) => c.component === "Plug");
  nearPoint(start(plug), [750, 0, 1400]);
  assert.equal(plug.length_mm, null);
  assert.equal(plug._lengthSource, "marker");
  assert.match(plug._reviewReasons[0], /ikke oppgitt/);
  // Peker pilen et annet sted, gjettes det ikke.
  assert.equal(build(24).components.some((c) => c.component === "Plug"), false);
});
