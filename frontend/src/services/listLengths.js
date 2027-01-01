import { normalizeComponentName } from "./geometryEngine.js";
import { normalizeSizeToDN, parsePrimaryDN } from "./parseUtils.js";
import { isRead } from "./routePlacement.js";

/* [FASE 10-FIKS] 10d: Lengden på flens, ventil, overgang og plugg når materiallisten oppgir den. */
const TYPES = new Set(["Flange", "Spectacle Blind", "Valve", "Reducer", "Plug", "Cap"]), ENDS = new Set(["Plug", "Cap"]);
const sizes = (r) => normalizeSizeToDN(r.size_dn_nps || r.size || "").split(/\s*x\s*/i).map(parsePrimaryDN).filter(Boolean).sort((a, b) => b - a).join("x");
const keyOf = (r) => `${normalizeComponentName(r.component)}|${sizes(r)}`;
const lengthOf = (r) => {
  const mm = Number(r.quantity ?? 1) > 1 ? Number(r.piece_mm) : Number(r.length_mm);
  return r.length_ambiguous || (r._reviewReasons || []).some((t) => /uenige om (lengde|komponent|størrelse)/.test(t)) || !(mm > 0) ? null : mm;
};

/** `plugs`: ta med lengden på plugger også. Kalleren må da se at den hører hjemme i målet. */
export function withListLengths(items, rows = [], { plugs = false } = {}) {
  const known = new Map();
  rows.filter((r) => TYPES.has(normalizeComponentName(r.component)) && sizes(r)).forEach((r) => { const k = keyOf(r), mm = lengthOf(r); known.set(k, known.has(k) && known.get(k) !== mm ? null : mm); });
  return items.map((c) => {
    const mm = TYPES.has(c.component) ? known.get(keyOf(c)) : null;
    if (!mm) return c;
    if (isRead(c)) {
      const { _unwritten: _u, ...rest } = c;
      if (Math.abs(Number(c.length_mm) - mm) <= 1) return rest;
      return { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), `Målet på tegningen er lest som ${c.length_mm} mm, men materiallisten har ${mm} mm`] };
    }
    if (ENDS.has(c.component) && !plugs) return c;
    // En flens uten eget mål er en del av målet til naboen, så bare tykkelsen settes.
    if (c.component === "Flange") return { ...c, _flange_mm: mm, _listLength_mm: mm };
    const { _needsLengthReview: _n, ...rest } = c;
    return { ...rest, length_mm: mm, _lengthSource: "MTO", _listLength_mm: mm };
  });
}

/** Plugger får lengden bare når røret foran viste seg å ha den med i målet sitt. */
export function keepProvenPlugs(items, before) {
  const open = items.filter((c) => ENDS.has(c.component) && c._listLength_mm);
  const cut = (c) => items.some((p) => p._includes_mm >= c._listLength_mm && String(p.id) === String(c.connects_from));
  return open.every(cut) ? items : before;
}

export function listLengthInfo(components) {
  const on = components.filter((c) => c._listLength_mm && Number(c.length_mm) === c._listLength_mm);
  return on.length ? [`${on.length} ${on.length === 1 ? "del har" : "deler har"} lengde fra materiallisten, fordi målet ikke er lest på tegningen: ${on.map((c) => `${c.component} ${c.size_dn_nps} ${c.length_mm} mm`).join(", ")}.`] : [];
}
