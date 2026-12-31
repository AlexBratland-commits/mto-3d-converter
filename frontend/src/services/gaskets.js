import { flangeJoints, listedGaskets } from "./flanges.js";
import { getVector } from "./geometryEngine.js";
import { controlPoints, pathFinder, placeRoute } from "./routePlacement.js";

/**
 * [FASE 6-FIKS] Målene på noen tegninger er uten pakninger. Da mangler modellen like mye i hver retning
 * som pakningene er tykke (inntil 5 mm). Tykkelsen regnes ut bare når alle retninger gir samme svar, ellers røres ingenting.
 */
export function addGaskets(items, endpoints, rows = []) {
  const placed = placeRoute(items), joints = flangeJoints(placed), listed = listedGaskets(rows);
  if (!joints.length) return items;
  const { known, ref, full, offset } = controlPoints(placed, endpoints);
  const path = pathFinder(placed), answers = [];
  const dns = new Set();
  for (const k of ref ? known.filter((x) => x !== ref && full(x)) : []) {
    const route = path(k.c), from = path(ref.c);
    if (ref.s !== "start" || !route.includes(ref.c) || from.length > 1) continue; // bare ruter som går fra utgangspunktet
    const between = joints.filter((j) => route.includes(j.c));
    const sum = [0, 0, 0];
    between.forEach((j) => { getVector(j.c.direction).forEach((v, i) => { sum[i] += v; }); dns.add(j.dn); });
    const off = offset(k);
    if (between.length < 2 || off.some((v, i) => !sum[i] && Math.abs(v) > 1)) return items;
    off.forEach((v, i) => { if (sum[i]) answers.push({ t: v / sum[i], n: Math.abs(sum[i]) }); });
  }
  const enough = [...dns].every((dn) => listed.get(dn) >= joints.filter((j) => j.dn === dn).length);
  if (!answers.length || dns.size !== 1 || !enough) return items;
  const thickness = answers.reduce((s, a) => s + a.t * a.n, 0) / answers.reduce((s, a) => s + a.n, 0);
  if (!(thickness >= 1.5 && thickness <= 5) || answers.some((a) => Math.abs(a.t - thickness) * a.n > 1)) return items;
  const after = new Set(joints.filter((j) => dns.has(j.dn)).map((j) => String(j.c.id)));
  return items.map((c) => (after.has(String(c.id)) ? { ...c, _gasket_mm: Math.round(thickness * 10) / 10 } : c));
}
