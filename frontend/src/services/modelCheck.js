import { footSizes } from "./cutCheck.js";
import { withBranchFlangeSize } from "./flanges.js";
import { missingGaskets } from "./gaskets.js";
import { normalizeComponentName, resolveParent } from "./geometryEngine.js";
import { reviewReasons } from "./marks.js";
import { canonicalSizeKey, normalizeSizeToDN, parsePrimaryDN } from "./parseUtils.js";
import { withPcfData } from "./pcfData.js";
import { resolveParts } from "./pcfExport.js";
import { provenPipes, withoutJoints } from "./routePlacement.js";

/* ================================================================
   [FASE 6-FIKS] 6r: Én kontroll av modellen mot listen og mot seg selv.
   Kjøres når modellen bygges, og hver gang mennesket retter noe.
   ================================================================ */

// Påsveiste deler og låser inngår i MTO-en, men modelleres ikke i 3D. De skal derfor ikke
// etterlyses som «mangler i tegning» eller telle i nevneren for komponentscoren.
export function modelledItems(items = []) {
  const feet = footSizes(items); // [FASE 6-FIKS] 6o: foten tas ut, men kapplengdene må vite om den
  return items.filter((i) => {
    const type = normalizeComponentName(i.component);
    return !["WearPlate", "ReinforcingPad", "Bracing", "KOBLING", "HUB", "Blindnav", "WeldGap"].includes(type) && !/BASE ?PLATE/i.test(i.component || "") && !/\b(SHOE|LOCK)\b/i.test(i.component || "");
  }).map(withBranchFlangeSize).map((i) => (feet.has(parsePrimaryDN(i.size_dn_nps)) ? { ...i, _footSize: true } : i)); // [FASE 6-FIKS]
}

const sizeOf = (c) => canonicalSizeKey(c.size_dn_nps || c.size);

/** Antall deler per type og størrelse, begge veier. Rør kontrolleres med lengde i comparePipes. */
export function compareParts(components, rows) {
  const all = new Map();
  const add = (c, side, n) => {
    const component = normalizeComponentName(c.component), size = sizeOf(c), key = `${component}_${size}`;
    if (["Pipe", "Fastener"].includes(component)) return;
    const v = all.get(key) || { key, component, size, expected: 0, found: 0 };
    v[side] += n;
    all.set(key, v);
  };
  rows.forEach((r) => add(r, "expected", Number(r.quantity) || 1));
  components.forEach((c) => add(c, "found", 1));
  const list = [...all.values()];
  return {
    lomIssues: list.filter((v) => v.found < v.expected).map((v) => ({ ...v, missing: v.expected - v.found })),
    extraIssues: list.filter((v) => v.found > v.expected).map((v) => ({ ...v, extra: v.found - v.expected })),
  };
}

const BASE_MM = 30, PER_PIPE_MM = 8, NIPPLE_MM = 150, OLET_MM = 60, SPLIT_MM = 100, DN20_BEND_MM = 18;

/** Kappet rørlengde per størrelse. Det som ikke kan regnes ut, sies det fra om. */
export function comparePipes(components, rows) {
  const isPipe = (r) => normalizeComponentName(r.component) === "Pipe", dnOf = (r) => parsePrimaryDN(r.size_dn_nps || r.size);
  const listed = rows.filter(isPipe), model = new Map(), list = new Map();
  const of = (map, dn) => { if (!map.has(dn)) map.set(dn, { mm: 0, n: 0, slack: 0, open: false }); return map.get(dn); };
  listed.forEach((r) => { const v = of(list, dnOf(r)); v.n += 1; if (Number(r.length_mm) > 0 && !r.length_ambiguous) v.mm += Number(r.length_mm); else v.open = true; if (r._footSize) v.foot = true; });
  const parts = resolveParts(withPcfData(components, { rows })); // radien på bendene står i listen
  parts.forEach((p) => {
    if (p.component === "Pipe") { const v = of(model, p.dn); v.n += 1; if (!p.dir) v.open = true; else if (!p.gone) v.mm += Math.hypot(...p.b.map((x, i) => x - p.a[i])); }
  });
  parts.forEach((p) => {
    const v = model.get(p.dn);
    if (["Bend", "Tee"].includes(p.component) && !p.dir) { if (v && !p.ends) v.open = true; if (v && p.component === "Bend" && p.dn === 20) v.slack += DN20_BEND_MM; }
    if (v && p.component === "Flange" && !p.c._fromStandard && (p.c._lengthSource === "ASME_estimate" || !p.dir)) v.slack += SPLIT_MM;
    if (p.component === "Weldlet") (p.branches || []).forEach((b) => { const on = model.get(b.dn); if (on) on.slack += OLET_MM; });
  });
  // En nippel kan være lest som rør, og omvendt.
  const nipples = (items) => items.filter((r) => normalizeComponentName(r.component) === "Nipple");
  nipples(rows).forEach((r) => { const v = model.get(dnOf(r)); if (v) v.slack += Math.max(NIPPLE_MM, Number(r.length_mm) || 0) * (Number(r.quantity) || 1); });
  const out = [], name = (dn) => (dn ? `DN${dn}` : "uten størrelse"), nippleSizes = new Set(nipples([...rows, ...components]).map(dnOf));
  new Set([...list.keys(), ...model.keys()]).forEach((dn) => {
    const a = list.get(dn), b = model.get(dn);
    if (!a) { if (!nippleSizes.has(dn)) out.push(`Rør ${name(dn)}: ${Math.round(b.mm)} mm i modellen, men størrelsen står ikke i materiallisten.`); return; }
    if (!b) { if (!nippleSizes.has(dn) && !a.foot) out.push(`Rør ${name(dn)}: ${a.mm ? `${Math.round(a.mm)} mm` : "står"} i materiallisten, men finnes ikke i modellen.`); return; }
    if (a.open || b.open) { out.push(`Rør ${name(dn)} er ikke kontrollert mot listen. ${a.open ? "En lengde i listen mangler eller er usikker." : "Et mål eller et standardmål mangler i modellen."}`); return; }
    const off = Math.round(b.mm - a.mm);
    if (Math.abs(off) > BASE_MM + PER_PIPE_MM * Math.max(a.n, b.n) + b.slack) out.push(`Rør ${name(dn)}: ${Math.round(a.mm)} mm i materiallisten, ${Math.round(b.mm)} mm i modellen (${Math.abs(off)} mm ${off > 0 ? "mer" : "mindre"}).${a.foot && off < 0 ? " Foten på en støtte kan være kappet av samme rør." : ""}`);
  });
  return out;
}

const pointsOf = (c) => [["start_x", "start_y", "start_z"], ["end_x", "end_y", "end_z"]].map((k) => k.map((n) => Number(c[n]))).concat(c.centre ? [c.centre] : [], c.branch_points || []);
const between = (p, q) => Math.hypot(...p.map((v, i) => v - q[i]));
function toSegment(p, a, b) {
  const ab = b.map((v, i) => v - a[i]), l2 = ab.reduce((s, v) => s + v * v, 0);
  const t = l2 ? Math.max(0, Math.min(1, p.reduce((s, v, i) => s + (v - a[i]) * ab[i], 0) / l2)) : 0;
  return between(p, a.map((v, i) => v + ab[i] * t));
}
const ON_PIPE = new Set(["Support", "DeckPenetration", "Weldlet", "Instrument"]), FACED = /flange|valve|blind/i;
const HOLE_MM = 5, GASKET_MM = 10;

/** Hull og løse deler, regnet fra koordinatene slik de står nå. */
export function findBreaks(components) {
  const byId = new Map(components.map((c) => [String(c.id), c])), gaps = [], loose = [];
  let roots = 0;
  components.forEach((c, index) => {
    if (!pointsOf(c).slice(0, 2).every((p) => p.every(Number.isFinite))) { loose.push(`${c.component} ${c.size_dn_nps || ""} (nr. ${c.id}) mangler plassering.`); return; }
    const ref = String(resolveParent(c.connects_from, byId) ?? ""), parent = byId.get(ref);
    if (!parent) {
      if (!ref || /^(START|ORPHAN)$/i.test(ref)) { if (c.component !== "Support") roots += 1; return; }
      loose.push(`${c.component} ${c.size_dn_nps || ""} (nr. ${c.id}) henger på nr. ${ref.replace("BRANCH:", "")}, som ikke finnes.`);
      return;
    }
    const mine = pointsOf(c), theirs = pointsOf(parent);
    if (!theirs.flat().every(Number.isFinite)) return;
    const on = ON_PIPE.has(c.component) || ON_PIPE.has(parent.component);
    const gap = Math.min(...mine.flatMap((p) => theirs.map((q) => between(p, q))), ...(on ? [...mine.map((p) => toSegment(p, theirs[0], theirs[1])), ...theirs.map((q) => toSegment(q, mine[0], mine[1]))] : []));
    const joint = c._joint || (FACED.test(c.component) && FACED.test(parent.component));
    if (gap > (joint ? GASKET_MM : HOLE_MM)) gaps.push({ index, gap: Math.round(gap), currComp: `${parent.component} nr. ${parent.id}`, nextComp: `${c.component} nr. ${c.id}`, suggestion: "Et rør eller en del mangler, eller et mål er feil" });
  });
  return { continuityIssues: gaps, loose, roots };
}

/** [FASE 8-FIKS] 8b: samme type og hovedstørrelse, men en annen minste størrelse enn listen har. */
export function compareSmallSizes(components, rows) {
  const TWO = ["Reducer", "Tee", "Weldlet"], all = (c) => normalizeSizeToDN(c.size_dn_nps || c.size).split(/\s*x\s*/i).map(parsePrimaryDN).filter(Boolean).sort((a, b) => b - a);
  const key = (c) => `${normalizeComponentName(c.component)}_${sizeOf(c)}`, seen = new Set();
  return components.flatMap((c) => {
    const sizes = all(c), same = rows.filter((r) => key(r) === key(c)).map(all);
    if (!TWO.includes(normalizeComponentName(c.component)) || sizes.length < 2 || !same.length || same.some((s) => s.length < 2 || s.join() === sizes.join())) return [];
    const text = `${c.component} er lest som ${sizes.map((d) => `DN${d}`).join("x")}, men materiallisten har ${[...new Set(same.map((s) => s.map((d) => `DN${d}`).join("x")))].join(" og ")}.`;
    return seen.has(text) ? [] : (seen.add(text), [text]);
  });
}

const OWN = /frittstående rørløp|mangler plassering\.$|som ikke finnes\.$|ikke med i modellen/;
/** Avvikene regnet på nytt for delene slik de står. `rows` er materiallisten modellen ble bygget mot. */
export function recheck(components, diagnostics, rows = []) {
  const lom = modelledItems(rows), { lomIssues, extraIssues } = compareParts(components, lom), { continuityIssues, loose, roots } = findBreaks(components);
  const extra = lom.length ? withoutJoints(extraIssues, rows) : [], pipeIssues = lom.length ? comparePipes(components, lom) : [];
  const topologyWarnings = [
    ...(roots > 1 ? [`Fant ${roots} frittstående rørløp uten forbindelse til hverandre. Avstanden mellom dem er ikke kjent. Sjekk om det mangler en kobling.`] : []),
    ...loose, ...(diagnostics.topologyWarnings || []).filter((t) => !OWN.test(t)),
  ];
  const sizeIssues = compareSmallSizes(components, lom);
  // [FASE 8-FIKS] 8e: rør som ikke ligger mellom to punkter med koordinater, kan ha feil retning eller mål uten at noe annet avslører det.
  const proven = Array.isArray(diagnostics.endpoints) ? provenPipes(components, diagnostics.endpoints) : null;
  const pipes = components.filter((c) => c.component === "Pipe"), loosePipes = proven ? pipes.filter((c) => !c._approved && !proven.has(String(c.id))).map((c) => String(c.id)) : [];
  const unproven = !loosePipes.length ? "" : loosePipes.length === pipes.length ? NO_COORDINATES : `${loosePipes.length} av ${pipes.length} rør ligger ikke mellom to punkter med koordinater (nr. ${loosePipes.slice(0, 12).join(", ")}${loosePipes.length > 12 ? " …" : ""}). Retning og mål på dem er ikke kontrollert mot koordinatene.`;
  const gaskets = missingGaskets(components, lom);
  // [FASE 10-FIKS] 10g: sveiseåpningen er et kort rør i modellen, ikke en egen del.
  const gaps = rows.filter((r) => normalizeComponentName(r.component) === "WeldGap").reduce((n, r) => n + (Number(r.quantity) || 1), 0) - components.filter((c) => c.component === "Pipe" && c.length_mm > 0 && c.length_mm <= 5).length;
  const info = [...(diagnostics.info || []).filter((t) => !OWN.test(t)), ...(gaskets ? [`${gaskets} ${gaskets === 1 ? "pakning" : "pakninger"} i materiallisten er ikke med i modellen, fordi tykkelsen ikke er kjent. Lengden kan være noen millimeter for kort.`] : []), ...(gaps > 0 ? [`${gaps} ${gaps === 1 ? "sveiseåpning" : "sveiseåpninger"} i materiallisten er ikke med i modellen som eget mål.`] : [])];
  const issues = lomIssues.length + extra.length + pipeIssues.length + sizeIssues.length + continuityIssues.length + topologyWarnings.length + (diagnostics.ruleWarnings?.length || 0) + (diagnostics.drawingNotes?.length || 0);
  const open = components.filter((c) => reviewReasons(c).length).length;
  return { ...diagnostics, lomIssues, extraIssues: extra, pipeIssues, sizeIssues, unproven, continuityIssues, topologyWarnings, info, unlisted: !lom.length, openRows: open, reconciliationStatus: issues || open ? "deviation" : lom.length && !unproven ? "safe" : "unchecked" };
}

const NO_COORDINATES = "Retninger og enkeltmål er ikke kontrollert, for tegningen har ikke koordinater å sammenligne med. Se at nord, retningene og målene stemmer med tegningen.";
/** [FASE 6-FIKS] 6v: Alt som er åpent når en fil av modellen lastes ned. */
export function openFindings(diagnostics, rows = []) {
  const d = diagnostics || {}, unsure = rows.filter((r) => r._needsReview).length;
  return [
    ...(d.lomIssues || []).map((i) => `Mangler i modellen: ${i.missing} × ${i.component} ${i.size}.`),
    ...(d.extraIssues || []).map((i) => `Flere enn i materiallisten: ${i.extra} × ${i.component} ${i.size}.`),
    ...(d.pipeIssues || []), ...(d.sizeIssues || []),
    ...(d.continuityIssues || []).map((i) => `Hull på ${i.gap} mm mellom ${i.currComp} og ${i.nextComp}.`),
    ...(d.topologyWarnings || []), ...(d.ruleWarnings || []), ...(d.drawingNotes || []),
    ...(d.openRows ? [`${d.openRows} ${d.openRows === 1 ? "rad i modellen er" : "rader i modellen er"} merket for kontroll.`] : []),
    ...(unsure ? [`${unsure} ${unsure === 1 ? "rad i materiallisten er" : "rader i materiallisten er"} merket for kontroll.`] : []),
    ...(d.unproven ? [d.unproven] : []),
    ...((d.reconciliationStatus === "unchecked" && !d.unproven) || d.unlisted ? ["Modellen er ikke kontrollert mot en materialliste."] : []),
  ];
}
