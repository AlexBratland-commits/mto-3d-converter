import { normalizeComponentName } from "./geometryEngine.js";
import { classifyDescription } from "./pdfTextLayer.js";
import { checkPipeLength, lengthFromQuantity } from "./rowChecks.js";

/* ================================================================
   [FASE 7-FIKS] Ordbok per kunde. Mennesket forklarer ordene, koden bruker dem
   likt hver gang. Uten forklaring er delen ukjent og flagges.
   Et ord: { id, company ("" = alle), term, meaning, part, updatedAt }
   ================================================================ */

const KEY = "mto3d_dictionary";

/** Deltyper et ord kan stå for. Verdien er navnet resten av koden kjenner. */
export const PARTS = {
  Pipe: "Rør", Bend: "Bend", Tee: "T-stykke", Reducer: "Overgang", Flange: "Flens", "Blind Flange": "Blindflens", "Spectacle Blind": "Brilleblind",
  Valve: "Ventil", Weldlet: "Olet", Nipple: "Nippel", Plug: "Plugg", Cap: "Endelokk", Gasket: "Pakning", "Stud Bolt": "Bolt",
  Support: "Støtte", DeckPenetration: "Gjennomføring", Instrument: "Instrument",
};
const UNKNOWN = "Ukjent komponenttype";
const KNOWN = new Set(["WeldGap", "Bend", "Blindnav", "Spectacle Blind", "Flange", "Valve", "Pipe", "Weldlet", "Reducer", "Tee", "Nipple", "Drip Ring", "Fastener", "Support", "DeckPenetration", "ReinforcingPad", "Bracing", "WearPlate", "Instrument", "Plug", "Cap"]);
const OTHER = /\b(HUB|LOCK|SHOE|KOBLING|COUPLING|HOSE|CROSS|UNION|BASE ?PLATE)\b/i;
export const isKnownPart = (name) => KNOWN.has(normalizeComponentName(name)) || !!classifyDescription(name || "") || OTHER.test(name || "");

const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const termKey = (term) => term.toUpperCase().replace(/[\s_-]+/g, "");
const keyOf = (w) => `${w.company.toLowerCase()}|${termKey(w.term)}`;

/** Et gyldig ord, eller null. Et ord må ha minst to tegn og en bokstav, ellers treffer det alt. */
export function cleanWord(w) {
  if (!w || typeof w !== "object") return null;
  const term = line(w.term, 60);
  if (!/\p{L}/u.test(term) || termKey(term).length < 2) return null;
  return {
    id: line(w.id, 40) || Date.now().toString(36) + Math.random().toString(36).slice(2, 8), company: line(w.company, 60), term, meaning: line(w.meaning, 300),
    part: Object.hasOwn(PARTS, w.part || "") ? w.part : "", updatedAt: /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(w.updatedAt) ? w.updatedAt : new Date().toISOString(),
  };
}
export const isExplained = (w) => !!(w.meaning || w.part);

/* ── Lagring ─────────────────────────────────────────────────────── */

export function loadWords() {
  try { const list = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(list) ? list.map(cleanWord).filter(Boolean) : []; } catch { return []; }
}
// Leser alltid det som ligger der nå, så to faner ikke sletter hverandres ord.
const store = (change) => { const list = change(loadWords()); localStorage.setItem(KEY, JSON.stringify(list)); return list; };

export const companiesIn = (list) => [...new Set(list.map((w) => w.company).filter(Boolean))].sort((a, b) => a.localeCompare(b, "no"));
/** «aker» og «Aker» er samme kunde. */
export const sameCompany = (list, name) => companiesIn(list).find((c) => same(c, line(name, 60))) ?? line(name, 60);

/** Nytt ord, eller ny forklaring på et som finnes. */
export function saveWord(input) {
  return store((list) => {
    const word = cleanWord({ ...input, company: sameCompany(list, input.company), updatedAt: null });
    if (!word) throw new Error("Ordet må ha minst to tegn og minst én bokstav.");
    if (list.some((w) => w.id !== word.id && keyOf(w) === keyOf(word) && isExplained(w))) throw new Error(`«${word.term}» er forklart fra før. Bruk «Endre» på ordet i listen.`);
    return [...list.filter((w) => w.id !== word.id && keyOf(w) !== keyOf(word)), word];
  });
}
export const deleteWord = (id) => store((list) => list.filter((w) => w.id !== id));

/** Slår sammen med ord fra en fil. Egne forklaringer endres aldri, men tomme fylles ut. */
export function mergeWords(incoming) {
  const report = { added: 0, kept: [] };
  report.list = store((list) => {
    const out = [...list];
    (Array.isArray(incoming) ? incoming : []).map(cleanWord).filter(Boolean).forEach((raw) => {
      const word = { ...raw, company: sameCompany(out, raw.company) };
      const i = out.findIndex((w) => keyOf(w) === keyOf(word));
      if (i === -1) { out.push({ ...word, id: out.some((w) => w.id === word.id) ? cleanWord({ ...word, id: "" }).id : word.id }); report.added += 1; }
      else if (!isExplained(out[i]) && isExplained(word)) { out[i] = { ...word, id: out[i].id }; report.added += 1; }
      else if (isExplained(word) && (out[i].meaning !== word.meaning || out[i].part !== word.part)) report.kept.push(word.term);
    });
    return out;
  });
  return report;
}

export const exportWords = (list) => JSON.stringify({ mto3d_dictionary: list }, null, 2);
export function importWords(text) {
  let list;
  try { list = JSON.parse(text)?.mto3d_dictionary; } catch { /* meldes under */ }
  if (!Array.isArray(list)) throw new Error("Filen er ikke en ordbok fra MTO.flow.");
  return mergeWords(list);
}

/* ── Oppslag ─────────────────────────────────────────────────────── */

/** Ordene som gjelder for en kunde. Kundens eget ord går foran det som gjelder alle. */
export function wordsFor(list, company = "") {
  const own = company ? list.filter((w) => same(w.company, company)) : [], taken = new Set(own.map((w) => termKey(w.term)));
  return [...own, ...list.filter((w) => !w.company && !taken.has(termKey(w.term)))];
}

const patterns = new Map();
function pattern(term) {
  if (!patterns.has(term)) {
    const pieces = term.split(/[\s_-]+|(?<=\p{L})(?=\d)|(?<=\d)(?=\p{L})/u).filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
    patterns.set(term, new RegExp(`(?<![\\p{L}\\d]|\\d[.,/])${pieces.join("[\\s_-]*")}(?![\\p{L}\\d]|[.,/]\\d)`, "iu"));
  }
  return patterns.get(term);
}
/** Ordene som står i teksten, lengste først. Et ord som er en del av et lengre treff, telles ikke. */
export function findWords(text, words) {
  let rest = String(text ?? "");
  return [...words].sort((a, b) => termKey(b.term).length - termKey(a.term).length).filter((w) => {
    const hit = pattern(w.term).exec(rest);
    if (hit) rest = `${rest.slice(0, hit.index)} ¤ ${rest.slice(hit.index + hit[0].length)}`;
    return !!hit;
  });
}
const rowText = (r) => [r.component, r._dict?.from?.component, r.description, r.material, r.rating, r.item_code, r.art_code].filter(Boolean).join(" ¤ ");
export const wordsInRow = (row, words) => findWords(rowText(row), words).filter(isExplained);

/** Deltypen ordboken gir en tekst: { part, term }, { clash } når to ord er uenige, eller null. */
function lookUp(text, words) {
  const hits = findWords(text, words).filter((w) => w.part);
  if (!hits.length) return null;
  const size = termKey(hits[0].term).length, top = hits.filter((w) => termKey(w.term).length === size);
  return top.some((w) => w.part !== top[0].part) ? { clash: top.map((w) => w.term) } : { part: top[0].part, term: top[0].term };
}

/* ── Materiallisten ──────────────────────────────────────────────── */

const reasonsOf = (r) => r._reviewReasons || [];
const withReasons = (row, list) => ({ ...row, _reviewReasons: list, _needsReview: list.length > 0 });

/** Raden slik den var før ordboken. Det mennesket har skrevet etterpå, beholdes. */
function undo({ _dict: d, ...row }) {
  if (!d) return row;
  const untouched = d.to && row.component === d.to.component, lengths = untouched && row.quantity === d.to.quantity && row.length_mm === d.to.length_mm;
  const back = { ...row, ...(untouched ? { component: d.from.component } : {}), ...(lengths ? { quantity: d.from.quantity, length_mm: d.from.length_mm } : {}) };
  return withReasons(back, reasonsOf(row).filter((r) => !d.added.includes(r)));
}

function applyToRow(raw, words) {
  const row = undo(raw), name = String(row.component || "").trim();
  if (!name || (row._componentByHand && isKnownPart(name))) return row;
  const hit = lookUp(`${name} ¤ ${row.description || ""}`, words), known = isKnownPart(name);
  const note = (reason) => ({ ...withReasons(row, [...reasonsOf(row), reason]), _dict: { added: [reason] } });
  if (hit?.clash) return note(`Ordboken har flere ord på raden som er uenige om hva delen er: ${hit.clash.join(", ")}`);
  if (known) return hit && normalizeComponentName(hit.part) !== normalizeComponentName(name) ? note(`Ordboken sier at «${hit.term}» er ${PARTS[hit.part].toLowerCase()}, men raden er lest som ${name}`) : row;
  if (!hit) return reasonsOf(row).includes(UNKNOWN) ? row : note(UNKNOWN);
  const plain = withReasons(row, reasonsOf(row).filter((r) => r !== UNKNOWN));
  const out = checkPipeLength(lengthFromQuantity({ ...plain, component: hit.part }));
  const pick = (r) => ({ component: r.component, quantity: r.quantity, length_mm: r.length_mm });
  return { ...out, _dict: { term: hit.term, from: pick(row), to: pick(out), added: reasonsOf(out).filter((r) => !reasonsOf(row).includes(r)) } };
}

/** Bruker ordboken på listen. Samme rader og samme ord gir samme liste tilbake, uendret. */
export function applyWords(rows, words) {
  let changed = false;
  const out = rows.map((row) => {
    // En godkjent rad røres bare når forklaringen gir en annen del enn den som ble godkjent.
    const next = applyToRow(row._approved ? { ...row, _approved: false } : row, words);
    if ((row._approved && next.component === row.component) || JSON.stringify(sorted(next)) === JSON.stringify(sorted(row))) return row;
    changed = true;
    return next;
  });
  return changed ? out : rows;
}
const sorted = (r) => Object.keys(r).sort().filter((k) => r[k] !== undefined && !(k === "_needsReview" && !r[k]) && !(k === "_reviewReasons" && !r[k]?.length)).map((k) => [k, r[k]]);

/** Ukjente ord i listen, som forslag til hva som bør forklares. */
export function unknownWords(rows, words) {
  const found = new Map();
  rows.forEach((r) => {
    const name = String(r.component || "").trim();
    if (!name || isKnownPart(name)) return;
    const saved = findWords(`${name} ¤ ${r.description || ""}`, words)[0];
    const term = saved?.term ?? line(name.split(/[,;]/)[0].split(/\s+/).slice(0, 4).join(" "), 60);
    const entry = found.get(termKey(term)) || { term, count: 0, text: line(r.description || name, 120), word: saved ?? null };
    found.set(termKey(term), { ...entry, count: entry.count + 1 });
  });
  return [...found.values()];
}

/** Et ukjent delnavn fra AI-ruten får typen ordboken gir. Kjente navn røres ikke. */
export function partFromWords(c, words = []) {
  if (!c.component || isKnownPart(c.component)) return c;
  const hit = lookUp(c.component, words);
  return hit?.part ? { ...c, component: hit.part } : c;
}

/** Ordene som tekst til AI. Kundenavnet er ikke med. */
export function rulesForAI(rules, words) {
  const told = words.filter(isExplained).map((w) => `- «${w.term}»: ${[w.part && `dette er en ${w.part}`, w.meaning].filter(Boolean).join(". ")}`);
  return [rules, told.length && `ORDBOK. Brukeren har forklart disse ordene på tegningen. Bruk dem til å forstå hva delene er, men skriv teksten av ordrett:\n${told.join("\n")}`].filter(Boolean).join("\n\n");
}
