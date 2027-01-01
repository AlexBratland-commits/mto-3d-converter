/* [FASE 8-FIKS] Feilprøve: én oppdiktet lesefeil om gangen i fasit-avlesningene, uten AI-kall.
   Teller riktig, merket og FEIL UTEN VARSEL. Viser hvor hullene er, ikke hvor ofte AI leser feil.
   Kjør fra frontend/: npm run feilprove */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { analyzeRoute } from "../../src/services/analysis.js";
import { openFindings } from "../../src/services/modelCheck.js";
import { reviewReasons } from "../../src/services/marks.js";

const fasit = JSON.parse(readFileSync(new URL("../../../testdata/fasit/fasit.json", import.meta.url), "utf8"));
const TURN = { N: "E", E: "S", S: "W", W: "N", NE: "SE", SE: "SW", SW: "NW", NW: "NE" }, BACK = { N: "S", S: "N", E: "W", W: "E", UP: "DOWN", DOWN: "UP", NE: "SW", SW: "NE" };
const turn = (d, map) => String(d ?? "").split("-to-").map((p) => map[p] ?? p).join("-to-");
const clone = (v) => JSON.parse(JSON.stringify(v));
const set = (c, mm, text = String(mm)) => { c.length_mm = mm; c.dimension_text = text; };

const CASES = {
  "Ett siffer feil i et mål": (list) => list.flatMap((c, i) => (c.length_mm > 0 ? [30, -30, 300].filter((d) => c.length_mm + d > 0).map((d) => (x) => set(x[i], c.length_mm + d)) : [])),
  "To mål byttet om": (list) => list.flatMap((a, i) => list.slice(i + 1).flatMap((b, n) => (a.length_mm > 0 && b.length_mm > 0 && a.length_mm !== b.length_mm ? [(x) => { set(x[i], b.length_mm); set(x[i + 1 + n], a.length_mm); }] : []))),
  "Ett ben snudd": (list) => list.flatMap((c, i) => (c.component === "Pipe" ? [(x) => { const from = c.direction, to = BACK[from]; x.slice(i).forEach((p) => { p.direction = turn(p.direction, { [from]: to }); }); if (x[i - 1]) x[i - 1].direction = turn(x[i - 1].direction, { [from]: to }); }] : [])),
  "Nord lest 90° eller 180° feil": () => [(x) => x.forEach((c) => { c.direction = turn(c.direction, TURN); }), (x) => x.forEach((c) => { c.direction = turn(c.direction, { N: "S", S: "N", E: "W", W: "E", NE: "SW" }); })],
  "Gjettet lengde, ikke skrevet av": (list) => list.flatMap((c, i) => (c.length_mm > 0 ? [(x) => set(x[i], c.length_mm + 25, null)] : [])),
  "Mål lest, men lengden er tom": (list) => list.flatMap((c, i) => (c.length_mm > 0 ? [(x) => { x[i].length_mm = null; }] : [])),
  "AI er selv usikker": (list) => list.map((c, i) => (x) => { x[i].confidence = 0.1; if (c.length_mm > 0) set(x[i], c.length_mm + 30); else x[i].size_dn_nps = "DN65"; }),
  "Feil deltype": (list) => list.flatMap((c, i) => (["Tee", "Flange", "Valve", "Weldlet", "Support"].includes(c.component) ? [(x) => { x[i].component = c.component === "Valve" ? "Flange" : "Valve"; }] : [])),
  "Feil mindre størrelse": (list) => list.flatMap((c, i) => (/x/i.test(c.size_dn_nps || "") ? [(x) => { x[i].size_dn_nps = String(c.size_dn_nps).replace(/x\s*DN\d+/i, "xDN40"); }] : [])),
};
const KINDS = { "liste og koordinater": [true, true], "liste, uten koordinater": [true, false], "uten begge": [false, false] };

async function run(components, answer, [list, coords]) {
  const old = [globalThis.fetch, globalThis.window, console.warn];
  globalThis.window = { location: { origin: "http://x" } }; console.warn = () => {};
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ components, endpoints: coords ? answer.avlesning.endpoints : [] }) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  const rows = list ? answer.mto.map(([item_no, component, size_dn_nps, quantity, length_mm]) => ({ item_no, component, size_dn_nps, quantity, length_mm })) : [];
  try { return await analyzeRoute({ images: [], apiKey: "x", model: "m", lomItems: rows, facts: {} }); } finally { [globalThis.fetch, globalThis.window, console.warn] = old; }
}
const shape = ({ components }) => components.map((c) => [c.component, String(c.size_dn_nps).toUpperCase(), ...["start_x", "start_y", "start_z", "end_x", "end_y", "end_z"].map((k) => Math.round(c[k] / 3))].join()).sort().join("|");
// Et varsel teller bare når det er nytt, altså ikke står på den riktige avlesningen også.
const alarms = ({ components, diagnostics }) => [...openFindings({ ...diagnostics, openRows: 0 }), ...components.flatMap((c) => reviewReasons(c).filter((t) => !/^Rundt tall/.test(t)).map((t) => `${c.id}: ${t}`))];

export async function measure() {
  const table = {}, clean = {};
  for (const [kind, mode] of Object.entries(KINDS)) {
    clean[kind] = { flagged: 0, parts: 0, green: 0 };
    for (const answer of Object.values(fasit)) {
      const right = await run(clone(answer.avlesning.components), answer, mode), known = new Set(alarms(right)), goal = shape(right);
      clean[kind].parts += right.components.length; clean[kind].flagged += right.components.filter((c) => reviewReasons(c).length).length; clean[kind].green += right.diagnostics.reconciliationStatus === "safe" ? 1 : 0;
      for (const [name, make] of Object.entries(CASES)) for (const change of make(answer.avlesning.components)) {
        const list = clone(answer.avlesning.components); change(list);
        const out = await run(list, answer, mode), cell = ((table[name] ||= {})[kind] ||= { wrong: 0, silent: 0, green: 0 });
        if (shape(out) === goal) continue; // koden rettet det, eller feilen betyr ingenting
        cell.wrong += 1;
        if (!alarms(out).some((t) => !known.has(t))) cell.silent += 1;
        if (out.diagnostics.reconciliationStatus === "safe") cell.green += 1;
      }
    }
  }
  return { table, clean };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { table, clean } = await measure(), kinds = Object.keys(KINDS), cell = (c) => (c ? `${c.silent}/${c.wrong}${c.green ? `, ${c.green} grønne` : ""}` : "–");
  console.log("Feil uten nytt varsel / feil som endret modellen\n");
  console.table(Object.fromEntries(Object.entries(table).map(([n, row]) => [n, Object.fromEntries(kinds.map((k) => [k, cell(row[k])]))])));
  console.log("Riktig avlesning: rader merket unødig, og modeller som blir grønne");
  console.table(Object.fromEntries(kinds.map((k) => [k, { "merkede rader": `${clean[k].flagged}/${clean[k].parts}`, grønne: `${clean[k].green}/${Object.keys(fasit).length}` }])));
}
