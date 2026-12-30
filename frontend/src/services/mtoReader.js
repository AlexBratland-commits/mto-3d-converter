import { callVision, extractList } from "./aiClient.js";
import { getMtoReadPrompt } from "./aiPrompts.js";
import { normalizeSizeToDN, sanitizeMTOData } from "./parseUtils.js";
import { checkRows } from "./rowChecks.js";
import { PROCESS_FIELDS } from "./pdfTextLayer.js";

/* ================================================================
   [FASE 3b] AI-lesing av MTO + tittelfelt for tegninger uten tekstlag
   (skannet, håndskrevet, strektekst). Ved dobbeltlesing sammenlignes to
   uavhengige svar. Avvik løses ALDRI av koden – de flagges.
   ================================================================ */

const COMPARED = { quantity: "antall", size_dn_nps: "størrelse", length_mm: "lengde", component: "komponent", tag: "tag" };
const norm = (v) => (v === null || v === undefined || v === "" ? "" : String(v).toUpperCase().replace(/[\s.,"-]/g, ""));
const same = (a, b) => {
  const na = Number(a), nb = Number(b);
  if (a !== "" && b !== "" && a != null && b != null && Number.isFinite(na) && Number.isFinite(nb)) return na === nb;
  return norm(a) === norm(b);
};
const partKey = (r) => String(r.item_no ?? "").split(/[\s,]+/).filter(Boolean).join(" ");
const flag = (row, reason) => ({ ...row, _needsReview: true, _reviewReasons: [...(row._reviewReasons || []), reason] });

export function reconcileReads(first, second) {
  const pool = [...second];
  const take = (row) => {
    const i = pool.findIndex((r) => partKey(r) === partKey(row) && same(r.component, row.component));
    const j = i !== -1 ? i : pool.findIndex((r) => partKey(r) === partKey(row));
    return j === -1 ? null : pool.splice(j, 1)[0];
  };
  const rows = first.map((row) => {
    const other = take(row);
    if (!other) return flag(row, "Raden ble bare funnet i én av to lesninger");
    return Object.entries(COMPARED).reduce((acc, [field, label]) =>
      same(row[field], other[field]) ? acc : flag(acc, `Lesningene er uenige om ${label}: ${row[field] ?? "–"} / ${other[field] ?? "–"}`), { ...row, _doubleRead: true });
  });
  return [...rows, ...pool.map((r) => flag(r, "Raden ble bare funnet i én av to lesninger"))];
}

export function reconcileProcess(a, b) {
  const out = {}, conflicts = [];
  PROCESS_FIELDS.forEach((f) => {
    const va = a?.[f] ?? null, vb = b ? b[f] ?? null : va;
    if (same(va, vb)) out[f] = va;
    else { out[f] = null; conflicts.push({ field: f, values: [va, vb] }); }
  });
  return { ...out, _conflicts: conflicts };
}

/** [FASE 5-FIKS] ISOGEN-lister skriver rørlengden i antallskolonnen. 50 like rør på én rad finnes ikke i praksis. */
export function lengthFromQuantity(row) {
  const { quantity: q, length_mm: l } = row;
  if (row.length_ambiguous || !/^pipe$/i.test(String(row.component || "").trim()) || !Number.isInteger(q) || q < 50) return row;
  if (l === q) return { ...row, quantity: 1 };
  if (l === null) return flag({ ...row, quantity: 1, length_mm: q }, "Lengden sto i antallskolonnen");
  return flag(row, `Antall ${q} og lengde ${l} mm stemmer ikke for et rør`);
}

function normalizeRow(r) {
  const size = String(r.size_dn_nps ?? r.size ?? "").trim();
  const n = (v) => { const x = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(x) ? null : x; };
  return lengthFromQuantity({
    ...r, item_no: String(r.item_no ?? ""), quantity: n(r.quantity), length_mm: n(r.length_mm),
    size_dn_nps: normalizeSizeToDN(size), size_raw: size, _source: "AI",
  });
}

async function readOnce(options, images) {
  const { json, truncated } = await callVision({ ...options, prompt: getMtoReadPrompt(options.customStandards), images, effort: "low", title: "MTO 3D - MTO" });
  const items = extractList(json).filter((r) => r && typeof r === "object");
  if (!items.length) throw new Error(truncated ? "Svaret fra modellen ble kuttet før tabellen var ferdig." : "Modellen fant ingen MTO-rader.");
  return { rows: checkRows(sanitizeMTOData(items).map(normalizeRow)), process: json && !Array.isArray(json) ? json.process || null : null, truncated };
}

export async function readMtoWithAI({ images, doubleRead = true, ...options }) {
  const settled = await Promise.allSettled([readOnce(options, images), ...(doubleRead ? [readOnce(options, images)] : [])]);
  const ok = settled.filter((s) => s.status === "fulfilled").map((s) => s.value);
  if (!ok.length) throw settled[0].reason;
  const warnings = [];
  if (ok.some((r) => r.truncated)) warnings.push("Svaret fra modellen ble kuttet. Rader kan mangle.");
  if (ok.length === 2) return { rows: reconcileReads(ok[0].rows, ok[1].rows), process: reconcileProcess(ok[0].process, ok[1].process), warnings };
  if (doubleRead) warnings.push("Bare én av to lesninger lyktes, så tallene er ikke kryssjekket.");
  return { rows: ok[0].rows, process: reconcileProcess(ok[0].process, null), warnings };
}
