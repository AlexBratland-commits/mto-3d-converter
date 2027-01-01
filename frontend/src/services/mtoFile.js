import { readExcelRows } from "./excelReader.js";
import { normalizeComponentName } from "./geometryEngine.js";
import { normalizeSizeToDN } from "./parseUtils.js";
import { checkPipeLength, lengthFromQuantity } from "./rowChecks.js";

// [FASE 2a.5-FIKS] B1: menneske-korrigert MTO (Excel/CSV) som alternativ til AI-lesing.
// Kolonnenavn normaliseres (små bokstaver, kun a-z/0-9/æøå), slik at «Item No», «item_no»
// og «Size (DN/NPS)» treffer samme felt.
const MTO_COLUMN_ALIASES = {
  item_no: ["itemno", "item", "pos"],
  quantity: ["qty", "quantity", "antall"],
  component: ["component", "komponent"],
  size_dn_nps: ["size", "størrelse", "sizednnps"],
  schedule: ["schedule", "sch"],
  material: ["material"],
  // [FASE 3-FIKS] kolonner fra appens egen Excel-eksport, så MTO-en kan rettes i Excel og leses inn igjen.
  size_raw: ["størrelsepåtegning"],
  wall_mm: ["godstykkelsemm"],
  rating: ["trykklasse"],
  tag: ["tag"],
  description: ["beskrivelse", "description"],
  length_ambiguous: ["lengthambiguous", "ambiguous", "usikkerlengde", "lengdeusikker"],
};

const normHeader = (h) => String(h).toLowerCase().replace(/[^a-z0-9æøå]/g, "");

const flag = (row, reason) => ({ ...row, _needsReview: true, _reviewReasons: [...(row._reviewReasons || []), reason] });

// Tom celle → null (ALDRI 0 – en manglende lengde skal forbli manglende). Tåler desimalkomma.
const toNumberOrNull = (v) => {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/(mm|stk|pcs|pc|ea)\.?\s*$/i, "").trim().replace(",", ".") || NaN);
  return Number.isFinite(n) ? n : null;
};

/* [FASE 6-FIKS] 6x: kolonnenavnet sier om lengden er total eller per stykk, og hvilken enhet den har. */
const UNIT = { mm: 1, cm: 10, m: 1000, meter: 1000, metre: 1000, meters: 1000, metres: 1000 };
const OTHER_UNIT = /(^|[^a-zæøå])(ft|feet|foot|fot|in|inch|inches|tommer?)(?![a-zæøå])|["']/;
export function lengthColumn(header) {
  const h = String(header).toLowerCase().replace(/[_-]/g, " ");
  if (!/lengde|length/.test(h) || /usikker|ambiguous/.test(h)) return null;
  const kind = /total|samlet|\bsum\b/.test(h) ? "total" : /\b(pr|per|stk|stykk|stykke|each|ea|piece|pc|pcs|enkelt\w*|kapp\w*)\b/.test(h) ? "piece" : "plain";
  const unit = h.match(/(?:^|[^a-zæøå]|lengde|length)(mm|cm|meters|metres|meter|metre|m)(?![a-zæøå])/)?.[1];
  return { kind, factor: unit ? UNIT[unit] : OTHER_UNIT.test(h) ? null : 1 };
}

/** Lengden i mm. { mm: null, unread: true } når teksten ikke kan leses sikkert. */
export function readLength(value, factor = 1) {
  if (value === "" || value === null || value === undefined) return { mm: null, unread: false };
  const unread = { mm: null, unread: true }, done = (n, f) => (Number.isFinite(n) && f ? { mm: Math.round(n * f * 1000) / 1000, unread: false } : unread);
  if (typeof value === "number") return done(value, factor);
  const m = String(value).trim().replace(/\u00a0|\u202f/g, " ").match(/^([+-]?[\d ]*\d(?:[.,][\d.,]*\d)?)\s*(mm|cm|meters?|metres?|m)?\.?$/i);
  if (!m) return String(value).trim() ? unread : { mm: null, unread: false };
  const f = m[2] ? UNIT[m[2].toLowerCase()] : factor;
  if (/ /.test(m[1]) && !/^[+-]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(m[1])) return unread;
  const digits = m[1].replace(/ /g, ""), marks = digits.replace(/[^.,]/g, "");
  // «1.800» er enten 1800 eller 1,8. Bare i meter gir det siste mening.
  if (marks.length === 1) return f !== 1000 && /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/.test(digits) ? unread : done(Number(digits.replace(",", ".")), f);
  if (!marks) return done(Number(digits), f);
  const decimal = marks.at(-1), group = decimal === "," ? "." : ",";
  if (marks.slice(0, -1) !== group.repeat(marks.length - 1)) return unread;
  return done(Number(digits.replaceAll(group, "").replace(",", ".")), f);
}

const toBoolean = (v) => {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "ja" || s === "yes" || s === "x";
};

// [FASE 2d-FIKS] Intern kontrakt: length_mm skal ALLTID være TOTAL LENGDE FOR RADEN når
// dataen er ferdig normalisert. Det skjer HER, ved ingest. Er raden merket length_ambiguous, gjettes det IKKE.
// [FASE 6-FIKS] 6x: piece_mm huskes når lengden per stykk er kjent. Sier kolonnen ingenting, ganges det som før, men raden flagges.
function withLength(row, cells) {
  const read = Object.fromEntries(["total", "piece", "plain"].map((kind) => {
    const cell = cells.find((c) => c.kind === kind && String(c.value).trim() !== "");
    return [kind, cell ? { ...readLength(cell.value, cell.factor), text: String(cell.value).trim() } : null];
  }));
  const qty = Number(row.quantity), several = qty > 1;
  let out = { ...row, length_mm: null };
  Object.values(read).forEach((r) => { if (r?.unread) out = flag(out, `Lengden «${r.text.slice(0, 30)}» kunne ikke leses sikkert`); });
  const { total, piece, plain } = read;
  if (total) {
    out.length_mm = total.mm;
    if (piece?.mm > 0 && total.mm !== null) {
      if (Math.abs(total.mm - piece.mm * (qty || 1)) > 1) out = flag(out, `Total lengde er ${total.mm} mm, men ${qty || 1} × ${piece.mm} mm er ${piece.mm * (qty || 1)} mm`);
      else if (several) out.piece_mm = piece.mm;
    }
  } else if (piece) {
    if (row.length_ambiguous) out.length_mm = piece.mm;
    else if (piece.mm === null) out.length_mm = null;
    else if (!(qty > 0)) out = { ...flag(out, "Antallet mangler, så den totale lengden er ikke kjent"), piece_mm: piece.mm };
    else out = { ...out, length_mm: piece.mm * qty, ...(several ? { piece_mm: piece.mm } : {}) };
  } else if (plain) {
    out.length_mm = plain.mm;
    if (normalizeComponentName(row.component) === "Pipe" && several && qty < 50 && plain.mm > 0 && row.length_ambiguous !== true) {
      out = flag({ ...out, length_mm: plain.mm * qty, piece_mm: plain.mm }, `Lengden er regnet som per stykk: ${qty} × ${plain.mm} mm. Er ${plain.mm} mm den totale lengden, må den rettes`);
    }
  }
  return checkPipeLength(lengthFromQuantity(out));
}

export function parseMTORows(rows) {
  return rows
    .map((r, i) => {
      const byNorm = {}, lengths = [];
      Object.keys(r).forEach((k) => {
        // Apostrofen vår egen CSV setter foran tegn som kan starte en formel, hører ikke til verdien.
        const value = typeof r[k] === "string" ? r[k].replace(/^'(?=[=+\-@])/, "") : r[k], column = lengthColumn(k);
        byNorm[normHeader(k)] = value;
        if (column) lengths.push({ ...column, value });
      });
      const get = (field) => {
        const alias = MTO_COLUMN_ALIASES[field].find((a) => a in byNorm && byNorm[a] !== "");
        return alias ? byNorm[alias] : "";
      };
      const quantity = toNumberOrNull(get("quantity"));
      const row = {
        item_no: get("item_no") === "" ? String(i + 1) : get("item_no"),
        quantity,
        component: String(get("component")).trim(),
        size_dn_nps: normalizeSizeToDN(get("size_dn_nps")),
        schedule: String(get("schedule")).trim(),
        material: String(get("material")).trim(),
        size_raw: String(get("size_raw")).trim(),
        wall_mm: toNumberOrNull(get("wall_mm")),
        rating: String(get("rating")).trim(),
        tag: String(get("tag")).trim() || null,
        description: String(get("description")).trim(),
        _source: "Excel",
        length_ambiguous: toBoolean(get("length_ambiguous")),
      };
      if (!row.component) return null;
      return withLength(quantity === null && String(get("quantity")).trim() ? flag(row, `Antallet «${String(get("quantity")).trim().slice(0, 30)}» kunne ikke leses`) : row, lengths);
    })
    .filter(Boolean);
}

// [FASE 6-FIKS] Appens egen eksport har «Enheter» først. Velg MTO-arket når det finnes.
export const readMTOFile = async (file) => parseMTORows(await readExcelRows(file, { prefer: "MTO" }));
