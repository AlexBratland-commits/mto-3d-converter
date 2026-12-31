import test from "node:test";
import assert from "node:assert/strict";
import { classifyPage, parseTitleBlock } from "../src/services/pdfTextLayer.js";

const at = (str, x, y, w = 40, angle = 0) => ({ str, x, y, w, angle });
const kind = (strings, annotations = [["VLV-10-TEST-1"]]) => classifyPage({ items: strings.map((s, i) => at(s, 10, i * 20)), annotations });

test("Fase 6c: kort P&ID-tittel er en P&ID, men en henvisning fra en iso er det ikke", () => {
  assert.equal(kind(["P&ID - COOLING WATER"]), "PID");
  assert.equal(kind(["P&ID NO", "P&ID - COOLING WATER", "ISOMETRIC DRAWING"]), "PIPING_ISO");
  assert.equal(kind(["P&ID", "P&ID NO", "SEE P&ID - COOLING WATER"]), "PIPING_ISO");
});

test("Fase 6c: linjenummeret leses under eller ved siden av etiketten, aldri fra neste etikett", () => {
  const read = (...items) => parseTitleBlock({ items });
  const label = at("LINE NO:", 100, 100), rev = at("REV.", 100, 110, 15);
  const side = read(label, rev, at("6-AB-10001-XY10-Z", 160, 99, 90));
  assert.deepEqual([side.line_no, side.piping_class], ["6-AB-10001-XY10-Z", null]);
  assert.equal(read(label, rev), null);
  assert.equal(read(label, rev, at("DATE", 160, 100)), null);
  const under = read(at("Line Number:", 100, 100, 60), at("Document Number:", 200, 100, 80), at("10-AB-20002-K1", 100, 112, 60));
  assert.deepEqual([under.line_no, under.piping_class], ["10-AB-20002-K1", "K1"]);
});
