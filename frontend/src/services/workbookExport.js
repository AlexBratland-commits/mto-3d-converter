import * as XLSX from "xlsx";

/* [FASE 3c] Excel-arbeidsbok: Enheter, MTO og Prosessdata på hvert sitt ark. */

const yesNo = (v) => (v === null || v === undefined ? "" : v ? "Ja" : "Nei");
export const PROCESS_LABELS = {
  line_no: "Linjenummer", document_no: "Dokumentnummer", revision: "Revisjon", pid: "P&ID", piping_class: "Rørklasse", material: "Materiale",
  design_pressure_barg: "Designtrykk (barg)", operating_pressure_barg: "Driftstrykk (barg)", test_pressure_barg: "Testtrykk (barg)",
  min_temp_c: "Min. temperatur (°C)", max_temp_c: "Maks. temperatur (°C)", operating_temp_c: "Driftstemperatur (°C)", temperature_raw: "Temperaturfelt, ordrett",
  insulation_spec: "Isolasjonsspesifikasjon", insulation_class: "Isolasjonsklasse", insulation_thickness_mm: "Isolasjonstykkelse (mm)",
  surface_spec: "Overflatespesifikasjon", ral: "RAL", paint_system: "Malingssystem", colour: "Fargekode",
  heat_trace: "Varmekabel", area: "Område", test_medium: "Testmedium", ped_category: "PED-kategori",
};
const cell = (v) => (typeof v === "boolean" ? yesNo(v) : v ?? "");

const unitRow = (u) => ({
  Tag: u.tag, Type: u.type || "", Posisjon: u.position || "", Størrelse: u.size || "", "OD (mm)": u.od_mm ?? "",
  Trykklasse: u.rating || "", Materiale: u.material || "", Linjenummer: u.line_no || "", Rørklasse: u.piping_class || "",
  Linjemateriale: u.line_material || "", Isolasjonsklasse: u.insulation_class || "", "Isolasjonstykkelse (mm)": u.insulation_thickness_mm ?? "",
  "Maks. temp (°C)": u.max_temp_c ?? "", "Driftstemp (°C)": u.operating_temp_c ?? "", "Designtrykk (barg)": u.design_pressure_barg ?? "",
  Varmekabel: yesNo(u.heat_trace), Malingssystem: u.paint_system || "", "Merket av kunde": yesNo(u.marked), Ordrenr: u.order_no || "",
  Merknad: u.note || u.description || "", Kontroller: u.review.join("; "), Side: u.pages.join(", "),
});
export const mtoRow = (r) => ({
  Pos: r.item_no ?? "", Antall: r.quantity ?? "", Komponent: r.component ?? "", Størrelse: r.size_dn_nps ?? "",
  "Størrelse på tegning": r.size_raw ?? "", Schedule: r.schedule ?? "", "Godstykkelse (mm)": r.wall_mm ?? "", Trykklasse: r.rating ?? "",
  Material: r.material ?? "", "Total lengde (mm)": r.length_mm ?? "", "Lengde usikker": r.length_ambiguous ? "ja" : "", "Vekt (kg)": r.weight_kg ?? "",
  Tag: r.tag ?? "", Beskrivelse: r.description || r._dict?.from?.component || "", Kilde: r._source ?? "", Kontroller: (r._reviewReasons || []).join("; "), Side: r.source_page_label ?? "",
});

function sheet(rows) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const heads = Object.keys(rows[0] || {});
  ws["!cols"] = heads.map((h) => ({ wch: Math.min(48, Math.max(h.length, ...rows.map((r) => String(r[h] ?? "").length)) + 2) }));
  if (rows.length) ws["!autofilter"] = { ref: ws["!ref"] };
  return ws;
}

export function buildWorkbook({ units = [], rows = [], pages = [] }) {
  const wb = XLSX.utils.book_new();
  if (units.length) XLSX.utils.book_append_sheet(wb, sheet(units.map(unitRow)), "Enheter");
  if (rows.length) XLSX.utils.book_append_sheet(wb, sheet(rows.map(mtoRow)), "MTO");
  const withProcess = pages.filter((p) => p.process);
  if (withProcess.length) {
    XLSX.utils.book_append_sheet(wb, sheet(withProcess.map((p) => ({
      Side: p.label, ...Object.fromEntries(Object.entries(PROCESS_LABELS).map(([k, l]) => [l, cell(p.process[k])])),
    }))), "Prosessdata");
  }
  return wb.SheetNames.length ? wb : null;
}

export function downloadWorkbook(data, fileName) {
  const wb = buildWorkbook(data);
  if (wb) XLSX.writeFile(wb, fileName);
  return !!wb;
}

/** [FASE 6-FIKS] 6z: CSV med BOM. Tekst som Excel ville lest som en formel får en apostrof foran. Tall røres ikke. */
export function toCsv(rows) {
  const safe = (v) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+([.,]\d+)?$/.test(v) ? `'${v}` : v);
  return `\ufeff${XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safe(v)])))))}`;
}
