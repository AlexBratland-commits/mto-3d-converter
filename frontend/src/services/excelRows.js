import * as XLSX from "xlsx";

/* [FASE 6-FIKS] 6n: Eneste sted fremmede Excel-filer åpnes. Kjøres bare i excelWorker.js, aldri i siden selv. */

/** Radene i arket. Med `prefer` velges arket med det navnet når det finnes. */
export function sheetRows(wb, prefer = "") {
  const name = wb.SheetNames.find((n) => prefer && n.trim().toUpperCase() === prefer) ?? wb.SheetNames[0];
  return XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: "" });
}

// CSV leses som tekst med raw:true, slik at f.eks. «1-1/2» ikke tolkes som dato.
export const openWorkbook = ({ text, buffer }) => (typeof text === "string" ? XLSX.read(text, { type: "string", raw: true }) : XLSX.read(buffer, { type: "array" }));
