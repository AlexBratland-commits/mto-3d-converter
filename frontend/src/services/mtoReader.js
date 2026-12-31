import { callVision, extractList } from "./aiClient.js";
import { getMtoReadPrompt } from "./aiPrompts.js";
import { normalizeComponentName } from "./geometryEngine.js";
import { normalizeSizeToDN, sanitizeMTOData } from "./parseUtils.js";
import { checkRows } from "./rowChecks.js";
import { checkWithOcr } from "./ocrCheck.js";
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
// [FASE 6-FIKS] «Reducer» og «FIT RED CON», eller samme navn med og uten tillegg, er samme del.
const sameField = (field, a, b) => same(a, b) || (field === "component" && !!norm(a) && !!norm(b)
  && (normalizeComponentName(a) === normalizeComponentName(b) || norm(a).startsWith(norm(b)) || norm(b).startsWith(norm(a))));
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
      sameField(field, row[field], other[field]) ? acc : flag(acc, `Lesningene er uenige om ${label}: ${row[field] ?? "–"} / ${other[field] ?? "–"}`), { ...row, _doubleRead: true });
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
  if (/^pipe$/i.test(String(row.component || "").trim()) && q !== null && q !== undefined && q <= 0) return flag(row, `Røret står med ${q} mm i listen. Det er ikke et ekte rør, så avklar det`);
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

const positions = (r) => String(r.item_no ?? "").split(/[\s,]+/).filter((p) => /^\d+$/.test(p)).map(Number);

/** [FASE 5-FIKS] Posisjonene på et ark er en sammenhengende rekke. Hull og dobbeltføring er det koden kan se selv. */
export function checkSequence(rows, struck = []) {
  const all = rows.flatMap(positions), seen = new Set(all), known = new Set(struck);
  const twice = new Set(all.filter((p, i) => all.indexOf(p) !== i));
  const gaps = [];
  for (let p = 1; p < Math.max(0, ...all); p++) {
    if (seen.has(p) || known.has(p)) continue;
    const last = gaps[gaps.length - 1];
    if (last && last[1] === p - 1) last[1] = p; else gaps.push([p, p]);
  }
  const out = rows.map((r) => { const dup = positions(r).filter((p) => twice.has(p)); return dup.length ? flag(r, `Pos ${dup.join(", ")} står på flere rader`) : r; });
  gaps.forEach(([a, b]) => {
    let at = 0, best = -1;
    out.forEach((r, i) => positions(r).forEach((p) => { if (p < a && p > best) { best = p; at = i; } }));
    if (out[at]) out[at] = flag(out[at], `Pos ${a === b ? a : `${a}–${b}`} mangler i listen. Se om den er strøket over eller oversett`);
  });
  return out;
}

/** Prosessdata står først i svaret, og er ofte komplett selv om resten ble kuttet. */
function processFrom(json, text) {
  if (json && !Array.isArray(json)) return json.process || null;
  const m = String(text).match(/"process"\s*:\s*(\{[^{}]*\})/);
  try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
}

async function readOnce(options, images) {
  const { json, text, truncated } = await callVision({ maxTokens: 32000, timeoutMs: 240000, retry: false, ...options, prompt: getMtoReadPrompt(options.customStandards), images, effort: "low", title: "MTO 3D - MTO" });
  const all = extractList(json).filter((r) => r && typeof r === "object");
  const items = all.filter((r) => r.struck !== true);
  if (!items.length) throw new Error(truncated ? "Svaret fra modellen ble kuttet før tabellen var ferdig." : "Modellen fant ingen MTO-rader.");
  const rows = checkRows(sanitizeMTOData(items).map(normalizeRow));
  if (truncated) rows[rows.length - 1] = flag(rows[rows.length - 1], "Svaret ble kuttet her. Rader under denne kan mangle");
  return { rows, struck: all.filter((r) => r.struck === true).flatMap(positions), process: processFrom(json, text), truncated };
}

/** ocr: løfte om OCR-tekst av materiallisten. Uten den leses listen som før. */
export async function readMtoWithAI({ ocr = null, ...options }) {
  const { struck, ...read } = await readList(options);
  if (!ocr) return read;
  const { rows, confirmed, trusted, missing } = checkWithOcr(read.rows, await ocr, struck);
  const warnings = [...read.warnings];
  if (!trusted) warnings.push("OCR klarte ikke å kontrollere listen på denne tegningen. Se over tallene selv.");
  if (missing.length) warnings.push(`OCR ser ${missing.length === 1 ? "en rad" : `${missing.length} rader`} som ikke er i listen: ${missing.slice(0, 3).join("; ")}.`);
  return { ...read, rows, warnings, ocr: { confirmed, trusted } };
}

async function readList({ images, doubleRead = true, ...options }) {
  const settled = await Promise.allSettled([readOnce(options, images), ...(doubleRead ? [readOnce(options, images)] : [])]);
  const ok = settled.filter((s) => s.status === "fulfilled").map((s) => s.value);
  if (!ok.length) throw settled[0].reason;
  const warnings = [];
  if (ok.some((r) => r.truncated)) warnings.push("Svaret fra modellen ble kuttet. Rader kan mangle.");
  const struck = [...new Set(ok.flatMap((r) => r.struck))].sort((a, b) => a - b);
  if (struck.length) warnings.push(`Strøket over på tegningen og ikke tatt med: pos ${struck.join(", ")}.`);
  if (ok.length === 2) return { rows: checkSequence(reconcileReads(ok[0].rows, ok[1].rows), struck), process: reconcileProcess(ok[0].process, ok[1].process), warnings, struck };
  if (doubleRead) warnings.push("Bare én av to lesninger lyktes, så tallene er ikke kryssjekket.");
  return { rows: checkSequence(ok[0].rows, struck), process: reconcileProcess(ok[0].process, null), warnings, struck };
}
