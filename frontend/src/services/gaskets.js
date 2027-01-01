import { flangeJoints, isGasket, listedGaskets } from "./flanges.js";
import { getVector } from "./geometryEngine.js";
import { parsePrimaryDN } from "./parseUtils.js";
import { controlPoints, pathFinder, placeRoute } from "./routePlacement.js";

const GAP_MM = 2; // en sveiseåpning som ikke er lest

/** Lik tykkelse i alle retninger. Mangler det en sveiseåpning, må bare én tykkelse være mulig. */
function thicknessFrom(answers, loose, joints) {
  const mean = answers.reduce((s, a) => s + a.t * a.n, 0) / answers.reduce((s, a) => s + a.n, 0);
  if (joints < 2) return null;
  if (!loose && mean >= 1.5 && answers.every((a) => Math.abs(a.t - mean) * a.n <= 0.6)) return mean;
  const low = Math.max(...answers.map((a) => a.t - GAP_MM / a.n)), high = Math.min(...answers.map((a) => a.t + GAP_MM / a.n));
  return high >= low && high - low < 0.5 && low >= 1.5 ? (low + high) / 2 : null;
}

/** Tykkelsen kan stå i beskrivelsen, f.eks. «1.5MM». Koordinatene må likevel stemme med den. */
function listedThickness(rows, dn, answers) {
  const found = new Set(rows.filter((r) => isGasket(r) && parsePrimaryDN(r.size_dn_nps) === dn).map((r) => Number(String(r.description || "").match(/\b(\d(?:[.,]\d)?)\s*MM\b/i)?.[1]?.replace(",", "."))));
  const [t] = found;
  return found.size === 1 && t > 0 && answers.every((a) => Math.abs(a.t - t) * a.n <= GAP_MM) ? t : null;
}

/**
 * [FASE 6-FIKS] Målene på noen tegninger er uten pakninger. Da mangler modellen like mye i hver retning
 * som pakningene er tykke (inntil 5 mm). Tykkelsen regnes ut bare når alle retninger gir samme svar, ellers røres ingenting.
 */
export function addGaskets(items, endpoints, rows = []) {
  const out = solve(items, endpoints, rows, false);
  return out === items ? solve(items, endpoints, rows, true) : out;
}

/** `outer`: siste punkt på tegningen kan ligge på yttersiden av pakningen i enden. */
function solve(items, endpoints, rows, outer) {
  const placed = placeRoute(items), joints = flangeJoints(placed), listed = listedGaskets(rows);
  if (!joints.length) return items;
  const { known, ref, full, offset } = controlPoints(placed, endpoints);
  const path = pathFinder(placed), answers = [];
  const dns = new Set();
  const beyond = new Set();
  let loose = false, most = 0;
  for (const k of ref ? known.filter((x) => x !== ref && full(x)) : []) {
    const route = path(k.c), from = path(ref.c);
    if (ref.s !== "start" || !route.includes(ref.c) || from.length > 1) continue; // bare ruter som går fra utgangspunktet
    const between = joints.filter((j) => route.includes(j.c));
    const sum = [0, 0, 0];
    const facing = outer && k.s === "end" && ["Valve", "Flange"].includes(k.c.component) && between.some((j) => j.c === k.c || j.p === k.c) && getVector(k.c.direction);
    if (facing) { facing.forEach((v, i) => { sum[i] += v; }); beyond.add(k.c); }
    most = Math.max(most, between.length);
    between.forEach((j) => { getVector(j.c.direction).forEach((v, i) => { sum[i] += v; }); dns.add(j.dn); });
    const off = offset(k);
    if (!between.length || off.some((v, i) => !sum[i] && Math.abs(v) > GAP_MM)) return items;
    off.forEach((v, i) => { if (sum[i]) answers.push({ t: v / sum[i], n: Math.abs(sum[i]) }); else if (Math.abs(v) > 1) loose = true; });
  }
  const enough = [...dns].every((dn) => listed.get(dn) >= joints.filter((j) => j.dn === dn).length + beyond.size);
  if (outer && (!beyond.size || loose || answers.length < 2)) return items; // svakere bevis, så alt må stemme
  if (!answers.length || dns.size !== 1 || !enough) return items;
  const thickness = outer ? (answers.every((a) => Math.abs(a.t - answers[0].t) <= 0.3) ? answers[0].t : null) : thicknessFrom(answers, loose, most) ?? listedThickness(rows, [...dns][0], answers);
  if (!(thickness >= 1 && thickness <= 5)) return items;
  const after = new Set(joints.filter((j) => dns.has(j.dn)).map((j) => String(j.c.id)));
  return items.map((c) => (after.has(String(c.id)) ? { ...c, _gasket_mm: Math.round(thickness * 10) / 10 } : c));
}

/** [FASE 6-FIKS] 6z: Pakninger som står i listen, men som modellen ikke har plass til. */
export function missingGaskets(components, rows = []) {
  const open = flangeJoints(components).filter((j) => {
    const gap = Math.min(...["start", "end"].map((k) => Math.hypot(...["x", "y", "z"].map((a) => j.c[`start_${a}`] - j.p[`${k}_${a}`]))));
    return !(gap >= 1);
  });
  return open.length && [...listedGaskets(rows)].some(([dn, n]) => n !== 0 && open.some((j) => j.dn === dn)) ? open.length : 0;
}
