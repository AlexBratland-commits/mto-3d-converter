import { normalizeComponentName, resolveParent } from "./geometryEngine.js";
import { flangeClass } from "./flangeStandard.js";
import { isGasket, withBranchFlangeSize } from "./flanges.js";
import { canonicalSizeKey } from "./parseUtils.js";
import { degreesBetween, elbowKind, vectorOf } from "./fittings.js";
import { insertGaskets } from "./pcfExport.js";
import { controlPoints, move } from "./routePlacement.js";

/* [FASE 6-FIKS] Det en PCF trenger i tillegg til 3D-modellen: ekte koordinater, linje og materiale. */
const FIELDS = ["description", "item_code", "schedule", "tag"];

export function withPcfData(components, { endpoints, origin = null, rows: list = [], process = null } = {}) {
  if (!components?.length) return components;
  const rows = list.map(withBranchFlangeSize);
  // Modellen kan være bygget fra 0,0,0. Forskyvningen er forskjellen til punktet på tegningen.
  const { ref } = controlPoints(components, endpoints);
  const by = ref ? ref.real.map((v, i) => v - ref.model[i]) : origin ? [origin.x, origin.y, origin.z] : null;
  const byId = new Map(components.map((c) => [String(c.id), c]));
  const parents = new Set(components.map((c) => String(resolveParent(c.connects_from, byId) ?? "")));
  const key = (c) => `${isGasket(c) ? "Gasket" : normalizeComponentName(c.component)}|${canonicalSizeKey(c.size_dn_nps || c.size)}`;
  const isBlind = (r) => /BLIND|\bBLD\b/i.test(r.description || "");

  // Vinkelen på et bend, regnet fra delene på hver side.
  const angleOf = (b) => {
    const into = byId.get(String(resolveParent(b.connects_from, byId) ?? "")), out = components.find((x) => String(resolveParent(x.connects_from, byId) ?? "") === String(b.id) && Number.isFinite(x.start_x) && vectorOf(x));
    const u = into && Number.isFinite(into.start_x) ? vectorOf(into) : null, deg = u && out ? degreesBetween(u, vectorOf(out)) : null;
    return deg === null ? null : [45, 90].find((a) => Math.abs(a - deg) <= 5) || null;
  };
  const elbow = (r) => Number(String(r.description || "").match(/\b(45|90)\b\s*(?:°|DEG|LR|SR|$)?/i)?.[1]) || null;

  return insertGaskets(components).map((source) => {
    const c = by && Number.isFinite(source.start_x) ? move(source, by) : { ...source };
    let own = rows.filter((r) => (c.item_no ? String(r.item_no) === String(c.item_no) : key(r) === key(c)));
    if (c.component === "Flange" && !c.item_no && own.some(isBlind)) {
      const outer = !parents.has(String(c.id)), onFlange = byId.get(String(resolveParent(c.connects_from, byId) ?? ""))?.component === "Flange";
      if (outer === onFlange) own = own.filter((r) => isBlind(r) === outer);
    }
    if (c.component === "Bend" && own.length > 1 && own.every(elbow)) { const angle = angleOf(source); if (angle) own = own.filter((r) => elbow(r) === angle); }
    if (c.component === "Bend" && !c.description && new Set(own.map((r) => elbowKind(r.description) || "LR")).size > 1) c._mixedRadius = true; // [FASE 6-FIKS] 6t
    // Passer flere ulike rader, vet vi ikke hvilken det er. Feltet står da tomt.
    const pick = (f) => { const values = new Set(own.map((r) => String(r[f] ?? "").trim())); return values.size === 1 ? [...values][0] || null : null; };
    FIELDS.forEach((f) => { if (!c[f]) { const v = pick(f); if (v) c[f] = v; } });
    // Trykklassen er den samme på alle radene som passer, ellers er den ukjent. Brukes til flensmålene i STEP.
    if (c.component === "Flange" && !c.rating) { const classes = new Set(own.map((r) => flangeClass(r.rating, r.description))); if (classes.size === 1 && [...classes][0]) c.rating = `${[...classes][0]}LB`; }
    if (process) { c.line_no ||= process.line_no || null; c.piping_class ||= process.piping_class || null; c.revision ||= process.revision || null; }
    return c;
  });
}
