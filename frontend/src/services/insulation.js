import { buildUnits } from "./units.js";
import { normalizeComponentName } from "./geometryEngine.js";

/* [FASE 5-FIKS] Isolasjonstykkelse per del. Bare tall fra tegningen brukes. Ukjent er null, aldri linjens verdi. */
const UNIT_TYPE = { Valve: "Ventil", Flange: "Flens" };

export function withInsulation(components = [], rows = [], page = null, pages = [page]) {
  if (!page?.process) return components;
  const line = page.process.insulation_thickness_mm ?? null;
  // Kundens merking kan stå på en annen side (P&ID) enn isometrien, så alle sidene må med.
  const units = buildUnits(rows, pages);
  return components.map((c) => {
    const name = normalizeComponentName(c.component);
    if (name === "Support") return { ...c, insulation_thickness_mm: null };
    const unit = units.find((u) => (c.tag && u.tag === c.tag)
      || (u.pageKey === page.key && UNIT_TYPE[name] === u.type && c.item_no && u.position === String(c.item_no)));
    return { ...c, insulation_thickness_mm: unit ? unit.insulation_thickness_mm : line };
  });
}

/** Tekst ved bryteren: hvilke tykkelser som vises, og hvilke deler som mangler. */
export function insulationSummary(components = []) {
  const parts = components.filter((c) => !/support|plug|instrument|penetration/i.test(c.component || ""));
  const thicknesses = [...new Set(parts.map((c) => c.insulation_thickness_mm).filter((t) => t > 0))];
  const missing = thicknesses.length ? parts.filter((c) => !(c.insulation_thickness_mm > 0)).map((c) => c.tag || `${c.component} ${c.item_no ?? ""}`.trim()) : [];
  return { thicknesses, missing };
}
