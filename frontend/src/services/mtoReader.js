import { callVision, extractList } from "./aiClient.js";
import { getMtoReadPrompt } from "./aiPrompts.js";
import { normalizeComponentName } from "./geometryEngine.js";
import { normalizeSizeToDN, sanitizeMTOData } from "./parseUtils.js";
import { checkPipeLength, checkRows, lengthFromQuantity } from "./rowChecks.js";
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
// [FASE 8-FIKS] 8d: felt som ikke alltid står på tegningen. Uenighet gjelder bare når begge har lest noe.
const ALSO = { rating: "trykklasse", schedule: "schedule", weight_kg: "vekt" };
const digits = (v) => String(v ?? "").toUpperCase().replace(/SCH(EDULE)?|CLASS|CL|LBS?|[#\s.,-]/g, "").replace(/^S(?=\d)/, "");
const disagree = (field, a, b) => {
  if ([a, b].some((v) => v === null || v === undefined || v === "")) return false;
  return field === "weight_kg" ? Math.abs(Number(a) - Number(b)) > 0.02 * Math.max(Number(a), Number(b)) : digits(a) !== digits(b);
};
const flag = (row, reason) => ({ ...row, _needsReview: true, _reviewReasons: [...(row._reviewReasons || []), reason] });

export function reconcileReads(first, second) {
  const pool = [...second];
  // [FASE 8-FIKS] 8d: de likeste radene pares først. Uten posisjonsnummer skal en ventil ikke sammenlignes med flensen under.
  const alike = (r, row, fields) => partKey(r) === partKey(row) && fields.every((f) => sameField(f, r[f], row[f]));
  const pairs = new Map();
  [["component", "size_dn_nps", "quantity", "length_mm"], ["component", "size_dn_nps"], ["component"], []].forEach((fields) => first.forEach((row) => {
    const i = pairs.has(row) ? -1 : pool.findIndex((r) => alike(r, row, fields));
    if (i !== -1) pairs.set(row, pool.splice(i, 1)[0]);
  }));
  const rows = first.map((row) => {
    const other = pairs.get(row);
    if (!other) return flag(row, "Raden ble bare funnet i én av to lesninger");
    const out = Object.entries(COMPARED).reduce((acc, [field, label]) =>
      sameField(field, row[field], other[field]) ? acc : flag(acc, `Lesningene er uenige om ${label}: ${row[field] ?? "–"} / ${other[field] ?? "–"}`), { ...row, _doubleRead: true });
    const more = Object.entries(ALSO).reduce((acc, [field, label]) => (disagree(field, row[field], other[field]) ? flag(acc, `Lesningene er uenige om ${label}: ${row[field]} / ${other[field]}`) : acc), out);
    // Tvil i den andre lesningen gjelder også, uansett hvilken som kom først.
    const doubts = (other._reviewReasons || []).filter((r) => !(more._reviewReasons || []).includes(r));
    return doubts.reduce(flag, other.length_ambiguous && !more.length_ambiguous ? { ...more, length_ambiguous: true } : more);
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

export { lengthFromQuantity }; // [FASE 6-FIKS] 6x: flyttet til rowChecks.js

function normalizeRow(r) {
  const size = String(r.size_dn_nps ?? r.size ?? "").trim();
  const n = (v) => { const x = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(x) ? null : x; };
  const row = lengthFromQuantity({
    ...r, item_no: String(r.item_no ?? ""), quantity: n(r.quantity), length_mm: n(r.length_mm),
    size_dn_nps: normalizeSizeToDN(size), size_raw: size, _source: "AI",
  });
  // [FASE 6-FIKS] 6x: AI skriver av tallet som står. Med flere rør på raden vet ingen om det er total eller per stykk.
  const several = normalizeComponentName(String(row.component || "")) === "Pipe" && row.quantity > 1 && row.length_mm > 0;
  // [FASE 10-FIKS] 10d: det samme gjelder andre deler, men der er lengden bare et tillegg, så raden merkes ikke.
  if (!several && normalizeComponentName(String(row.component || "")) !== "Pipe" && row.quantity > 1 && row.length_mm > 0) row.length_ambiguous = true;
  return checkPipeLength(several ? { ...row, length_ambiguous: true } : row);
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
