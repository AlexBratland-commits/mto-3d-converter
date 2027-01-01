import test from "node:test";
import assert from "node:assert/strict";
import { checkSequence, readMtoWithAI } from "../src/services/mtoReader.js";
import { analyzeRoute } from "../src/services/analysis.js";
import { callVision } from "../src/services/aiClient.js";
import { classifyDescription } from "../src/services/pdfTextLayer.js";
import { buildUnits } from "../src/services/units.js";

globalThis.window ??= { location: { origin: "http://localhost" } };
const withAI = async (reply, run) => {
  const old = globalThis.fetch, sent = [];
  globalThis.fetch = async (_u, o) => { const body = JSON.parse(o.body); sent.push(body); return reply(body, sent.length); };
  try { return { value: await run(), sent }; } finally { globalThis.fetch = old; }
};
const say = (content, finish_reason = "stop") => Response.json({ choices: [{ finish_reason, message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });
const base = { apiKey: "x", model: "m", images: [] };

test("Fase 5q: hull og dobbeltføring i posisjonene flagges", () => {
  const rows = checkSequence([{ item_no: "1 2" }, { item_no: "4" }, { item_no: "7" }, { item_no: "7" }], [3]);
  assert.equal(rows[0]._needsReview, undefined); // 3 er strøket over
  assert.match(rows[1]._reviewReasons[0], /Pos 5–6 mangler/);
  assert.match(rows[3]._reviewReasons[0], /Pos 7 står på flere/);
});

test("Fase 5q: kuttet svar beholder prosessdata og flagges, overstrøkne rader tas ikke med", async () => {
  const cut = '{"process":{"line_no":"L-1"},"mto_items":[{"item_no":"1","quantity":1,"component":"TEE"},{"item_no":"2","quantity":1,"component":"FLG"},{"item_no":"3","quan';
  const { value } = await withAI(() => say(cut, "length"), () => readMtoWithAI({ ...base, doubleRead: false }));
  assert.equal(value.process.line_no, "L-1");
  assert.match(value.rows.at(-1)._reviewReasons.join(), /kuttet her/);
  const list = { process: {}, mto_items: [{ item_no: "1", quantity: 1, component: "TEE" }, { item_no: "2", quantity: 1, component: "TEE", struck: true }, { item_no: "3", quantity: 1, component: "TEE" }] };
  const { value: v } = await withAI(() => say(list), () => readMtoWithAI({ ...base }));
  assert.deepEqual([v.rows.map((r) => r.item_no), v.rows.some((r) => r._needsReview)], [["1", "3"], false]);
  assert.match(v.warnings.join(), /pos 2/);
});

test("Fase 5q: lav kreditt og eldre modeller får lavere grense", async () => {
  const poor = await withAI((b) => (b.max_tokens > 9000 ? Response.json({ error: { message: "You requested up to 32000 tokens, but can only afford 9000." } }, { status: 402 }) : say([])), () => callVision({ ...base, prompt: "", maxTokens: 32000 }));
  assert.deepEqual(poor.sent.map((b) => b.max_tokens), [32000, 9000]);
  const old = await withAI((b) => (b.max_tokens > 16384 ? Response.json({ error: { message: "max_tokens" } }, { status: 400 }) : say([])), () => callVision({ ...base, prompt: "", maxTokens: 32000 }));
  assert.deepEqual(old.sent.map((b) => b.max_tokens), [32000, 16000]);
  await assert.rejects(withAI(() => Response.json({ error: { message: "tom konto" } }, { status: 402 }), () => callVision({ ...base, prompt: "" })), /tom konto/);
});

const part = (id, from, component, direction, len) => ({ id, connects_from: from, component, size_dn_nps: "DN80", direction, length_mm: len ?? null, dimension_text: len ? String(len) : null });
const ends = (east) => [{ component_id: "1", at: "start", east: 100, north: 5, el: 0 }, { component_id: "2", at: "end", east, north: 5, el: 0 }];
const route = (len, east = 1410) => ({ components: [part("1", "START", "Pipe", "E", 710), part("2", "1", "Pipe", "E", len)], endpoints: ends(east) });

test("Fase 5q: AI får se på nytt uten å få vite avviket, og bare et bedre svar brukes", async () => {
  const good = await withAI((_b, n) => say(n === 1 ? route(410) : route(610)), () => analyzeRoute(base));
  assert.equal(good.sent.length, 2);
  const text = good.sent[1].messages[1].content[0].text;
  assert.match(text, /øst–vest/);
  assert.doesNotMatch(text.split("KONTROLLEN FANT")[1], /190|200/);
  assert.equal(good.value.components.at(-1).end_x, 1320);
  assert.match(good.value.components.at(-1)._reviewReasons.join(), /fra 410 til 610/);
  assert.deepEqual(good.value.diagnostics.drawingNotes.map((n) => n.slice(0, 20)), ["En ende ligger 10 mm"]); // [FASE 8-FIKS] 8b: 10 mm er et åpent punkt, men gir ikke et nytt kall
  const cheat = await withAI((_b, n) => say(n === 1 ? route(410) : route(410, 1220)), () => analyzeRoute(base));
  assert.equal(cheat.value.diagnostics.drawingNotes.length, 1); // endrede koordinater godtas ikke
  const fine = await withAI(() => say(route(610)), () => analyzeRoute(base));
  assert.equal(fine.sent.length, 1);
});

test("Fase 5q: forkortelser, og flenstag som peker på et nav", () => {
  assert.deepEqual(["T EQ S-120", "T RED S-120", "REDUCING TEE", "V-CHECK SmallB", "FIT NIP STRGHT", "WEARPLATE", "RED CON", "* 90 STUD BOLT"].map(classifyDescription), ["Tee", "Tee", "Tee", "Valve", "Nipple", "WearPlate", "Reducer", "Stud Bolt"]);
  const [u] = buildUnits([{ item_no: "7 8", component: "Hub", size_dn_nps: "DN80", quantity: 2, source_page: "a" }], [{ key: "a", label: "a", annotations: [["FLG-X-01-F8"]], process: {} }]);
  assert.deepEqual([u.size, u.position], ["DN80", "8"]);
});
