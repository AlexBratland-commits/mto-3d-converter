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

test("Fase 5p: «Class insul. X+HT», og eneste ventil på arket får kundens tag", () => {
  const page = { key: "a", label: "Iso", process: { insulation_class: "00", insulation_thickness_mm: 0 }, annotations: [["VLV-99-VG-0001"], ["Class insul. Q70+HT", "Continuation HT cable"]] };
  const valve = { item_no: "4", component: "Valve", size_dn_nps: "DN80", quantity: 1, source_page: "a" };
  const [u, ...rest] = buildUnits([valve], [page]);
  assert.equal(rest.length, 0);
  assert.deepEqual([u.tag, u.size, u.insulation_class, u.insulation_thickness_mm], ["VLV-99-VG-0001", "DN80", "Q70+HT", null]);
  assert.match(u.heat_trace, /^Ja/);
  assert.ok(u.review.some((r) => /eneste ventil/.test(r)));
  const two = { ...page, annotations: [...page.annotations, ["Insul class R"]] };
  assert.equal(buildUnits([valve], [two])[0].heat_trace, null); // to klasser: ukjent hvilken som gjelder
  assert.equal(buildUnits([valve, { ...valve, item_no: "5" }], [page]).length, 3);
});
