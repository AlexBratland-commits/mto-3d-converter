import test from "node:test";
import assert from "node:assert/strict";
import { parseAnswer, sanitizeMTOData } from "../src/services/parseUtils.js";
import { normalizeComponentName, readDimension, validateDimensionText } from "../src/services/geometryEngine.js";
import { modelledItems, openFindings, recheck } from "../src/services/modelCheck.js";
import { applyLengthEdits } from "../src/services/routePlacement.js";
import { newModelRow } from "../src/services/rowEdits.js";
import { placeMark } from "../src/services/marks.js";
import { elbowKind, elbowReach } from "../src/services/fittings.js";
import { parsePCF } from "../src/services/pcfImport.js";
import { toPcf } from "../src/services/pcfExport.js";
import { withPcfData } from "../src/services/pcfData.js";
import { blocks, build, ep, q, r, why } from "./revisjonHjelp.js";

/* ── 6r ── */
const plain = () => [q(1, 0, "Flange", "DN100", "E", 76), q(2, 1, "Pipe", "DN100", "E", 713), q(3, 2, "Reducer", "DN100xDN80", "E", 102), q(4, 3, "Pipe", "DN80", "E", 617)];
const plainRows = () => [r(1, "Flange", "DN100"), r(2, "Pipe", "DN100", 1, 713), r(3, "Reducer", "DN100xDN80"), r(4, "Pipe", "DN80", 1, 617)];
const ends = [ep(1, "start", 0, 0, 0), ep(4, "end", 1508, 0, 0)];

test("6r: riktig modell er grønn, og uten liste er den ikke kontrollert", async () => {
  const ok = await build(plain(), { rows: plainRows(), endpoints: ends });
  assert.equal(ok.d.reconciliationStatus, "safe", JSON.stringify(ok.d));
  assert.deepEqual(openFindings(ok.d, plainRows()), []);
  const bare = await build(plain(), { endpoints: ends });
  assert.equal(bare.d.reconciliationStatus, "unchecked");
  assert.match(openFindings(bare.d).join(), /ikke kontrollert mot en materialliste/);
});

test("6r: feil rør og for mange deler er avvik", async () => {
  const wrong = await build([q(1, 0, "Pipe", "DN80", "E", 1800)], { rows: [r(1, "Pipe", "DN100", 1, 613)] });
  assert.equal(wrong.d.reconciliationStatus, "deviation");
  assert.equal(wrong.d.pipeIssues.length, 2);
  const long = await build(plain(), { rows: plainRows().map((x) => (x.item_no === "4" ? { ...x, length_mm: 517 } : x)), endpoints: ends });
  assert.match(long.d.pipeIssues.join(), /DN80: 517 mm i materiallisten, 617 mm i modellen \(100 mm mer\)/);
  const many = await build([q(1, 0, "Flange", "DN100", "E", 76), q(2, 1, "Pipe", "DN100", "E", 713), q(3, 2, "Flange", "DN100", "E", 76), q(4, 3, "Flange", "DN100", "E", 76), q(5, 4, "Pipe", "DN100", "E", 617), q(6, 5, "Flange", "DN100", "E", 76)], { rows: [r(1, "Flange", "DN100", 2), r(2, "Pipe", "DN100", 1, 1330)] });
  assert.deepEqual(many.d.extraIssues.map((i) => [i.component, i.expected, i.found, i.extra]), [["Flange", 2, 4, 2]]);
  assert.equal(many.d.reconciliationStatus, "deviation");
});

test("6r: en slettet del gir mangel og hull når tabellen lagres", async () => {
  const m = await build(plain(), { rows: plainRows(), endpoints: ends });
  const left = m.components.filter((c) => c.id !== "3"), d = recheck(left, m.d, plainRows());
  assert.deepEqual(d.lomIssues.map((i) => i.component), ["Reducer"]);
  assert.match(d.topologyWarnings.join(), /henger på nr\. 3, som ikke finnes/);
  assert.equal(d.reconciliationStatus, "deviation");
  const moved = m.components.map((c) => (c.id === "4" ? { ...c, start_x: c.start_x + 40, end_x: c.end_x + 40 } : c));
  assert.deepEqual(recheck(moved, m.d, plainRows()).continuityIssues.map((i) => i.gap), [40]);
});

test("6r: usikker lengde i listen sier «ikke kontrollert», ikke grønt", async () => {
  const m = await build(plain(), { rows: plainRows().map((x) => (x.item_no === "2" ? { ...x, length_ambiguous: true } : x)), endpoints: ends });
  assert.match(m.d.pipeIssues.join(), /DN100 er ikke kontrollert mot listen/);
  assert.notEqual(m.d.reconciliationStatus, "safe");
  assert.equal(modelledItems([r(1, "BASE PLATE", "")]).length, 0);
});

/* ── 6s ── */
test("6s: ny rad med lengde får koordinater og kommer riktig i PCF", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "E", 913)], { endpoints: [ep(1, "start", 0, 0, 0), ep(1, "end", 913, 0, 0)] });
  const row = newModelRow(m.components);
  assert.deepEqual([row.connects_from, row.length_mm, row.start_x, row.end_x, row.direction], ["1", null, 913, 913, "E"]);
  const out = applyLengthEdits(m.components, [...m.components, { ...row, length_mm: 750 }]);
  assert.deepEqual([out[1].start_x, out[1].end_x, out[1].length_mm, out[1]._isNew], [913, 1663, 750, undefined]);
  assert.deepEqual(blocks(toPcf(out).text, "PIPE")[0].map((p) => p[1]), [0, 1663]); // like rør etter hverandre skrives som ett
  const blank = applyLengthEdits(m.components, [...m.components, row])[1];
  assert.ok(blank._needsLengthReview);
  assert.equal(recheck([m.components[0], blank], m.d, []).reconciliationStatus, "deviation");
});

test("6s: lengde på umålt overgang «8x6» regnes fra det den faktisk har i modellen", async () => {
  const m = await build([q(1, 0, "Pipe", "DN200", "E", 1013), q(2, 1, "Reducer", "8x6", "E"), q(3, 2, "Pipe", "DN150", "E", 517)]);
  const out = applyLengthEdits(m.components, m.components.map((c) => (c.component === "Reducer" ? { ...c, length_mm: 161 } : c)));
  const span = (i) => out[i].end_x - out[i].start_x;
  assert.deepEqual([span(0), span(1), span(2), out[2].start_x], [1013, 161, 517, 1174]);
});

test("6s: ny retning og nye koordinater flytter det som henger på", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "E", 613), q(2, 1, "Valve", "DN80", "E", 283), q(3, 2, "Pipe", "DN80", "E", 417)]);
  const turned = applyLengthEdits(m.components, m.components.map((c) => (c.id === "1" ? { ...c, direction: "N" } : c)));
  assert.deepEqual([turned[0].end_x, turned[0].end_y, turned[1].start_x, turned[1].start_y], [0, 613, 0, 613]);
  const typed = applyLengthEdits(m.components, m.components.map((c) => (c.id === "1" ? { ...c, end_x: 700 } : c)));
  assert.deepEqual([typed[0].length_mm, typed[1].start_x, typed[2].end_x], [700, 700, 1400]);
  const bend = applyLengthEdits([{ ...m.components[0], component: "Bend", end_x: 0 }], [{ ...m.components[0], component: "Bend", end_x: 0, length_mm: 90 }]);
  assert.match(why(bend[0]), /ble ikke brukt/);
});

test("6s: støtte plassert for hånd beholder målet sitt når røret endres", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "E", 1013), q(2, 1, "Support", "DN80", "E")]);
  for (const [from, want] of [["start", 500], ["end", 1013]]) {
    const placed = placeMark(m.components, "2", 500, from);
    const first = placed.find((c) => c.component === "Pipe");
    const out = applyLengthEdits(placed, placed.map((c) => (c.id === first.id ? { ...c, length_mm: Number(c.length_mm) + 500 } : c)));
    assert.equal(Math.round(out.find((c) => c.component === "Support").start_x), want, from);
    assert.equal(Math.max(...out.map((c) => c.end_x)), 1513);
  }
});

/* ── 6t ── */
test("6t: umålt flens får mål for riktig trykklasse, og CL600 sier fra om tetningsflaten", async () => {
  const flange = (cl) => build([q(1, 0, "Pipe", "DN80", "E", 823), q(2, 1, "Flange", "DN80", "E")], { rows: [r(1, "Pipe", "DN80", 1, 745), r(2, "Flange", "DN80", 1, null, { description: `FLANGE WN RF CL${cl}`, rating: `${cl}LB` })] });
  const low = await flange(300), high = await flange(600);
  assert.deepEqual([low.c(2).length_mm, low.c(1).end_x, low.c(2).end_x], [78, 745, 823]);
  assert.match(low.d.info.join(), /standarden \(ASME B16\.5\).*CL300 78 mm/);
  assert.equal(high.c(2).length_mm, 83);
  assert.match(why(high.c(2)), /tetningsflaten kommer i tillegg/);
  const unknown = await build([q(1, 0, "Pipe", "DN80", "E", 823), q(2, 1, "Flange", "DN80", "E")]);
  assert.match(why(unknown.c(2)), /anslag på \d+ mm/);
});

test("6t: flenslengde lånes ikke mellom ulike trykklasser", async () => {
  const m = await build([q(1, 0, "Flange", "DN80", "E", 78, { rating: "300LB" }), q(2, 1, "Pipe", "DN80", "E", 823), q(3, 2, "Flange", "DN80", "E", 78, { rating: "300LB" }), q(4, 3, "Pipe", "DN80", "E", 659), q(5, 4, "Flange", "DN80", "E", null, { rating: "600LB" })]);
  assert.notEqual(m.c(5).length_mm, 78);
  assert.ok(why(m.c(5)));
});

test("6t: for kort avstand mellom bend gir ikke hull, og det meldes i begge filer", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "E", 713), q(2, 1, "Elbow", "DN80", "E-to-N"), q(3, 2, "Pipe", "DN80", "N", 220), q(4, 3, "Elbow", "DN80", "N-to-E"), q(5, 4, "Pipe", "DN80", "E", 517)]);
  const { pcf, step } = m.files(), [a, b] = blocks(pcf.text, "ELBOW");
  assert.deepEqual(a[1], b[0]); // bendene møtes i samme punkt
  assert.match(pcf.warnings.join(), /220 mm, men delene i endene trenger 228 mm/);
  assert.match(step.warnings.join(), /220 mm/);
  assert.equal((step.text.match(/MANIFOLD_SOLID_BREP/g) || []).length, 6); // to rør, to bend og to rette ender
});

test("6t: røret kortere enn bendet flytter ikke flensen bak", async () => {
  const m = await build([q(1, 0, "Pipe", "DN100", "E", 1013), q(2, 1, "Elbow", "DN100", "E-to-N"), q(3, 2, "Pipe", "DN100", "N", 144), q(4, 3, "Flange", "DN100", "N", 76)]);
  const { pcf } = m.files();
  assert.deepEqual(blocks(pcf.text, "ELBOW")[0][1].slice(1, 4), [1013, 144, 0]);
  assert.deepEqual(blocks(pcf.text, "FLANGE")[0].map((p) => p[2]), [144, 220]);
});

test("6t: ventil rett på et bend kortes ikke stille", async () => {
  const m = await build([q(1, 0, "Valve", "DN80", "E", 251), q(2, 1, "Elbow", "DN80", "E-to-N"), q(3, 2, "Pipe", "DN80", "N", 541)]);
  const { pcf, step } = m.files();
  [pcf, step].forEach((f) => assert.match(f.warnings.join(), /målt til 251 mm .* tar 114 mm, så delen er 137 mm/));
});

test("6t: kort radius og 3D leses fra beskrivelsen", async () => {
  assert.deepEqual(["ELBOW 90 SR A234", "ELB LR 90", "BEND 3D 90", "BEND 1.5D", "ELBOW 90 A403", "SR/LR"].map((t) => elbowKind(t)), ["SR", "LR", "3D", "LR", null, null]);
  assert.deepEqual([elbowReach(100, 90), elbowReach(100, 90, "SR"), elbowReach(100, 45, "SR"), elbowReach(100, 90, "3D")], [152, 102, null, 306]);
  const m = await build([q(1, 0, "Pipe", "DN100", "E", 713), q(2, 1, "Elbow", "DN100", "E-to-N"), q(3, 2, "Pipe", "DN100", "N", 617)], { rows: [r(1, "Pipe", "DN100", 1, 1126), r(2, "ELBOW", "DN100", 1, null, { description: "ELBOW 90 SR A234" })] });
  assert.deepEqual(blocks(m.files().pcf.text, "ELBOW")[0][0].slice(1, 3), [611, 0]);
  assert.deepEqual(m.d.pipeIssues, []);
});

test("6t: ingen lengde regnes ut for en størrelse som ikke står i tabellen", async () => {
  const m = await build([q(1, 0, "Pipe", "DN650", "E", 2013), q(2, 1, "Reducer", "DN650xDN550", "E"), q(3, 2, "Pipe", "DN550", "E", 917)]);
  assert.equal(m.c(2).length_mm, null);
  assert.match(why(m.c(2)), /finnes ikke standardmål/);
});

/* ── 6u ── */
test("6u: manglende retning gjettes ikke som øst", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "N", 613), q(2, 1, "Valve", "DN80", null, 283), q(3, 2, "Pipe", "DN80", null, 417)]);
  assert.deepEqual([m.c(2).direction, m.c(3).direction, m.c(3).end_y], ["N", "N", 1313]);
  assert.match(why(m.c(3)), /Retningen er ikke lest/);
  const first = await build([q(1, 0, "Pipe", "DN80", null, 613)]);
  assert.deepEqual([first.c(1).direction, first.c(1).end_x], [null, 0]);
  assert.match(why(first.c(1)), /Retningen er ikke lest/);
});

test("6u: to starter kobles ikke sammen", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "E", 643), q(2, 0, "Pipe", "DN80", "E", 724)]);
  assert.deepEqual(m.components.map((c) => c.connects_from), ["START", "START"]);
  assert.match(m.d.topologyWarnings.join(), /2 frittstående rørløp/);
});

test("6u: like nummer, tall som id og ring mister ingen deler", async () => {
  const dup = await build([q(1, 0, "Pipe", "DN100", "E", 1013), q(2, 1, "Valve", "DN100", "E", 917), q(3, 2, "Support", "DN100", "E"), q(3, 2, "Pipe", "DN100", "E", 517)]);
  assert.equal(dup.components.reduce((n, c) => n + (c.end_x - c.start_x), 0), 2447);
  assert.equal(new Set(dup.components.map((c) => c.id)).size, 4);
  const pipe = blocks(dup.files().pcf.text, "PIPE");
  assert.deepEqual(pipe.at(-1).map((p) => p[1]), [1930, 2447]);
  const num = await build([{ ...q(1, 0, "Pipe", "DN80", "E", 613), id: 1 }, { ...q(2, 1, "Valve", "DN80", "E", 283), id: 2, connects_from: 1 }]);
  assert.deepEqual(num.components.map((c) => [c.id, c.connects_from, c.end_x]), [["1", "START", 613], ["2", "1", 896]]);
  const ring = await build([q(1, 2, "Pipe", "DN80", "E", 613), q(2, 1, "Pipe", "DN80", "E", 417)]);
  assert.match(ring.components.map(why).join(), /går i ring/);
  assert.equal(ring.components.length, 2);
});

test("6u: en sil med lest mål beholder lengden, og uten mål flagges den", async () => {
  const m = await build([q(1, 0, "Pipe", "DN100", "E", 713), q(2, 1, "Strainer", "DN100", "E", 350), q(3, 2, "Pipe", "DN100", "E", 617)]);
  assert.deepEqual([m.c(2).end_x, m.c(3).end_x], [1063, 1680]);
  const blank = await build([q(1, 0, "Pipe", "DN100", "E", 713), q(2, 1, "Strainer", "DN100", "E"), q(3, 2, "Pipe", "DN100", "E", 617)]);
  assert.ok(blank.c(2)._needsLengthReview);
  const inst = await build([q(1, 0, "Pipe", "DN100", "E", 713), q(2, 1, "Instrument", "DN100", "E", 210)]);
  assert.match(why(inst.c(2)), /målt til 210 mm/);
});

test("6u: måltekst leses som helt tall", () => {
  assert.deepEqual(["1 200", "1200 mm", "1,200", "1.200", "1200+300", "1200,5", "Ø200", "12-3"].map((t) => readDimension(t)?.mm ?? null), [1200, 1200, 1200, 1200, 1500, 1200.5, null, null]);
  const check = (dimension_text, length_mm) => validateDimensionText([{ component: "Pipe", dimension_text, length_mm }])[0];
  assert.deepEqual([check("1 200", 1200).length_mm, check("1 200", 1200)._reviewReasons], [1200, undefined]);
  assert.match(why(check("1200+300", 1200)), /summen/);
  assert.equal(check("2 stk 300", 1200).length_mm, 1200);
  assert.match(why(check("842", 824)), /842.*824/);
});

test("6u: ukjent størrelse beholdes og flagges", () => {
  const [a, b, c] = sanitizeMTOData([{ size_dn_nps: "DN380", schedule: "40S" }, { size_dn_nps: "DN80", schedule: "BOS" }, { size_dn_nps: "DN80", schedule: "80S" }]);
  assert.equal(a.size_dn_nps, "DN380");
  assert.match(why(a), /DN380 finnes ikke/);
  assert.equal(b.schedule, "BOS");
  assert.match(why(b), /80S/);
  assert.equal(c._needsReview, undefined);
});

/* ── 6v ── */
test("6v: filen leses inn igjen, og hull meldes", async () => {
  const m = await build(plain(), { rows: plainRows(), endpoints: ends });
  assert.deepEqual(m.files().pcf.warnings, []);
  const broken = m.components.filter((c) => c.id !== "3").map((c) => (c.id === "4" ? { ...c, connects_from: "2" } : c));
  assert.match(m.files(broken).pcf.warnings.join(), /2 deler eller rørløp som ikke henger sammen/);
});

/* ── 6z ── */
test("6z: PCF beholder kryss, eksentrisk overgang, sveis og pakning inn og ut", () => {
  const head = "ISOGEN-FILES ISOGEN.FLS\r\nUNITS-BORE MM\r\nUNITS-CO-ORDS MM\r\nPIPELINE-REFERENCE TEST-1\r\n";
  const part = (key, ...lines) => [key, ...lines.map((l) => `    ${l}`)].join("\r\n");
  const end = (x, dn) => `END-POINT ${x} 0 0 ${dn}`;
  const again = (...parts) => toPcf(withPcfData(parsePCF(`${head}${parts.join("\r\n")}\r\n`).components, { rows: [] }));
  const reducer = again(part("PIPE", end(0, 50), end(701, 50)), part("REDUCER-ECCENTRIC", end(701, 50), end(803, 100), "SKEY REBW"), part("PIPE", end(803, 100), end(1401, 100)));
  assert.deepEqual(blocks(reducer.text, "REDUCER-ECCENTRIC")[0].map((p) => p[4]), [50, 100]);
  const cross = again(part("CROSS", end(0, 100), end(210, 100), "CENTRE-POINT 105 0 0", "BRANCH1-POINT 105 105 0 80", "BRANCH2-POINT 105 -105 0 50", "SKEY CRBW"));
  assert.deepEqual(blocks(cross.text, "CROSS")[0].filter((p) => p[0].startsWith("BRANCH")).map((p) => [p[2], p[4]]), [[105, 80], [-105, 50]]);
  const weld = again(part("PIPE", end(0, 100), end(417, 100)), part("WELD", end(417, 100), end(420, 100)), part("PIPE", end(420, 100), end(913, 100)));
  assert.deepEqual(blocks(weld.text, "WELD")[0].map((p) => p[1]), [417, 420]);
  const gasket = again(part("PIPE", end(0, 100), end(417, 100)), part("GASKET", end(417, 100), end(420, 100)), part("PIPE", end(420, 100), end(913, 100)));
  assert.deepEqual(blocks(gasket.text, "GASKET")[0].map((p) => p[1]), [417, 420]);
  [reducer, cross, weld, gasket].forEach((f) => assert.deepEqual(f.warnings, []));
  const valve = again(part("VALVE", end(0, 100), end(229, 100)));
  assert.match(valve.notes.join(), /1 ventil\b/);
});

test("6z: to ukjente mål i en U regnes ikke ut", async () => {
  const m = await build([q(1, 0, "Pipe", "DN80", "E"), q(2, 1, "Elbow", "DN80", "E-to-N"), q(3, 2, "Pipe", "DN80", "N", 612), q(4, 3, "Elbow", "DN80", "N-to-W"), q(5, 4, "Pipe", "DN80", "W")], { endpoints: [ep(1, "start", 0, 0, 0), ep(5, "end", 390, 612, 0)] });
  assert.deepEqual([m.c(1).length_mm, m.c(5).length_mm], [null, null]);
});

test("6z: støtte på skrått rør flagges", async () => {
  const m = await build([q(1, 0, "Pipe", "DN100", "E", 566, { skew: { E: 400, N: 400 } }), q(2, 1, "Support", "DN100", "E", null, { offset_mm: 200 }), q(3, 1, "Pipe", "DN100", "E", 311)]);
  assert.match(why(m.c(2)), /skrått rør/);
  assert.ok(m.c(2)._unplaced);
});

test("6z: AI-svar med tekst rundt leses, og avkuttet svar merkes", async () => {
  const body = JSON.stringify({ components: [q(1, 0, "Pipe", "DN80", "E", 613), q(2, 1, "Pipe", "DN80", "E", 417)] });
  assert.equal(parseAnswer(`Her er {svaret}:\n\`\`\`json\n${body}\n\`\`\`\nFerdig }`).json.components.length, 2);
  assert.equal(parseAnswer('{"a":"}] {"}').json.a, "}] {");
  const cut = parseAnswer(body.slice(0, -30));
  assert.deepEqual([cut.cut, cut.json.components.length], [true, 1]);
  assert.equal(parseAnswer("ingenting her").json, null);
  const m = await build([], { raw: body.slice(0, -30), facts: {} });
  assert.match(m.d.topologyWarnings.join(), /kuttet/);
});

test("6z: navnet på delen går foran ordet for det den sitter på", () => {
  const names = ["PIPE SUPPORT", "STEEL PLATE", "PIP", "PIPE CLAMP", "GASKET FOR FLANGE", "STEEL PIPE", "PIPE CAP", "STUD BOLT FOR FLANGE", "TEE EQUAL"];
  assert.deepEqual(names.map((n) => normalizeComponentName(n)).map((n, i) => (i === 1 ? n === "Tee" : n)), ["Support", false, "Pipe", "Support", "Fastener", "Pipe", "Cap", "Fastener", "Tee"]);
});
