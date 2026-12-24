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

export function toSegments(components = []) {
  return components.flatMap((c) => {
    if (!c.centre) return [c];
    const a = startOf(c), b = endOf(c);
    if (/bend|elbow/i.test(c.component)) {
      const arc = arcPoints(a, c.centre, b);
      return arc ? arc.points.slice(1).map((p, i) => segment(c, arc.points[i], p, "Bue", i + 1)) : [c];
    }
    // Vinkelventil: gå via senter i stedet for rett over hjørnet.
    const ab = sub(b, a), ac = sub(c.centre, a);
    const offAxis = len(ab) > 0 && len(sub(ac, ab.map((v) => (v * dot(ac, ab)) / dot(ab, ab)))) > 1;
    const run = offAxis && /valve|instrument/i.test(c.component) ? [segment(c, a, c.centre, c.component, "a"), segment(c, c.centre, b, c.component, "b")] : [c];
    return [...run, ...(c.branch_points || []).map((p, i) => segment(c, c.centre, p, c.component === "Tee" ? "Tee" : c.component, `g${i + 1}`))];
  });
}

const primary = (c) => { const dn = parsePrimaryDN(c.size_dn_nps); return dn ? { ...c, size_dn_nps: `DN${dn}` } : c; };

/** STEP: hver del med primærstørrelsen den tegnes med. Teens gren får grenens størrelse. */
export function toCad(components = []) {
  return toSegments(components).map((c) => {
    const branch = /-g\d+$/.test(String(c.id)) && String(c.size_dn_nps).split("x")[1];
    if (branch) return { ...c, size_dn_nps: branch };
    // F10: STEP-skriveren ganger radius med 1,2 for alt som heter «Reducer». Med et nøytralt
    // navn får delen ytterdiameteren til den største enden.
    return primary(/reducer/i.test(c.component || "") ? { ...c, component: "Overgang" } : c);
  });
}

/** F9: modellen har Z opp, three.js har Y opp. Bare kopien til visningen roteres. */
export function toView(components = []) {
  return toSegments(components).map((c) => ({
    ...c, start_y: c.start_z, start_z: -c.start_y, end_y: c.end_z, end_z: -c.end_y,
  }));
}
