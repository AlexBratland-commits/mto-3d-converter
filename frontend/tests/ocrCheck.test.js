import test from "node:test";
import assert from "node:assert/strict";
import { checkWithOcr, ocrKey, splitLine } from "../src/services/ocrCheck.js";

const row = (item_no, component, size_raw, size_dn_nps, quantity, description, length_mm = null) => ({ item_no, component, size_raw, size_dn_nps, quantity, length_mm, description });
const rows = [
  row("1", "Pipe", '3"', "DN80", 1, '3" PIPE S-40 BE A106 GR.B SMLS', 1410),
  row("2", "Pipe", '3"', "DN80", 1, '3" PIPE S-40 BE A106 GR.B SMLS', 560),
  row("3 4", "Bend", '3"', "DN80", 2, '3" ELB 90° LR S-40 BE A234 WPB'),
  row("5", "Weldlet", '3x1"', "DN80xDN25", 1, '3x1" OLET WOL S-40/S-80 BE A105'),
  row("6", "Flange", '3"', "DN80", 1, '3" FLG WN S-40 BE/RF 300LB A105'),
];
// Slik OCR faktisk skriver: ° for tommetegn, sammenslåtte posisjoner, $ for S og vekt bakerst.
const text = `NO QTY --- MATERIAL --- WT
1      1410  3" PIPE S-40 BE A106 GR.B SMLS      15.90 PIP001
2       560 3° PIPE $-40 BE A106 GR.B SMLS        6.31  PIPO01
34        2  3* ELB 90° LR S-40 BE A234 WPB       4.10
[5        1  3x1" OLET WoL S-40/5-80 BE A105      0.20
6         1  3" FLG WN S-40 BE/RF 300LB A105     8.00
          1  PIPING SPOOL X-1                     34.51`;
const change = (i, patch) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r));

test("Fase 5v: riktig liste bekreftes selv om OCR leser enkelttegn feil", () => {
  const { rows: out, confirmed, trusted, missing } = checkWithOcr(rows, text);
  assert.deepEqual([confirmed, trusted, missing], [5, true, []]);
  assert.ok(out.every((r) => r._ocrKey === ocrKey(r) && !r._needsReview));
  assert.notEqual(ocrKey({ ...out[0], length_mm: 1400 }), out[0]._ocrKey); // endret etterpå
  assert.deepEqual(splitLine('7 8  2 1/2" PLUG HEX').head, ["7", "8", "2", "1/2"]);
});

test("Fase 5v: feil lengde, antall og størrelse flagges, men rettes aldri", () => {
  const long = checkWithOcr(change(1, { length_mm: 580 }), text).rows[1];
  assert.deepEqual([long.length_mm, long._ocrKey], [580, undefined]);
  assert.match(long._reviewReasons[0], /OCR leser 560, AI leser 580/);
  assert.match(checkWithOcr(change(2, { quantity: 3 }), text).rows[2]._reviewReasons[0], /OCR leser 2, AI leser 3/);
  assert.match(checkWithOcr(change(4, { size_raw: '8"', size_dn_nps: "DN200", description: '8" FLG WN S-40 BE/RF 300LB A105' }), text).rows[4]._reviewReasons[0], /OCR leser størrelse 3"/);
});

test("Fase 5v: tommetegn lest som siffer gir ikke falskt varsel", () => {
  const out = checkWithOcr(rows, text.replace('6         1  3" FLG', "6         1  37 FLG")).rows[4];
  assert.deepEqual([out._ocrKey, out._needsReview], [undefined, undefined]);
});

test("Fase 5v: utelatt rad meldes, og uleselig OCR sier ikke noe om radene", () => {
  assert.match(checkWithOcr(rows.filter((_, i) => i !== 4), text).missing[0], /^6 1 3 FLG WN/);
  assert.deepEqual(checkWithOcr(rows.filter((_, i) => i !== 4), text, [6]).missing, []); // strøket over
  const poor = checkWithOcr(change(1, { length_mm: 580 }), text.split("\n").slice(0, 3).join("\n"));
  assert.equal(poor.trusted, false);
  assert.ok(poor.rows.every((r) => !r._needsReview));
  assert.equal(checkWithOcr(rows, "").trusted, false);
});
