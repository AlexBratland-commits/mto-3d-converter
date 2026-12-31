import { classifyDescription, kgPerMetre } from "./pdfTextLayer.js";
import { getPipeDimensions, normalizeSizeToDN } from "./parseUtils.js";

/* [FASE 5-FIKS] AI skriver av, koden kontrollerer. To like lesninger kan være like feil. */
const LEADING_SIZE = /^\s*(\d+(?:[ .-]\d+\/\d+|\/\d+)?"?(?:\s*x\s*\d+(?:[ .-]\d+\/\d+|\/\d+)?)?)"\s*/i;
const flag = (row, reason) => ({ ...row, _needsReview: true, _reviewReasons: [...(row._reviewReasons || []), reason] });
const number = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return v === null || v === undefined || v === "" || !Number.isFinite(n) ? null : n; };
const parts = (r) => String(r.item_no ?? "").split(/[\s,]+/).filter(Boolean);

// Tynneste standardvegg (ASME B36.19, S-5S) per ytterdiameter, rundet litt ned.
const thinnest = (od) => (od <= 60.3 ? 1.6 : od <= 114.3 ? 2 : od <= 219.1 ? 2.7 : od <= 273.1 ? 3.3 : 3.8);

/** Veggtykkelsen som vekt og lengde tilsier, eller null når ingen vegg passer. */
export function impliedWall(od, kgM) {
  const root = od * od - (4 * kgM) / kgPerMetre(2, 1);
  return root < 0 ? null : (od - Math.sqrt(root)) / 2;
}

function checkRow(row) {
  let out = { ...row, weight_kg: number(row.weight_kg) };
  const text = String(row.description || "").replace(/[”“″]|''/g, '"');
  const lead = text.match(LEADING_SIZE);
  const type = classifyDescription(lead ? text.slice(lead[0].length) : text) || classifyDescription(String(row.component || ""));
  if (type) out.component = type;

  const written = lead ? normalizeSizeToDN(`${lead[1].replace(/\s+x\s+/i, "x")}"`) : "";
  if (/^DN/.test(written) && type !== "Stud Bolt" && written !== out.size_dn_nps) {
    out = flag({ ...out, size_dn_nps: written }, `Størrelsen var lest som ${row.size_dn_nps || "tom"}, men raden sier ${written}`);
  }
  if (type === "Stud Bolt" && /^(DN)?\d+$/.test(out.size_dn_nps || "")) out.size_dn_nps = ""; // boltlengde, ikke rørstørrelse
  const od = getPipeDimensions(out.size_dn_nps)?.od_mm;
  if (type === "Pipe" && od && out.weight_kg > 0 && out.length_mm > 0) {
    const wall = impliedWall(od, out.weight_kg / (out.length_mm / 1000));
    if (wall === null || wall < thinnest(od) || wall > od * 0.25) out = flag(out, `Vekten ${out.weight_kg} kg passer ikke med ${out.size_dn_nps} og ${out.length_mm} mm`);
  }
  return out;
}

// [FASE 6-FIKS] En nippel er et rørstykke. Som for rør er et helt tall på 50 eller mer i antallskolonnen lengden i mm.
const nippleLength = (r) => (r.component === "Nipple" && Number.isInteger(r.quantity) && r.quantity >= 50 && parts(r).length === 1 && !(r.length_mm > 0) ? { ...r, length_mm: r.quantity, quantity: 1 } : r);

export function checkRows(rows) {
  const checked = rows.map((r) => nippleLength(checkRow(r)));
  const counted = (r) => !["Pipe", "Stud Bolt", "Bracing"].includes(r.component) && Number.isFinite(r.quantity) && parts(r).length > 0;
  // Ett nummer per del er bare en regel når listen selv viser det.
  const numbered = checked.some((r) => counted(r) && parts(r).length > 1 && parts(r).length === r.quantity);
  return checked.map((r) => (numbered && counted(r) && parts(r).length !== r.quantity ? flag(r, `Antall ${r.quantity}, men ${parts(r).length} posisjonsnummer`) : r));
}
