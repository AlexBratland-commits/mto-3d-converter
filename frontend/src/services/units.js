import { normalizeComponentName } from "./geometryEngine.js";
import { getPipeDimensions, valveBranchDN } from "./parseUtils.js";

/* ================================================================
   [FASE 3c] Enhetsliste – én enhet per ventil, flens og støtte som
   det skal designes isolasjonskasse for. Bygges deterministisk fra
   MTO-rader, tittelfelt og kundens markeringer i PDF-en.
   ================================================================ */

const PREFIX_TYPE = { vlv: "Ventil", flg: "Flens", sup: "Støtte" };
const MTO_TYPE = { Valve: "Ventil", Flange: "Flens", Support: "Støtte" };
const TAG_RE = /^\d{2}[A-Z]{2,4}\d{3,}[A-Z]?$/;

/** Tolker kundens tekstbokser på én side. */
export function parseMarkups(annotations = []) {
  const units = [], includedIn = [], classes = [];
  let verifyClass = false, heatTrace = false;
  annotations.forEach((lines) => {
    const first = lines[0];
    // [FASE 5-FIKS] Én boks kan ha flere tagger, og noen er skrevet med mellomrom etter bindestreken.
    const prefixed = lines.map((l) => l.match(/^(vlv|flg|sup)-\s*(.+)$/i)).filter(Boolean);
    const included = first.match(/^incl\.?\s+in\s+(.+)$/i);
    const insul = first.match(/^(?:insul(?:ation)?\.?\s+class|class\s+insul(?:ation)?\.?)\s+(?:changed?\s+to\s+)?(.+)$/i);
    if (prefixed.length) prefixed.forEach((m) => units.push({ tag: `${m[1]}-${m[2].trim()}`, type: PREFIX_TYPE[m[1].toLowerCase()] }));
    else if (included) includedIn.push(included[1].trim());
    else if (insul) { classes.push(insul[1].trim()); verifyClass ||= lines.some((l) => /\bverify\b/i.test(l)); heatTrace ||= /\+\s*HT\b/i.test(insul[1]); }
    else if (TAG_RE.test(first)) {
      const cls = lines.map((l) => l.match(/klasse\s*(\S+)/i)).find(Boolean);
      units.push({
        tag: first,
        type: /SV|V\d/.test(first) ? "Ventil" : null,
        insulation_class: cls ? cls[1] : null,
        order_no: lines.find((l) => /^\d{6}$/.test(l)) || null,
        note: lines.slice(1).filter((l) => !/^\d{6}$/.test(l)).join(" ") || null,
      });
    }
  });
  return { units, includedIn, classes: [...new Set(classes)], verifyClass, heatTrace };
}

function withProcess(unit, process) {
  const p = process || {};
  return {
    line_no: p.line_no ?? null, piping_class: p.piping_class ?? null, line_material: p.material ?? null,
    max_temp_c: p.max_temp_c ?? null, operating_temp_c: p.operating_temp_c ?? null,
    design_pressure_barg: p.design_pressure_barg ?? null,
    insulation_thickness_mm: p.insulation_thickness_mm ?? null,
    heat_trace: p.heat_trace ?? null, paint_system: p.paint_system ?? null,
    ...unit,
  };
}

/**
 * pages: [{ key, label, annotations, process }], rows: MTO-rader med source_page.
 * Samme tag på flere sider (P&ID + iso) blir én enhet.
 */
export function buildUnits(rows = [], pages = []) {
  const byTag = new Map();
  const add = (unit) => {
    const existing = byTag.get(unit.key);
    if (!existing) { byTag.set(unit.key, unit); return; }
    Object.entries(unit).forEach(([k, v]) => { if ((existing[k] === null || existing[k] === undefined || existing[k] === "") && v !== null) existing[k] = v; });
    existing.marked = existing.marked || unit.marked;
    existing.pages = [...new Set([...existing.pages, ...unit.pages])];
  };

  const pageByKey = new Map(pages.map((p) => [p.key, p]));
  // MTO først: den har størrelse, materiale og linjedata.
  rows.forEach((r) => {
    // En monoflange er en ventil med flens, men normaliseres til flens på navnet.
    const type = /MONOFLANGE/i.test(`${r.component} ${r.description || ""}`) ? "Ventil" : MTO_TYPE[normalizeComponentName(r.component)];
    // Lås er ikke en ventil, og sko/sveist feste er deler av en støtte – ikke egne enheter.
    if (!type || /\bLOCK\b|\bSHOE\b/i.test(`${r.component} ${r.description || ""}`)) return;
    const page = pageByKey.get(r.source_page);
    const dims = getPipeDimensions(r.size_dn_nps);
    const parts = String(r.item_no ?? "").split(/[\s,]+/).filter(Boolean);
    const count = Math.max(1, Math.round(Number(r.quantity) || 1));
    for (let i = 0; i < count; i++) {
      const letter = { Ventil: "V", Flens: "F", Støtte: "S" }[type];
      const position = parts.length === count ? parts[i] : parts[0];
      const suffix = parts.length === count || count === 1 ? "" : `.${i + 1}`;
      const supportRef = type === "Støtte" ? ((r.description || "").match(/^Ref\.?\s*(\S+)/i) || [])[1] : "";
      const tag = r.tag && count === 1 ? r.tag : supportRef || `${letter}${position ?? "?"}${suffix}`;
      add(withProcess({
        key: r.tag && count === 1 ? r.tag : `${r.source_page || "mto"}:${tag}`,
        tag, type, position: position ?? null, size: r.size_dn_nps || null, od_mm: dims?.od_mm ?? null,
        rating: r.rating || null, material: r.material || null, insulation_class: null,
        description: r.description || r.component, marked: false,
        pages: page ? [page.label] : [], pageKey: r.source_page || null, row_review: r._reviewReasons || null,
      }, page?.process));
    }
  });

  // Kundens tag «Sup-…-S17» / «Vlv-34-HCV-1» peker på en MTO-rad på samme ark: posisjon 17
  // av samme type, eller samme ventiltag. Da er det én enhet, ikke to.
  const adoptMtoUnit = (page, u, loneTag) => {
    const pos = (u.tag.match(/-[SF](\d+)$/i) || [])[1];
    // [FASE 5-FIKS] Én merket ventil og én ventil uten tag på arket: det er samme ventil.
    const valves = [...byTag.values()].filter((m) => !m.marked && m.pageKey === page.key && m.type === "Ventil");
    const lone = loneTag && u.type === "Ventil" && valves.length === 1 && /^V[\d?]/.test(valves[0].tag) ? valves[0] : null;
    const twin = lone || [...byTag.values()].find((m) => !m.marked && m.pageKey === page.key && m.type === u.type
      && (u.type === "Ventil" ? u.tag.toUpperCase().endsWith(`-${m.tag.toUpperCase()}`) : pos && m.position === pos));
    if (!twin) return;
    byTag.delete(twin.key);
    byTag.set(u.tag, { ...twin, key: u.tag, tag: u.tag, ...(lone ? { row_review: [...(lone.row_review || []), `Koblet til pos ${lone.position}: eneste ventil på arket`] } : {}) });
  };

  // [FASE 5-FIKS] «…-F48» peker på pos 48. Et nav er ikke en egen enhet, men kunden kan ha merket det som flens.
  const fromPosition = (page, u) => {
    const pos = u.type === "Flens" ? (u.tag.match(/-F(\d+)$/i) || [])[1] : null;
    const row = pos && rows.find((r) => r.source_page === page.key && /^(hub|blindnav)$/i.test(r.component || "") && String(r.item_no).split(/[\s,]+/).includes(pos));
    return row ? { position: pos, size: row.size_dn_nps || null, od_mm: getPipeDimensions(row.size_dn_nps)?.od_mm ?? null, rating: row.rating || null, material: row.material || null } : {};
  };

  pages.forEach((page) => {
    const { units, classes, verifyClass, heatTrace } = parseMarkups(page.annotations);
    const loneTag = units.filter((u) => u.type === "Ventil").length === 1;
    units.forEach((u) => { adoptMtoUnit(page, u, loneTag); add(withProcess({
      key: u.tag, tag: u.tag, type: u.type, position: null, size: null, od_mm: null, rating: null, material: null, ...fromPosition(page, u),
      insulation_class: u.insulation_class ?? (classes.length === 1 ? classes[0] : null),
      class_candidates: u.insulation_class || classes.length < 2 ? null : classes,
      verify_class: verifyClass && !u.insulation_class ? true : null,
      ...(heatTrace && classes.length === 1 ? { heat_trace: "Ja, fra kundens merknad" } : {}),
      order_no: u.order_no ?? null, note: u.note ?? null, description: null,
      marked: true, pages: [page.label], pageKey: page.key,
    }, page.process)); });
  });

  return [...byTag.values()].map((u) => {
    const page = pageByKey.get(u.pageKey);
    // Klassen i tittelfeltet gjelder linjen. Kundens markering går foran når den finnes.
    const cls = u.insulation_class ?? (u.class_candidates ? null : page?.process?.insulation_class ?? null);
    const review = [...(u.row_review || [])];
    // Linjens tykkelse gjelder linjens klasse. Avviker enhetens klasse, er tykkelsen ukjent.
    const lineClass = page?.process?.insulation_class ?? null;
    const thickness = cls !== null && lineClass !== null && cls === lineClass ? u.insulation_thickness_mm : null;
    if (!u.type) review.push("Ukjent enhetstype");
    if (u.class_candidates) review.push(`Flere isolasjonsklasser på arket: ${u.class_candidates.join(" / ")}`);
    else if (!cls) review.push("Isolasjonsklasse mangler");
    else if (thickness === null) review.push(`Tykkelse for klasse ${cls} er ikke oppgitt på arket`);
    if (u.verify_class) review.push(`Klasse ${cls ?? ""} skal bekreftes på stedet`);
    if (!u.size && u.type !== "Støtte") review.push("Størrelse mangler");
    // [FASE 5-FIKS] Kassen må ha plass til avgreiningen, selv om den ikke er en egen del i listen.
    const branch = u.type === "Ventil" ? valveBranchDN({ size_dn_nps: u.size, description: u.description, tag: u.tag }) : null;
    if (branch) review.push(`Har avgreining DN${branch}`);
    return { ...u, insulation_class: cls, insulation_thickness_mm: thickness, review };
  });
}
