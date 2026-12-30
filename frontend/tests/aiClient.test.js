import test from "node:test";
import assert from "node:assert/strict";
import { callVision } from "../src/services/aiClient.js";
import { getTargetedRescanPrompt } from "../src/services/aiPrompts.js";
import { modelledItems } from "../src/services/analysis.js";
import { checkRows } from "../src/services/rowChecks.js";

globalThis.window ??= { location: { origin: "http://localhost" } };
const withFetch = async (fetch, run) => { const old = globalThis.fetch; globalThis.fetch = fetch; try { return await run(); } finally { globalThis.fetch = old; } };
const options = { apiKey: "x", model: "m", prompt: "p", images: [], timeoutMs: 60 };

test("Fase 5n: svar som starter, men aldri blir ferdig, stopper på tidsgrensen", async () => {
  const hanging = async (_url, { signal }) => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(" ")); signal.addEventListener("abort", () => c.error(signal.reason)); },
  }));
  await withFetch(hanging, () => assert.rejects(callVision(options), /brukte mer enn/));
});

test("Fase 5n: retry false gir ett kall, og feil fra tjenesten vises", async () => {
  let calls = 0;
  const cut = async () => { calls++; return Response.json({ choices: [{ finish_reason: "length", message: { content: '{"components":[]}' } }] }); };
  const r = await withFetch(cut, () => callVision({ ...options, retry: false }));
  assert.deepEqual([calls, r.truncated], [1, true]);
  await withFetch(cut, () => callVision(options));
  assert.equal(calls, 3);
  await withFetch(async () => new Response("<html>", { status: 502 }), () => assert.rejects(callVision(options), /502/));
});

test("Fase 5n: etterlysning, kobling og bolter", () => {
  assert.match(getTargetedRescanPrompt([{ component: "Valve", size: "50", missing: 2 }]), /- 2x Valve/);
  assert.deepEqual(modelledItems([{ component: "Kobling" }, { component: "Hub" }, { component: "Valve" }]).length, 1);
  assert.equal(checkRows([{ item_no: "9", quantity: 8, component: "STUD BOLT", size_dn_nps: "120", description: "120 STUD BOLT" }])[0].size_dn_nps, "");
});

test("Fase 5p: lav tenketid bare til kjente modeller, og avvist valg prøves uten", async () => {
  const sent = [];
  const fake = async (_u, o) => { const b = JSON.parse(o.body); sent.push(b.reasoning?.effort ?? null); return b.reasoning ? Response.json({ error: { message: "nei" } }, { status: 400 }) : Response.json({ choices: [{ message: { content: "[]" } }] }); };
  await withFetch(fake, () => callVision({ ...options, model: "google/gemini-4-neon", effort: "low" }));
  await withFetch(fake, () => callVision({ ...options, model: "annen/modell", effort: "low" }));
  assert.deepEqual(sent, ["low", null, null]);
});
