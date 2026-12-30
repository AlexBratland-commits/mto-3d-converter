import test from "node:test";
import assert from "node:assert/strict";
import { buildUnits } from "../src/services/units.js";

const pages = [
  { key: "p", label: "P&ID", annotations: [["VLV-99-XV-0001"], ["FLG-99-0002/N1"]] },
  { key: "i", label: "Iso", annotations: [["VLV- 99-XV-0001", "VLV-99-XV-0003"], ["INSULATION CLASS CHANGE TO PG", "verify on site if needed"]] },
];

test("Fase 5k: samme tag med og uten mellomrom er én enhet, og boksen kan ha flere tagger", () => {
  const units = buildUnits([], pages);
  assert.deepEqual(units.map((u) => u.tag).sort(), ["FLG-99-0002/N1", "VLV-99-XV-0001", "VLV-99-XV-0003"]);
  const valve = units.find((u) => u.tag === "VLV-99-XV-0001");
  assert.equal(valve.insulation_class, "PG");
  assert.deepEqual(valve.pages, ["P&ID", "Iso"]);
  assert.ok(valve.review.some((r) => /bekreftes på stedet/.test(r)));
});
