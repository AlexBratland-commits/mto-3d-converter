/* ================================================================
   [FASE 3b] Ett sted for OpenRouter-kall, så feil- og avkuttings-
   håndtering er lik for alle lesninger.
   ================================================================ */
import { isNewOpenAI } from "./models.js";
import { parseAnswer } from "./parseUtils.js";

const URL_CHAT = "https://openrouter.ai/api/v1/chat/completions";
const PLAIN_TOKENS = 16000; // eldre modeller tar ikke mer
const URL_MODELS = "https://openrouter.ai/api/v1/models";

export async function callVision({ apiKey, model, system, prompt, images, maxTokens = 8192, timeoutMs = 120000, title = "MTO 3D", retry = true, effort = null }, retried = !retry) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const content = [{ type: "text", text: prompt }];
  images.forEach((img) => {
    if (img.label) content.push({ type: "text", text: img.label });
    content.push({ type: "image_url", image_url: { url: img.dataUrl, detail: isNewOpenAI(model) ? "auto" : "high" } /* [FASE 9-FIKS] */ });
  });
  const body = {
    model,
    messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content }],
    max_tokens: maxTokens, ...(isNewOpenAI(model) ? {} : { temperature: 0.05 }), // [FASE 9-FIKS]
  };
  // [FASE 5-FIKS] Avskrift av tabeller trenger lite tenketid. Sendes bare til modeller som er målt slik.
  if (effort && /gemini-(3|4|helium)|gpt-6/.test(model)) body.reasoning = { effort };
  // Bildegenereringsmodellen avviser json-modus på OpenRouter.
  if (!model.includes("flash-image")) body.response_format = { type: "json_object" };

  // [FASE 5-FIKS] Tjenesten sender svarhodet med en gang og teksten senere. Tidsgrensen må dekke begge.
  let res, data;
  try {
    res = await fetch(URL_CHAT, {
      method: "POST", signal: controller.signal, body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "HTTP-Referer": window.location.origin, "X-Title": title },
    });
    // Status sjekkes etterpå: en gateway-feil er ikke nødvendigvis JSON.
    data = await res.json().catch((err) => { if (controller.signal.aborted) throw err; return null; });
  } catch (err) {
    throw new Error(controller.signal.aborted || err.name === "AbortError" ? `AI-kallet brukte mer enn ${Math.round(timeoutMs / 1000)} sekunder.` : "Fikk ikke kontakt med OpenRouter. Sjekk nettverket.", { cause: err });
  } finally {
    clearTimeout(timer);
  }
  const again = (changes) => callVision({ apiKey, model, system, prompt, images, maxTokens, timeoutMs, title, retry, ...changes }, retried);
  if (res.status === 400 && (body.reasoning || maxTokens > PLAIN_TOKENS)) return again({ maxTokens: Math.min(maxTokens, PLAIN_TOKENS) });
  // Kontoen må dekke hele grensen på forhånd, selv om svaret blir kortere.
  const afford = res.status === 402 ? Number(String(data?.error?.message).match(/can only afford (\d+)/)?.[1]) : 0;
  if (afford >= 4000 && afford < maxTokens) return again({ maxTokens: afford, effort });
  // [FASE 8-FIKS] 8f: modeller fases ut. Da må brukeren få vite hva som skal gjøres.
  if (res.status === 404 || (res.status === 400 && /not a valid model/i.test(String(data?.error?.message)))) throw new Error(`AI-modellen ${model} er ikke tilgjengelig hos OpenRouter. Velg en annen under AI-innstillinger.`);
  if (!res.ok) throw new Error(data?.error?.message || `OpenRouter svarte ${res.status}`);

  const choice = data?.choices?.[0];
  if (choice?.finish_reason === "length" && !retried) {
    return callVision({ apiKey, model, system, prompt, images, maxTokens: Math.round(maxTokens * 1.75), timeoutMs, title }, true);
  }
  // [FASE 6-FIKS] 6z: et svar som stopper midt i, er kuttet selv om tjenesten sier at det er ferdig.
  const { json, cut } = parseAnswer(choice?.message?.content);
  return { json, text: String(choice?.message?.content ?? ""), truncated: choice?.finish_reason === "length" || cut };
}

/** Henter lista fra svaret enten modellen svarte med array eller objekt. */
export function extractList(json, keys = ["mto_items", "components", "items", "rows"]) {
  const rows = (list) => list.filter((r) => r && typeof r === "object" && !Array.isArray(r)); // [FASE 6-FIKS] tomme elementer er ikke rader
  if (Array.isArray(json)) return rows(json);
  if (!json || typeof json !== "object") return [];
  const key = keys.find((k) => Array.isArray(json[k]));
  return key ? rows(json[key]) : [];
}

/** Oppdatert liste over modeller som tar imot bilder. Tom liste ved feil. */
export async function fetchVisionModels() {
  try {
    const res = await fetch(URL_MODELS);
    if (!res.ok) return [];
    const { data } = await res.json();
    return data
      .filter((m) => m.architecture?.input_modalities?.includes("image") && !m.architecture?.output_modalities?.includes("image"))
      .map((m) => ({ id: m.id, name: m.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch { return []; }
}
