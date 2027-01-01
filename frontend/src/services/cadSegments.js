import { parsePrimaryDN } from "./parseUtils.js";

/* ================================================================
   [FASE 3e] Gjør buer og avgreininger om til rette segmenter før STEP og
   3D-visning. Begge mottakerne er frosne og antar ellers 90° og LR-radius.
   Bare deler med kjent senterpunkt berøres. Alt annet sendes videre uendret.
   ================================================================ */

const STEP_DEG = 7.5;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const len = (a) => Math.hypot(...a);
const unit = (a) => { const l = len(a); return a.map((v) => v / l); };
const startOf = (c) => [c.start_x, c.start_y, c.start_z];
const endOf = (c) => [c.end_x, c.end_y, c.end_z];

/** Punkter langs buen fra a til b med tangentskjæring i corner. null når geometrien ikke går opp. */
export function arcPoints(a, corner, b) {
  const u = sub(a, corner), v = sub(b, corner);
  const lu = len(u), lv = len(v);
  if (lu < 1e-6 || lv < 1e-6 || Math.abs(lu - lv) > Math.max(1, lu * 0.01)) return null;
  const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(u, v) / lu / lv)));
  if (turn < 0.01 || turn > Math.PI - 0.01) return null;
  const radius = lu / Math.tan(turn / 2);
  const centre = add(corner, unit(add(unit(u), unit(v))), radius / Math.cos(turn / 2));
  const x = unit(sub(a, centre));
  const y = unit(sub(corner, a)); // tangent inn i bendet
  const n = Math.max(2, Math.ceil((turn * 180) / Math.PI / STEP_DEG));
  const points = Array.from({ length: n + 1 }, (_, i) => {
    const t = (turn * i) / n;
    return add(add(centre, x, radius * Math.cos(t)), y, radius * Math.sin(t));
  });
  points[0] = a; points[n] = b;
  return { points, radius, angle: (turn * 180) / Math.PI };
}

const segment = (c, a, b, name, suffix) => ({
  ...c, id: `${c.id}-${suffix}`, component: name, bend_angle_deg: undefined,
  start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2],
});

/** [FASE 5-FIKS] Vinkelventil med rundt hjørne. Endene og senterlinjene er tegningens, buen er bare form. */
function elbowBody(c, a, b) {
  const u = sub(a, c.centre), v = sub(b, c.centre), reach = Math.min(len(u), len(v)) / 2;
  const p = add(c.centre, unit(u), reach), q = add(c.centre, unit(v), reach);
  const arc = arcPoints(p, c.centre, q);
  const points = arc ? [a, ...arc.points, b] : [a, c.centre, b];
  const text = `${Math.round(len(u))} + ${Math.round(len(v))} mm`;
  return points.slice(1).map((e, i) => ({ ...segment(c, points[i], e, c.component, `v${i + 1}`), _round: true, _text: text }));
}

export function toSegments(components = []) {
  return components.flatMap((c) => {
    if (!c.centre) return [c];
    const a = startOf(c), b = endOf(c);
    if (/bend|elbow/i.test(c.component)) {
      const arc = arcPoints(a, c.centre, b);
      return arc ? arc.points.slice(1).map((p, i) => ({ ...segment(c, arc.points[i], p, "Bue", i + 1), _name: c.component, _text: `${Math.round(arc.angle * 100) / 100}°, radius ${Math.round(arc.radius)} mm` })) : [c];
    }
    // Vinkelventil: gå via senter i stedet for rett over hjørnet.
    const ab = sub(b, a), ac = sub(c.centre, a);
    const offAxis = len(ab) > 0 && len(sub(ac, ab.map((v) => (v * dot(ac, ab)) / dot(ab, ab)))) > 1;
    const run = offAxis && /valve|instrument/i.test(c.component) ? elbowBody(c, a, b) : [c];
    return [...run, ...(c.branch_points || []).map((p, i) => segment(c, c.centre, p, c.component === "Tee" ? "Tee" : c.component, `g${i + 1}`))];
  });
}

/* [FASE 5-FIKS] Delene skal henge sammen i visning og STEP. Bare kopien endres. */
const GASKET_MIN = 1, GASKET_MAX = 10, ROUNDING = 1.5;
const isType = (c, re) => re.test(c.component || "");
const BOLTED = /flange|valve|blind/i; // [FASE 6-FIKS] 6z: pakning sitter bare mellom to slike, eller der en innlest PCF sier det
export const sizesOf = (c) => String(c.size_dn_nps || "").split(/\s*[x×]\s*/i);
const setEnd = (c, side, p) => ({ ...c, [`${side}_x`]: p[0], [`${side}_y`]: p[1], [`${side}_z`]: p[2] });

export function joinParts(components = []) {
  const out = components.map((c) => ({ ...c }));
  const at = new Map(out.map((c, i) => [String(c.id), i])); // [FASE 6-FIKS] id kan være tall i eldre prosjekter
  const gaskets = [];
  components.forEach((c, i) => {
    const k = at.get(String(c.connects_from ?? "").replace(/^BRANCH:/, ""));
    if (k === undefined || k === i || isType(c, /support|weldlet|instrument|penetration/i)) return;
    const from = components[k], a = startOf(c);
    if (isType(from, /support|instrument|penetration/i)) return;
    const ends = [["end", endOf(from)], ["start", startOf(from)], ...(from.branch_points || []).map((p) => [null, p])];
    const [side, p] = ends.sort((x, y) => len(sub(x[1], a)) - len(sub(y[1], a)))[0];
    const gap = len(sub(a, p));
    if (!(gap > 1e-6)) return;
    if (gap <= ROUNDING && isType(c, /^pipe$/i)) { out[i] = setEnd(out[i], "start", p); return; }
    if (gap <= ROUNDING && side && isType(from, /^pipe$/i)) { out[k] = setEnd(out[k], side, a); return; }
    if (gap < GASKET_MIN || (gap > GASKET_MAX && !c._joint) || !(c._joint || [c, from].every((x) => isType(x, BOLTED)))) return;
    const flange = [from, c].find((x) => isType(x, /flange/i) && x.size_dn_nps) || c;
    gaskets.push({ id: `${c.id}-pakning`, component: c._joint === "WELD" ? "Sveis" : "Pakning", _joint: c._joint, size_dn_nps: flange.size_dn_nps, insulation_thickness_mm: flange.insulation_thickness_mm, start_x: p[0], start_y: p[1], start_z: p[2], end_x: a[0], end_y: a[1], end_z: a[2] });
  });
  return [...out, ...gaskets];
}

const FACED = /pakning|gasket|valve|flange|blind/i;
/** Hvilken ende av flensen som har skiven, og hvilken ende av reduksjonen som er størst. */
export function orient(c, all) {
  const flange = isType(c, /flange/i), reducer = isType(c, /reducer/i);
  if (!flange && !reducer) return c;
  const touching = (p) => all.filter((x) => x !== c && !isType(x, /support/i) && [startOf(x), endOf(x), ...(x.branch_points || [])].some((q) => len(sub(p, q)) <= ROUNDING));
  const [s, e] = [touching(startOf(c)), touching(endOf(c))];
  if (flange) {
    const bolted = (list) => list.some((x) => isType(x, FACED));
    const welded = (list) => list.some((x) => !isType(x, FACED));
    const face = welded(s) || (bolted(e) && !bolted(s)) ? "end" : welded(e) || (bolted(s) && !bolted(e)) ? "start" : null;
    return { ...c, _face: face };
  }
  const [big, small] = sizesOf(c).map(parsePrimaryDN);
  if (c.end_dns?.every(Boolean)) return { ...c, _smallAtStart: c.end_dns[0] < c.end_dns[1] }; // [FASE 6-FIKS] 6z
  const has = (list, dn) => dn && list.some((x) => parsePrimaryDN(x.size_dn_nps) === dn);
  return { ...c, _smallAtStart: !!small && small !== big && (has(s, small) || has(e, big)) && !has(s, big) };
}

export const branchSize = (c) => {
  const second = sizesOf(c)[1];
  return second && (/-g\d+$/.test(String(c.id)) || isType(c, /weldlet/i)) ? { ...c, size_dn_nps: second } : null;
};

const primary = (c) => { const dn = parsePrimaryDN(c.size_dn_nps); return dn ? { ...c, size_dn_nps: `DN${dn}` } : c; };

/** STEP: hver del med primærstørrelsen den tegnes med. Teens gren får grenens størrelse. */
export function toCad(components = []) {
  return toSegments(joinParts(components)).map((c) => {
    const branch = branchSize(c);
    if (branch) return branch;
    // F10: STEP-skriveren ganger radius med 1,2 for alt som heter «Reducer». Med et nøytralt
    // navn får delen ytterdiameteren til den største enden.
    return primary(/reducer/i.test(c.component || "") ? { ...c, component: "Overgang" } : c);
  });
}

/** F9: modellen har Z opp, three.js har Y opp. Bare kopien til visningen roteres. */
export function toView(components = []) {
  const joined = joinParts(components);
  return toSegments(joined.map((c) => orient(c, joined))).map((c) => branchSize(c) || c).map((c) => ({
    ...c, start_y: c.start_z, start_z: -c.start_y, end_y: c.end_z, end_z: -c.end_y,
  }));
}
