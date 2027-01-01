import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as d from "../src/services/dictionary.js";
import * as projects from "../src/services/projectStore.js";
import { afterListEdit, approveRow } from "../src/services/rowEdits.js";
import { mtoRow } from "../src/services/workbookExport.js";
import { build, q, r, why } from "./revisjonHjelp.js";

/* [FASE 7-FIKS] Ordbok. Kunder og koder er oppdiktet. */
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
beforeEach(() => store.clear());
const w = (term, part = "", meaning = "", company = "") => d.cleanWord({ term, part, meaning, company });
const found = (text, ...terms) => d.findWords(text, terms.map((t) => w(t))).map((x) => x.term);

test("7a: treff er hele ord, og det lengste vinner", () => {
  ["PG 10", "pg10", "x, PG-10.", "PG_10 STØTTE"].forEach((t) => assert.deepEqual(found(t, "PG 10"), ["PG 10"], t));
  ["PG 100", "XPG 10", "PG 10.5", "PG 10/2", "PG 1", "ÅPG 10"].forEach((t) => assert.deepEqual(found(t, "PG 10"), [], t));
  assert.deepEqual(found("PG 10", "PG", "PG 10"), ["PG 10"]);
  assert.deepEqual(found("PG 10 og PG", "PG", "PG 10"), ["PG 10", "PG"]);
  assert.deepEqual(found("A+B (X)", "A+B"), ["A+B"]);
  ["", "1", "10", "A", "--"].forEach((t) => assert.equal(w(t), null));
});

test("7a: ord følger kunden, og kundens ord går foran", () => {
  d.saveWord({ term: "PG 10", part: "Support", company: "Testkunde A" });
  d.saveWord({ term: "PG-10", part: "Instrument", company: "" });
  const list = d.saveWord({ term: "QX", company: "testkunde a" });
  assert.deepEqual(d.companiesIn(list), ["Testkunde A"]);
  const part = (c) => d.wordsFor(list, c).filter((x) => x.term.startsWith("PG")).map((x) => x.part);
  assert.deepEqual([part("Testkunde A"), part("Testkunde B"), part("")], [["Support"], ["Instrument"], ["Instrument"]]);
});

test("7a: ord uten forklaring kan lagres og forklares senere, og ingenting overskrives stille", () => {
  const [open] = d.saveWord({ term: "PG 10" });
  assert.equal(d.isExplained(open), false);
  assert.equal(d.saveWord({ ...open, meaning: "Føring" }).length, 1);
  assert.throws(() => d.saveWord({ term: "pg10", meaning: "Noe annet" }), /forklart fra før/);
  assert.equal(d.loadWords()[0].meaning, "Føring");
  assert.throws(() => d.saveWord({ term: "7" }), /minst/);
  assert.deepEqual(d.deleteWord(open.id), []);
});

test("7a: innhenting beholder egne forklaringer, fyller ut tomme og avviser andre filer", () => {
  d.saveWord({ term: "AA", meaning: "min" }); d.saveWord({ term: "BB" });
  const file = d.exportWords([w("AA", "", "din"), w("BB", "Valve"), w("CC", "Pipe"), { term: 5 }, null]);
  const report = d.importWords(file);
  assert.deepEqual([report.added, report.kept, report.list.length], [2, ["AA"], 3]);
  assert.deepEqual(d.loadWords().map((x) => x.meaning || x.part), ["min", "Valve", "Pipe"]);
  ["[]", "{}", "x", "null"].forEach((t) => assert.throws(() => d.importWords(t), /ikke en ordbok/));
  store.set("mto3d_dictionary", "{ødelagt");
  assert.deepEqual(d.loadWords(), []);
});

test("7b: ukjent rad flagges, får typen av ordboken, og følger med når forklaringen endres", () => {
  const rows = [r(1, "Pipe", "DN100", 1, 800), r(2, "PG 10", "DN100", 2, null, { description: "PG 10 S235" })];
  const open = d.applyWords(rows, []);
  assert.equal(open[0], rows[0]);
  assert.match(why(open[1]), /Ukjent komponenttype/);
  assert.equal(d.applyWords(open, []), open, "samme svar hver gang");
  const told = d.applyWords(open, [w("PG 10", "Support")]);
  assert.deepEqual([told[1].component, told[1]._needsReview, told[1].quantity], ["Support", false, 2]);
  assert.equal(d.applyWords(told, [w("PG 10", "Support")]), told);
  const [bare] = d.applyWords([r(1, "PG 10", "DN50")], [w("PG 10", "Support")]); // kundens ord synes fortsatt
  assert.deepEqual([d.wordsInRow(bare, [w("PG 10", "Support")]).length, mtoRow(bare).Beskrivelse], [1, "PG 10"]);
  assert.equal(d.applyWords(told, [w("PG 10", "Instrument")])[1].component, "Instrument");
  const gone = d.applyWords(told, []);
  assert.deepEqual([gone[1].component, gone[1]._needsReview], ["PG 10", true]);
  assert.equal(d.applyWords(rows, [w("PG 10", "", "bare en merknad")])[1].component, "PG 10");
});

test("7b: en kjent del endres ikke, og uenighet flagges", () => {
  const rows = [r(1, "Flange", "DN100", 1, null, { description: "FLG PG 10" })];
  const [row] = d.applyWords(rows, [w("PG 10", "Support")]);
  assert.equal(row.component, "Flange");
  assert.match(why(row), /«PG 10» er støtte, men raden er lest som Flange/);
  assert.equal(d.applyWords([approveRow(row)], [w("PG 10", "Support")])[0]._needsReview, false);
  assert.equal(d.applyWords(rows, [w("PG 10", "Blind Flange"), w("PG 10 X", "Valve")])[0].component, "Flange");
  const [clash] = d.applyWords([r(1, "PG 10 QX 20", "DN50")], [w("PG 10", "Support"), w("QX 20", "Valve")]);
  assert.equal(clash.component, "PG 10 QX 20");
  assert.match(why(clash), /uenige/);
});

test("7b: mennesket går foran, og godkjent rad følger bare en ny forklaring", () => {
  const words = [w("PG 10", "Support")], [row] = d.applyWords([r(1, "PG 10", "DN50")], words);
  const edited = afterListEdit({ ...row, component: "Valve" }, ["component"]);
  assert.equal(d.applyWords([edited], words)[0].component, "Valve");
  assert.equal(d.applyWords([edited], [])[0].component, "Valve");
  const [unknown] = d.applyWords([r(1, "PG 10", "DN50")], []), ok = approveRow(unknown);
  assert.equal(d.applyWords([ok], [])[0], ok);
  assert.equal(d.applyWords([ok], words)[0].component, "Support");
});

test("7b: blir raden et rør, gjelder reglene for lengde, og en rettet lengde beholdes", () => {
  const words = [w("RQ", "Pipe")];
  const [fromQty] = d.applyWords([r(1, "RQ", "DN100", 750)], words);
  assert.deepEqual([fromQty.component, fromQty.quantity, fromQty.length_mm], ["Pipe", 1, 750]);
  assert.match(why(fromQty), /antallskolonnen/);
  assert.match(why(d.applyWords([r(1, "RQ", "DN100", 1)], words)[0]), /mangler/);
  const undone = d.applyWords([fromQty], [])[0];
  assert.deepEqual([undone.component, undone.quantity, undone.length_mm], ["RQ", 750, null]);
  const fixed = d.applyWords([afterListEdit({ ...fromQty, length_mm: 800 }, ["length_mm"])], words)[0];
  assert.deepEqual([fixed.component, fixed.length_mm, fixed._needsReview], ["Pipe", 800, false]);
  assert.equal(d.applyWords([fixed], [])[0].length_mm, 800);
});

test("7b: ukjente ord samles som forslag", () => {
  const rows = [r(1, "PG 10", "DN50"), r(2, "pg-10", "DN80"), r(3, "QX 20 S235 KLASSE 3 M MER", ""), r(4, "Valve", "DN50"), r(5, "", "")];
  assert.deepEqual(d.unknownWords(rows, []).map((u) => [u.term, u.count]), [["PG 10", 2], ["QX 20 S235 KLASSE", 1]]);
  const saved = w("QX 20");
  assert.equal(d.unknownWords(rows, [saved])[1].word, saved);
});

test("7c: AI får ordene uten kundenavnet, og ukjent delnavn i ruten oversettes", async () => {
  const words = [w("PG 10", "Support", "Rørføring", "Hemmelig Kunde"), w("QX")];
  const text = d.rulesForAI("Egen regel", words);
  assert.match(text, /^Egen regel\n\nORDBOK/);
  assert.match(text, /«PG 10»: dette er en Support\. Rørføring/);
  assert.ok(!/Hemmelig|QX/.test(text));
  assert.equal(d.rulesForAI("", []), "");
  const comps = [q(1, 0, "Pipe", "DN100", "E", 713), q(2, 1, "PV 7", "DN100", "E", 305)];
  const valve = [w("PV 7", "Valve")];
  assert.equal((await build(comps, { words: valve })).c(2).component, "Valve");
  assert.notEqual((await build(comps)).c(2).component, "Valve");
});

test("7d: prosjektkopien tar med ordene, og egne forklaringer beholdes", () => {
  d.saveWord({ term: "PG 10", part: "Support", company: "Testkunde A" }); d.saveWord({ term: "ZZ", meaning: "annen", company: "Testkunde B" });
  const p = projects.createProject("P");
  projects.saveProjectSetting("company", "Testkunde A");
  const text = projects.exportProject(p.id);
  assert.ok(!/Testkunde B/.test(text));
  store.clear();
  const copy = projects.importProject(text);
  assert.deepEqual([copy.settings.company, copy._wordsKept, d.loadWords().map((x) => x.term)], ["Testkunde A", [], ["PG 10"]]);
  d.saveWord({ ...d.loadWords()[0], part: "Valve" });
  assert.deepEqual(projects.importProject(text)._wordsKept, ["PG 10"]);
  assert.equal(d.loadWords()[0].part, "Valve");
  assert.equal(projects.importProject(JSON.stringify({ mto3d_project_export: { data: {}, settings: { company: {} } } })), null);
});
