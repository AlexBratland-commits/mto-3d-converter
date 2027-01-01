import test from "node:test";
import assert from "node:assert/strict";
import { currentModel, DEFAULT_MODEL } from "../src/services/models.js";
import { callVision } from "../src/services/aiClient.js";

test("Fase 9: GPT-6.1 Terra er standard, og gammel standard byttes", () => {
  assert.equal(DEFAULT_MODEL, "openai/gpt-6.1-terra");
  assert.deepEqual(["", null, "google/gemini-2.5-flash-image", "google/gemini-3.8-flash"].map(currentModel), [DEFAULT_MODEL, DEFAULT_MODEL, DEFAULT_MODEL, "google/gemini-3.8-flash"]);
});

test("Fase 9: kallet passer modellen", async () => {
  const old = [globalThis.fetch, globalThis.window], sent = [];
  globalThis.window = { location: { origin: "http://x" } };
  globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body)); return Response.json({ choices: [{ message: { content: "[]" } }] }); };
  try { for (const model of [DEFAULT_MODEL, "openai/gpt-4.1", "google/gemini-3.8-flash"]) await callVision({ apiKey: "x", model, prompt: "p", images: [{ dataUrl: "data:," }], effort: "low" }); } finally { [globalThis.fetch, globalThis.window] = old; }
  assert.deepEqual(sent.map((b) => [b.temperature, b.messages[0].content.at(-1).image_url.detail, b.reasoning?.effort]), [[undefined, "auto", "low"], [0.05, "high", undefined], [0.05, "high", "low"]]);
});
