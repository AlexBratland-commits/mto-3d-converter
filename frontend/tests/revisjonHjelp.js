import { analyzeRoute } from "../src/services/analysis.js";
import { withPcfData } from "../src/services/pcfData.js";
import { toPcf } from "../src/services/pcfExport.js";
import { toStep } from "../src/services/stepSolids.js";

/* [FASE 6-FIKS] Felles for testene av 6r–6z. Alle tall er oppdiktet. */
export const q = (id, from, component, size, direction, length_mm = null, extra = {}) => ({ id: String(id), connects_from: from === 0 ? "START" : String(from), component, size_dn_nps: size, direction, length_mm, dimension_text: length_mm ? String(length_mm) : null, ...extra });
export const ep = (id, at, east, north, el) => ({ component_id: String(id), at, east, north, el });
export const r = (item_no, component, size_dn_nps, quantity = 1, length_mm = null, extra = {}) => ({ item_no: String(item_no), component, size_dn_nps, quantity, length_mm, ...extra });

/** Hele løypen for et fast AI-svar. */
export async function build(components, { rows = [], endpoints = [], raw = null, ...options } = {}) {
  const old = [globalThis.fetch, globalThis.window, console.warn];
  globalThis.window = { location: { origin: "http://x" } };
  console.warn = () => {};
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: raw ?? JSON.stringify({ components, endpoints }) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  try {
    const out = await analyzeRoute({ images: [], apiKey: "x", model: "m", lomItems: rows, facts: { dimensions: components.map((c) => Number(c.length_mm)).filter(Boolean) }, ...options });
    const files = (list = out.components) => ({ pcf: toPcf(withPcfData(list, { endpoints: out.diagnostics.endpoints, rows })), step: toStep(withPcfData(list, { rows })) });
    return { ...out, d: out.diagnostics, c: (id) => out.components.find((x) => x.id === String(id)), files };
  } finally { [globalThis.fetch, globalThis.window, console.warn] = old; }
}
export const why = (c) => (c._reviewReasons || []).join(" | ");
/** Alle punktene i en blokk i PCF-filen, som tekst uten desimaler. */
export const blocks = (text, key) => text.split(/\r?\n(?=[A-Z])/).filter((b) => b.split(/\s/)[0] === key).map((b) => [...b.matchAll(/(END|CENTRE|BRANCH\d)-POINT +([-\d.]+) +([-\d.]+) +([-\d.]+)(?: +([\d.]+))?/g)].map((m) => [m[1], ...m.slice(2).filter(Boolean).map(Number)]));
