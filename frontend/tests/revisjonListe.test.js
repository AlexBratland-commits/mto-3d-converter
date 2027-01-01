import test from "node:test";
import assert from "node:assert/strict";
import { lengthColumn, parseMTORows, readLength } from "../src/services/mtoFile.js";
import { readMtoWithAI } from "../src/services/mtoReader.js";
import { checkRows } from "../src/services/rowChecks.js";
import { afterListEdit, approveRow } from "../src/services/rowEdits.js";
import { toCsv } from "../src/services/workbookExport.js";
import { checkCuts as cutCheck } from "../src/services/cutCheck.js";
import { routeNotes } from "../src/services/routePlacement.js";
import { build, q, r, why } from "./revisjonHjelp.js";

/* ── 6x ── */
const one = (row) => parseMTORows([{ Pos: 1, Komponent: "Pipe", Størrelse: "DN80", ...row }])[0];

test("6x: kolonnenavnet avgjør total, per stykk og enhet", () => {
  assert.deepEqual(["Total lengde (mm)", "Lengde pr stk (mm)", "Lengde [m]", "length_mm", "Length per piece", "Lengde (ft)", "Lengde usikker", "Antall"].map(lengthColumn).map((c) => c && [c.kind, c.factor]),
    [["total", 1], ["piece", 1], ["plain", 1000], ["plain", 1], ["piece", 1], ["plain", null], null, null]);
  const plain = one({ Antall: 3, Lengde: 600 }), total = one({ Antall: 3, "Total lengde (mm)": 1800 }), piece = one({ Antall: 3, "Lengde pr stk (mm)": 600 });
  assert.deepEqual([plain.length_mm, plain.piece_mm, !!plain._needsReview], [1800, 600, true]);
  assert.deepEqual([total.length_mm, total.piece_mm, !!total._needsReview], [1800, undefined, false]);
  assert.deepEqual([piece.length_mm, piece.piece_mm, !!piece._needsReview], [1800, 600, false]);
  assert.equal(one({ Antall: 1, "Total lengde (m)": "2,5" }).length_mm, 2500);
  assert.match(why(one({ Antall: 3, "Total lengde (mm)": 1700, "Lengde pr stk (mm)": 600 })), /1700.*1800/);
});

test("6x: lengder skrevet på norsk måte leses, og tvetydige blir tomme", () => {
  assert.deepEqual(["1 800", "1\u00a0800", "1800 mm", "2,5 m", "180 cm", "1.800,5", "1800,5", 1800].map((v) => readLength(v).mm), [1800, 1800, 1800, 2500, 1800, 1800.5, 1800.5, 1800]);
  assert.deepEqual(["1.800", "1,800", "ca 1800", "18 00", "1800/2"].map((v) => readLength(v)), Array(5).fill({ mm: null, unread: true }));
  assert.equal(readLength("1.800", 1000).mm, 1800);
  const row = one({ Antall: 1, Lengde: "1.800" });
  assert.deepEqual([row.length_mm, row._reviewReasons.length], [null, 1]);
});

test("6x: manglende, null og negativ rørlengde flagges. Antall med enhet leses", () => {
  assert.match(why(one({ Antall: 1 })), /mangler/);
  assert.match(why(one({ Antall: 1, Lengde: 0 })), /0 mm/);
  assert.match(why(one({ Antall: 1, Lengde: -300 })), /-300 mm/);
  assert.match(why(one({ Antall: 2, Lengde: 600, "Lengde usikker": "ja" })), /total eller per stykk/);
  assert.equal(one({ Antall: "3 stk", "Lengde pr stk": 600 }).length_mm, 1800);
  assert.match(why(one({ Antall: "12 m" })), /kunne ikke leses/);
  assert.deepEqual([one({ Komponent: "PIP", Antall: 613 }).length_mm, one({ Komponent: "PIP", Antall: 613 }).quantity], [613, 1]);
  assert.equal(one({ Komponent: "PIPE SUPPORT", Antall: 3 })._needsReview, undefined);
});

test("6x: AI-rad med flere rør og lengde er usikker, og kan godkjennes", async () => {
  const old = [globalThis.fetch, globalThis.window];
  globalThis.window = { location: { origin: "http://x" } };
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ item_no: "1", quantity: 3, component: "PIPE", size_dn_nps: "DN80", length_mm: 600 }] }) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  let rows;
  try { ({ rows } = await readMtoWithAI({ images: [], apiKey: "x", model: "m" })); } finally { [globalThis.fetch, globalThis.window] = old; }
  assert.deepEqual([rows[0].length_mm, rows[0].length_ambiguous], [600, true]);
  assert.match(why(rows[0]), /total eller per stykk/);
  const typed = afterListEdit({ ...rows[0], length_mm: 1800 }, ["length_mm"]);
  assert.deepEqual([typed.length_ambiguous, typed._needsReview], [false, false]);
  assert.deepEqual([approveRow(rows[0]).length_ambiguous, approveRow(rows[0])._needsReview], [false, false]);
  // Vekten kan ikke kontrolleres når lengden er usikker.
  const [w] = checkRows([{ item_no: "1", quantity: 3, component: "PIPE", size_dn_nps: "DN80", length_mm: 600, weight_kg: 20.5, length_ambiguous: true, description: '3" PIPE' }]);
  assert.ok(!/Vekten/.test(why(w)));
});

test("6z: CSV kan ikke starte en formel, og verdien er den samme når filen leses inn igjen", () => {
  const text = toCsv([{ Komponent: "=1+1", Antall: -3, Tag: "-12", Beskrivelse: "@x" }]);
  assert.match(text, /'=1\+1,-3,-12,'@x/);
  assert.equal(parseMTORows([{ Komponent: "'=HYPERLINK", Antall: 1 }])[0].component, "=HYPERLINK");
});

/* ── 6y ── */
const straight = (lengths) => lengths.flatMap((mm, i) => [q(2 * i + 1, i ? 2 * i : 0, "Pipe", "DN80", i % 2 ? "N" : "E", mm), q(2 * i + 2, 2 * i + 1, "Elbow", "DN80", i % 2 ? "N-to-E" : "E-to-N")]).slice(0, -1);
const cut = (mm, ends) => mm - ends * 114;

test("6y: flere like rør enn listen gir én melding og ingen merker", async () => {
  const lengths = [1013 - 114, ...Array(5).fill(1013), 1013 - 114].map((v) => v + 0);
  const rows = Array.from({ length: 5 }, (_, i) => r(i + 1, "Pipe", "DN80", 1, cut(1013, 2)));
  const m = await build(straight(lengths), { rows });
  assert.equal(m.components.filter((c) => c._cutOk).length, 0);
  assert.equal(m.d.drawingNotes.filter((n) => /flere like rør enn materiallisten: 7 strekk/.test(n)).length, 1);
  const ok = await build(straight(lengths), { rows: [...rows, r(6, "Pipe", "DN80", 2, 2 * cut(1013, 2), { piece_mm: cut(1013, 2) })] });
  assert.equal(ok.components.filter((c) => c._cutOk).length, 7); // to like rør på én rad teller som to
  const open = cutCheck(ok.components, [...rows, r(6, "Pipe", "DN80", 2, 1570)]);
  assert.deepEqual([open.over, open.left], [[], []]); // ukjent lengde per stykk: ingen slutning
});

test("6y: strekk som bare passer med tillegg merkes ikke", async () => {
  const lengths = [724, 938, 1046, 832, 613], rows = lengths.map((mm, i) => r(i + 1, "Pipe", "DN80", 1, cut(mm, i && i < 4 ? 2 : 1) + (i === 2 || i === 3 ? 100 : 0)));
  const m = await build(straight(lengths), { rows });
  assert.deepEqual(m.components.filter((c) => c.component === "Pipe").map((c) => !!c._cutOk), [true, true, false, false, true]);
  assert.match(m.d.drawingNotes.join(), /passer bare .* når det legges til/);
  assert.ok(!/til overs/.test(m.d.drawingNotes.join()));
});

test("6y: passer for få strekk, sies det at listen ikke kunne brukes", async () => {
  const rows = [610, 411, 3010, 1710, 2230].map((mm, i) => r(i + 1, "Pipe", "DN80", 1, mm)), m = await build(straight([724, 938, 1046, 832, 613]), { rows });
  assert.equal(m.components.filter((c) => c._cutOk).length, 0);
  assert.match(routeNotes(m.components, [], rows).info.join(), /kunne derfor ikke brukes/);
  assert.match(m.d.info.join(), /kunne derfor ikke brukes/);
});
