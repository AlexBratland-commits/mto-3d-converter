import { normalizeSizeToDN, PIPE_STANDARDS } from "./parseUtils.js";
import { classifyDescription } from "./pdfTextLayer.js";

/* ================================================================
   [FASE 5-FIKS] OCR som uavhengig kontroll av AI-lest materialliste.
   OCR og AI gjør ulike feil. Er de enige om tallene, er det en reell
   kontroll. Koden retter aldri noe, den bekrefter eller flagger.
   ================================================================ */

const MIN_SIMILAR = 0.6;    // samme beskrivelse, med rom for OCR-feil
const SURE_SIMILAR = 0.75;  // tydelig nok til å si imot AI
const MIN_TRUST = 0.6;      // andel bekreftede rader før OCR får flagge noe

/** Deler en linje i tallene foran beskrivelsen og selve beskrivelsen. */
export function splitLine(line) {
  // [FASE 8-FIKS] 8d: «DN150» og «DN50xDN25» foran beskrivelsen er størrelsen, uansett hvilken kolonne den står i.
  let dn = null;
  const tokens = String(line).trim().replace(/^([^A-Za-z]*)\bDN\s?(\d+)(?:\s*x\s*(?:DN\s?)?(\d+))?/i, (_, head, a, b) => { dn = b ? `${a}x${b}` : a; return `${head} `; }).replace(/[“”]/g, '"').replace(/(\d["*°%]+)(?=[A-Za-z]{2})/g, "$1 ").split(/\s+/);
  const start = tokens.findIndex((t, i) => /[A-Za-z]{2}/.test(t) && !/^\d[\dx/]*["*°%]/.test(t) && tokens.slice(0, i).some((x) => /\d/.test(x)));
  if (start < 1) return null;
  const head = tokens.slice(0, start).map((t) => t.replace(/[^\dx/]/gi, "").toLowerCase()).filter((t) => /^\d+(?:\/\d+)?(?:x\d+(?:\/\d+)?)?$/.test(t));
  return { head, body: tokens.slice(start).join(" "), ...(dn ? { dn } : {}) };
}

const bigrams = (s) => { const t = s.toUpperCase().replace(/[^A-Z0-9]/g, ""); return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)); };
/** Hvor stor del av beskrivelsen som finnes i linjen. Vekt og varekode bakerst på linjen teller ikke imot. */
function similar(body, line) {
  const want = bigrams(body);
  const pool = bigrams(line.slice(0, Math.round(body.length * 1.25) + 4));
  let hit = 0;
  want.forEach((g) => { const i = pool.indexOf(g); if (i !== -1) { hit++; pool.splice(i, 1); } });
  return want.length ? hit / want.length : 0;
}

// Tommetegnet leses av og til som et siffer (12" → 127). En størrelse som ikke finnes, sier ingenting.
const NPS = new Set(["1/8", "1/4", "3/8", "1/2", "3/4", "1", "2", "3", "4", "5", "6", "8", "10", "12", "14", "16", "18", "20", "22", "24", "26", "28", "30", "32", "34", "36", "40", "42", "48"]);
const DNS = new Set(PIPE_STANDARDS.map((p) => p.dn)), dnText = (r) => String(r.size_dn_nps ?? "").toUpperCase().replace(/DN|\s/g, "").toLowerCase();
const realSize = (sizes) => sizes.length === 1 && sizes[0].split("x").every((s) => NPS.has(s));

const amount = (r) => (/^(pipe|nipple)$/i.test(r.component || "") && Number(r.length_mm) > 0 ? Number(r.length_mm) : Number(r.quantity));
export const ocrKey = (r) => [r.component, r.size_dn_nps, r.quantity, r.length_mm].join("|");

function expected(r) {
  // Beskrivelsen begynner med størrelsen. Et tall foran gjør at den deles som en vanlig linje.
  const part = splitLine(`0 ${r.description || ""}`);
  if (!part || !(amount(r) > 0)) return null;
  return { row: r, amount: String(amount(r)), sizes: part.head.slice(1), body: part.body, dn: part.dn };
}

/** Parer rader og linjer i rekkefølge, slik at like rader (samme rør flere ganger) havner riktig. */
function align(want, lines) {
  const fit = want.map((w) => lines.map((l) => {
    if (!w) return -1;
    const s = similar(w.body, l.body);
    return s < MIN_SIMILAR ? -1 : s + (l.head.includes(w.amount) ? 0.3 : 0) + ((l.dn ? l.dn === dnText(w.row) : w.sizes.every((x) => l.head.includes(x))) ? 0.2 : 0);
  }));
  const best = Array.from({ length: want.length + 1 }, () => new Array(lines.length + 1).fill(0));
  for (let i = want.length - 1; i >= 0; i--) for (let j = lines.length - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], fit[i][j] > 0 ? fit[i][j] + best[i + 1][j + 1] : 0);
  const pairs = new Map();
  for (let i = 0, j = 0; i < want.length && j < lines.length;) {
    if (fit[i][j] > 0 && best[i][j] === fit[i][j] + best[i + 1][j + 1]) pairs.set(i++, j++);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
}

const flag = (row, reason) => ({ ...row, _needsReview: true, _reviewReasons: [...(row._reviewReasons || []), reason] });

export function checkWithOcr(rows, text, struck = []) {
  const lines = String(text || "").split("\n").map(splitLine).filter((l) => l && l.head.length && !/^PIPING SPOOL/i.test(l.body));
  const want = rows.map(expected);
  const pairs = align(want, lines);
  const verdict = rows.map((r, i) => {
    if (!pairs.has(i)) return null;
    const line = lines[pairs.get(i)], w = want[i], n = w.sizes.length, sure = similar(w.body, line.body) >= SURE_SIMILAR;
    // [FASE 8-FIKS] 8d
    if (line.dn) { const got = line.head.at(-1); return { sameSize: line.dn === dnText(r), sameAmount: got === w.amount, got, size: `DN${line.dn.replace("x", "xDN")}`, real: line.dn.split("x").every((s) => DNS.has(s)), sure }; }
    if (w.dn) return null; // OCR fikk ikke tak i størrelsen
    // Linjen slutter på: antall, størrelse. Mangler ett av tallene, er den ikke tydelig nok.
    if (line.head.length < n + 1) return null;
    const sizes = line.head.slice(line.head.length - n), got = line.head[line.head.length - n - 1];
    const dn = n === 1 ? normalizeSizeToDN(`${sizes[0]}"`) : null;
    const sameSize = sizes.join(" ") === w.sizes.join(" ") && (!/^DN/i.test(r.size_dn_nps || "") || dn === r.size_dn_nps);
    return { sameSize, sameAmount: got === w.amount, got, size: `${sizes.join(" ")}"`, real: realSize(sizes), sure };
  });
  const confirmed = verdict.filter((v) => v?.sameSize && v.sameAmount).length;
  const trusted = rows.length > 0 && confirmed / rows.length >= MIN_TRUST;
  const out = rows.map((r, i) => {
    const v = verdict[i];
    if (v?.sameSize && v.sameAmount) return { ...r, _ocrKey: ocrKey(r) };
    if (!trusted || !v?.sure) return r;
    if (v.sameSize) return flag(r, `OCR leser ${v.got}, AI leser ${amount(r)}. Kontroller mot tegningen`);
    if (v.sameAmount && v.real) return flag(r, `OCR leser størrelse ${v.size}, AI leser ${r.size_raw || r.size_dn_nps}. Kontroller mot tegningen`);
    return r;
  });
  const used = new Set(pairs.values());
  const missing = trusted ? lines.filter((l, j) => !used.has(j) && l.head.length + (l.dn ? 1 : 0) >= 3 && classifyDescription(l.body) && !struck.includes(Number(l.head[0]))) : [];
  return { rows: out, confirmed, trusted, missing: missing.map((l) => `${l.head.join(" ")} ${l.dn ? `DN${l.dn} ` : ""}${l.body.slice(0, 30).trim()}`) };
}
