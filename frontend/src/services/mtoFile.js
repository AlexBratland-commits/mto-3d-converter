import * as XLSX from "xlsx";
import { normalizeSizeToDN } from "./parseUtils.js";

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
  length_total: ["totallengdemm"],
  length_mm: ["lengthmm", "lengde", "lengdemm", "length"],
  length_ambiguous: ["lengthambiguous", "ambiguous", "usikkerlengde", "lengdeusikker"],
};

const normHeader = (h) => String(h).toLowerCase().replace(/[^a-z0-9æøå]/g, "");

// Tom celle → null (ALDRI 0 – en manglende lengde skal forbli manglende). Tåler desimalkomma.
const toNumberOrNull = (v) => {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(String(v).trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const toBoolean = (v) => {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "ja" || s === "yes" || s === "x";
};

// [FASE 2d-FIKS] Intern kontrakt: length_mm skal ALLTID være TOTAL LENGDE FOR RADEN når
// dataen er ferdig normalisert. Excel/CSV-kolonnen inneholder ofte en per-stykk-lengde
// (f.eks. «quantity=5, length_mm=381» der 381 er lengden på ETT stykk) – dette normaliseres
// til total (1905) HER, ved ingest, siden det er her vi vet at kilden er en menneskeutfylt
// MTO-rad (ikke en AI-observasjon). Hvis raden er merket length_ambiguous (kolonnen finnes
// og er satt), er det uvisst om tallet er total eller per stykk – da gjettes IKKE, og
// length_mm beholdes uendret.
function normalizePipeLengthToTotal(row) {
  if (!String(row.component).toUpperCase().includes("PIPE")) return row;
  const qty = Number(row.quantity);
  const len = Number(row.length_mm);
  if (!(len > 0) || !(qty > 1) || row.length_ambiguous === true) return row;
  return { ...row, length_mm: len * qty };
}

export function parseMTOWorkbook(wb) {
  // Appens egen eksport har «Enheter» først. Velg MTO-arket når det finnes.
  const sheetName = wb.SheetNames.find((n) => n.trim().toUpperCase() === "MTO") ?? wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "" });
  return rows
    .map((r, i) => {
      const byNorm = {};
      Object.keys(r).forEach((k) => { byNorm[normHeader(k)] = r[k]; });
      const get = (field) => {
        const alias = MTO_COLUMN_ALIASES[field].find((a) => a in byNorm && byNorm[a] !== "");
        return alias ? byNorm[alias] : "";
      };
      return {
        item_no: get("item_no") === "" ? String(i + 1) : get("item_no"),
        quantity: toNumberOrNull(get("quantity")),
        component: String(get("component")).trim(),
        size_dn_nps: normalizeSizeToDN(get("size_dn_nps")),
        schedule: String(get("schedule")).trim(),
        material: String(get("material")).trim(),
        length_mm: toNumberOrNull(get("length_mm")),
        length_total: toNumberOrNull(get("length_total")),
        size_raw: String(get("size_raw")).trim(),
        wall_mm: toNumberOrNull(get("wall_mm")),
        rating: String(get("rating")).trim(),
        tag: String(get("tag")).trim() || null,
        description: String(get("description")).trim(),
        _source: "Excel",
        length_ambiguous: toBoolean(get("length_ambiguous")),
      };
    })
    .filter((row) => row.component !== "")
    // «Total lengde (mm)» er allerede total for raden og skal ikke ganges med antall.
    .map(({ length_total, ...row }) => (length_total !== null ? { ...row, length_mm: length_total } : normalizePipeLengthToTotal(row)));
}

// CSV leses som tekst med raw:true, slik at f.eks. «1-1/2» ikke tolkes som dato.
export async function readMTOFile(file) {
  const wb = /\.csv$/i.test(file.name || "")
    ? XLSX.read(await file.text(), { type: "string", raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: "array" });
  return parseMTOWorkbook(wb);
}
