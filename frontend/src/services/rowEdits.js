/* [FASE 6-FIKS] 6s, 6x: Det som skjer med en rad når mennesket retter eller godkjenner den. */

const CLEARS = { length_mm: /lengde|\bmm\b/i, quantity: /antall|posisjonsnummer/i, size_dn_nps: /størrelse|DN\d/i, component: /komponent|lest som/i, schedule: /schedule/i, tag: /\btag\b/i };

/** Etter retting i materiallisten: flagget som gjaldt feltet er besvart, og gamle bekreftelser gjelder ikke lenger. */
export function afterListEdit(row, fields) {
  const { _weightCheck: _w, _doubleRead: _d, _approved: _a, ...out } = row;
  if (fields.some((f) => ["length_mm", "quantity"].includes(f))) delete out.piece_mm;
  if (fields.includes("length_mm") && Number(out.length_mm) > 0) out.length_ambiguous = false;
  if (fields.includes("component")) { out._componentByHand = true; delete out._dict; } // [FASE 7-FIKS] 7b: mennesket går foran ordboken
  const left = (out._reviewReasons || []).filter((r) => !fields.some((f) => CLEARS[f]?.test(r) && (f !== "length_mm" || Number(out.length_mm) > 0)));
  return { ...out, _reviewReasons: left, _needsReview: left.length > 0 };
}

/** Mennesket har sammenlignet raden med tegningen. Lengden regnes da som total for raden. */
export const approveRow = (row) => ({ ...row, _approved: true, _needsReview: false, _reviewReasons: [], ...(Number(row.length_mm) > 0 ? { length_ambiguous: false } : {}) });

/** Ny del på slutten av modellen: egen id, koblet til siste del, og uten lengde til den er skrevet inn. */
export function newModelRow(rows) {
  const last = rows.at(-1) || {}, used = new Set(rows.map((r) => String(r.id)));
  let n = rows.length + 1;
  while (used.has(String(n))) n += 1;
  const way = String(last.direction || "").split(/-to-/i).at(-1) || "";
  const end = Object.fromEntries(["x", "y", "z"].flatMap((a) => { const v = last[`end_${a}`] ?? 0; return [[`start_${a}`, v], [`end_${a}`, v]]; }));
  return {
    id: String(n), connects_from: last.id === undefined ? "START" : String(last.id), item_no: Math.max(0, ...rows.map((r) => Number(r.item_no) || 0)) + 1,
    component: "Pipe", size_dn_nps: last.size_dn_nps || "", schedule: last.schedule || "", direction: way, length_mm: null, ...(last.line_no ? { line_no: last.line_no } : {}), ...end, _isNew: true, _addedByHand: true,
  };
}
