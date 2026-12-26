import test from "node:test";
import assert from "node:assert/strict";
import { valveBranchDN } from "../src/services/parseUtils.js";
import { buildUnits } from "../src/services/units.js";
import { addHiddenGaskets } from "../src/services/isoRoute.js";

test("Fase 5j: avgreining på ventil varsles, men ikke for sikkerhetsventil", () => {
  assert.equal(valveBranchDN({ size_dn_nps: "DN200xDN25" }), 25);
  assert.equal(valveBranchDN({ size_dn_nps: "DN200" }), null);
  assert.equal(valveBranchDN({ size_dn_nps: "DN50xDN40" }), null);
  assert.equal(valveBranchDN({ size_dn_nps: "DN200xDN100", description: "Safety Relief Valve" }), null);
  const [unit] = buildUnits([{ item_no: "1", component: "Valve", size_dn_nps: "DN200xDN25", quantity: 1, tag: "99XV0001" }]);
  assert.ok(unit.review.includes("Har avgreining DN25"));
});

const part = (component, a, b, extra = {}) => ({ component, size_dn_nps: "DN200", a: [a, 0, 0], b: [b, 0, 0], length_mm: b - a, _review: [], ...extra });
const run = (second = 150, quantity = 2) => {
  const out = [part("Flange", 0, 150), part("Valve", 150, 755), part("Flange", 760, 760 + second)], joints = [];
  addHiddenGaskets(out, joints, [{ component: "Gasket", size_dn_nps: "DN200", quantity }]);
  return { valve: out[1], joints };
};

test("Fase 5j: skjult pakning trekkes fra ventillengden når listen har to like", () => {
  const { valve, joints } = run();
  assert.deepEqual([valve.a[0], valve.b[0], valve.length_mm], [155, 755, 600]);
  assert.equal(joints.length, 1);
  assert.match(valve._review[0], /Pakningen på 5 mm/);
});

test("Fase 5j: uten sikkert grunnlag endres ikke ventilen", () => {
  assert.equal(run(155).valve.length_mm, 605); // ulike flenser
  assert.equal(run(150, 1).valve.length_mm, 605); // bare én pakning i listen
});
