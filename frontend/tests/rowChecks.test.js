import test from "node:test";
import assert from "node:assert/strict";
import { checkRows, impliedWall } from "../src/services/rowChecks.js";

const row = (o) => ({ item_no: "1", quantity: 1, component: "PIPE", size_dn_nps: "DN250", length_mm: null, description: "", ...o });
const one = (o) => checkRows([row(o)])[0];

test("Fase 5m: størrelsen i avskriften går foran, med flagg", () => {
  const r = one({ component: "ELB", description: '3" ELB 90 LR S-40S' });
  assert.deepEqual([r.component, r.size_dn_nps, r._needsReview], ["Bend", "DN80", true]);
  assert.equal(one({ component: "ELB", size_dn_nps: "DN80", description: '3" ELB 90 LR' })._needsReview, undefined);
  assert.equal(one({ component: "OLET", size_dn_nps: "DN250xDN80", description: '10x3" OLET WOL' })._needsReview, undefined);
});

test("Fase 5m: vekten avslører feil rørstørrelse", () => {
  // DN80 med 5,49 mm vegg veier 11,3 kg/m
  assert.ok(Math.abs(impliedWall(88.9, 11.29) - 5.49) < 0.02);
  assert.match(one({ length_mm: 500, weight_kg: 5.65 })._reviewReasons[0], /passer ikke/);
  assert.equal(one({ size_dn_nps: "DN80", length_mm: 500, weight_kg: 5.65 })._needsReview, undefined);
});

test("Fase 5m: støtte, kobling og antall", () => {
  const [ring, valve, support, clamp] = checkRows([
    row({ item_no: "4 5", quantity: 2, component: "RTJ", description: '10" MEJ TECHLOK SEAL RING' }),
    row({ item_no: "6", quantity: 2, component: "ACTUATED VALVE", description: '10" ACTUATED VALVE' }),
    row({ item_no: "7", component: "PIPE SUPPORT", description: '10"Pipe Support' }),
    row({ item_no: "8", component: "CLAMP", description: '10" MEJ CLAMP' }),
  ]);
  assert.deepEqual([ring.component, valve.component, support.component, clamp.component], ["Gasket", "Valve", "Support", "Kobling"]);
  assert.equal(ring._needsReview, undefined);
  assert.match(valve._reviewReasons[0], /Antall 2, men 1/);
});
