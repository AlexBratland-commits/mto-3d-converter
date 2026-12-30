import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRoute } from "../src/services/analysis.js";
import { scoreExtraction } from "../src/services/scoreEngine.js";

globalThis.window ??= { location: { origin: "http://localhost" } };
const part = (id, from, component, direction, len, size = "DN100") => ({ id, connects_from: from, component, size_dn_nps: size, direction, length_mm: len ?? null, dimension_text: len ? String(len) : null });
// Samlestokk: 610, T, 910, T, <last>, T, 330. Grener rett opp på 270.
const answer = (last) => ({
  components: [
    part("1", "START", "Pipe", "E", 610), part("2", "1", "Tee", "E"), part("3", "2", "Pipe", "E", 910), part("4", "3", "Tee", "E"),
    part("5", "4", "Pipe", "E", last), part("6", "5", "Tee", "E"), part("7", "6", "Pipe", "E", 330),
    part("8", "BRANCH:2", "Pipe", "UP", 270), part("9", "BRANCH:4", "Pipe", "UP", 270), part("10", "BRANCH:6", "Pipe", "UP", 270),
  ],
  endpoints: [["1", "start", 1000, 0], ["8", "end", 1610, 270], ["9", "end", 2520, 270], ["7", "end", 3590, 0]].map(([component_id, at, east, el]) => ({ component_id, at, east, north: 50, el })),
});
const run = async (lasts) => {
  const old = globalThis.fetch, sent = [];
  globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body).messages[1].content[0].text); return Response.json({ choices: [{ message: { content: JSON.stringify(lasts[sent.length - 1]) } }] }); };
  try { return { ...(await analyzeRoute({ apiKey: "x", model: "m", images: [] })), sent }; } finally { globalThis.fetch = old; }
};

test("Fase 5r: melder hvilket T-stykke målet mangler etter, og at røret ikke er tegnet", async () => {
  const { diagnostics, sent } = await run([answer(null), answer(null)]);
  assert.equal(sent.length, 2); // ikke bedre: ingen tredje gang
  assert.match(diagnostics.drawingNotes[0], /740 mm lenger øst.*etter T-stykke nr\. 2 regnet fra start/);
  assert.match(diagnostics.drawingNotes[1], /^1 rør mangler mål og er ikke tegnet/);
  assert.match(sent[1], /T-stykke nr\. 2/);
  assert.doesNotMatch(sent[1].split("KONTROLLEN FANT")[1], /740/);
});

test("Fase 5r: tredje forsøk bare når andre hjalp, og aldri flere", async () => {
  const good = await run([answer(null), answer(500), answer(740)]);
  assert.equal(good.sent.length, 3);
  assert.deepEqual(good.diagnostics.drawingNotes, []);
  assert.match(good.components.find((c) => c.id === "5")._reviewReasons.join(), /fra ukjent til 740/);
  assert.equal((await run([answer(null), answer(500), answer(520), answer(740)])).sent.length, 3);
});

test("Fase 5r: lengdeprosenten tar med T-stykkenes byggemål", async () => {
  const { components } = await run([answer(740)]);
  const cut = 610 + 910 + 740 + 330 + 810 - 3 * 210;
  const mto = [{ component: "Pipe", size_dn_nps: "DN100", length_mm: cut, quantity: 1 }];
  assert.equal(scoreExtraction(components, mto, []).lengthScore, 100);
  const direct = [{ component: "Pipe", size_dn_nps: "DN100", length_mm: 900 }, { component: "Tee", size_dn_nps: "DN100", length_mm: 210, _lengthSource: "drawing" }];
  assert.equal(scoreExtraction(direct, [{ component: "Pipe", size_dn_nps: "DN100", length_mm: 900 }], []).lengthScore, 100);
});
