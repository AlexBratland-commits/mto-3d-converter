/* [FASE 9-FIKS] Standardmodellen på ett sted. Modeller fases ut, så den gamle standarden byttes når den ligger lagret. */
export const DEFAULT_MODEL = "openai/gpt-6.1-terra";
const RETIRED = ["google/gemini-2.5-flash-image"];

/** Lagret valg, eller standarden når ingenting er valgt eller valget er den gamle standarden. */
export const currentModel = (saved) => (!saved || RETIRED.includes(saved) ? DEFAULT_MODEL : saved);

/** OpenAI fra GPT-5 og nyere: tar ikke temperature sammen med tenketid, og «high» krymper store bilder. */
export const isNewOpenAI = (model) => /^~?openai\/(?!gpt-[34]|chatgpt)/.test(model);
