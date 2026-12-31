import { getVector, normalizeComponentName, parseBendParts, resolveParent } from "./geometryEngine.js";
import { parsePrimaryDN } from "./parseUtils.js";
import { elbowReach } from "./fittings.js";

/* [FASE 6-FIKS] Flensene kontrollert mot materiallisten og mot hverandre. */
const FACED = new Set(["Flange", "Spectacle Blind"]);
const dnOf = (c) => parsePrimaryDN(c.size_dn_nps || c.size);
const heading = (c) => String(c.direction || "").trim().toUpperCase();
export const isGasket = (r) => /^gasket|\bGSK\b|\bGASKET\b|SEAL RING/i.test(`${r.component || ""} ${r.description || ""}`) && !/bolt/i.test(r.component || "");

function family(components) {
  const byId = new Map(components.map((c) => [String(c.id), c]));
  const parentOf = (c) => byId.get(String(resolveParent(c.connects_from, byId) ?? "")) || null;
  const children = new Map(components.map((c) => [c, []]));
  components.forEach((c) => { const p = parentOf(c); if (p && p !== c) children.get(p).push(c); });
  return { parentOf, childrenOf: (c) => children.get(byId.get(String(c.id))) || [] };
}

/** Skjøter med pakning: flens mot flens, eller flens mot ventil. `c` er delen etter skjøten. */
export function flangeJoints(components) {
  const { parentOf } = family(components);
  return components.flatMap((c) => {
    const p = parentOf(c), pair = p ? [p.component, c.component] : [];
    if (!pair.some((x) => FACED.has(x)) || !pair.every((x) => FACED.has(x) || x === "Valve") || heading(p) !== heading(c) || !getVector(c.direction)) return [];
    return [{ c, p, dn: dnOf(FACED.has(c.component) ? c : p) }];
  });
}

/** Antall pakninger i listen per størrelse. Er antallet på en rad ukjent, vet vi det ikke. */
export function listedGaskets(rows = []) {
  const out = new Map();
  rows.filter(isGasket).forEach((r) => { const dn = dnOf(r), n = Number(r.quantity); if (dn) out.set(dn, n > 0 && out.get(dn) !== null ? (out.get(dn) || 0) + n : null); });
  return out;
}

/** Lengden på flensen selv, regnet fra like flenser på tegningen. Null når færre enn to er enige. */
export function equalFlange(components, flange, isRead) {
  if (flange.component !== "Flange") return null;
  const { parentOf, childrenOf } = family(components), dn = dnOf(flange);
  // Ytterst på en annen flens sitter det gjerne en blindflens, og den har en annen lengde.
  if (!childrenOf(flange).length && parentOf(flange)?.component === "Flange") return null;
  const found = components.filter((c) => c.component === "Flange" && isRead(c) && dnOf(c) === dn).map((c) => {
    const near = [parentOf(c), ...childrenOf(c)].filter(Boolean);
    if (near.some((x) => ["Tee", "Weldlet"].includes(x.component))) return null;
    const bends = near.filter((x) => x.component === "Bend");
    const right = bends.every((b) => { const t = parseBendParts(b.direction), [u, v] = t ? t.map(getVector) : []; return u && v && u.every((x, i) => !x || !v[i]); });
    const reach = bends.length ? elbowReach(dn, 90) : 0;
    const own = right && reach !== null ? Number(c.length_mm) - reach * bends.length : null;
    return own > 10 ? own : null;
  });
  if (found.length < 2 || found.includes(null) || Math.max(...found) - Math.min(...found) > 2) return null;
  return Math.round(found.reduce((a, b) => a + b, 0) / found.length);
}

const MOVED = "Flyttet til enden av grenen, fordi ventilen har sveiseender i materiallisten";
/** Ventil med sveiseender kan ikke ha flens på seg. Flyttes bare når grenen har én åpen ende å flytte til. */
export function moveFlangesOffWeldedValves(items, rows = []) {
  const welded = (dn) => {
    const own = rows.filter((r) => normalizeComponentName(r.component) === "Valve" && dnOf(r) === dn);
    return own.length > 0 && own.every((r) => /\b(BE|BW|SW)\b/.test(r.description || "") && !/\b(RTJ|RF|FF|FLG|FLGD|FLANGED)\b/i.test(r.description || ""));
  };
  let out = items;
  items.filter((c) => c.component === "Valve" && welded(dnOf(c))).forEach(({ id }) => {
    const { parentOf, childrenOf } = family(out), valve = out.find((c) => c.id === id);
    const loose = (c) => c && c.component === "Flange" && dnOf(c) === dnOf(valve) && !(Number(c.dimension_text) > 0);
    const before = [], after = [];
    for (let p = parentOf(valve); loose(p) && childrenOf(p).length === 1; p = parentOf(p)) before.unshift(p);
    let next = childrenOf(valve);
    while (next.length === 1 && loose(next[0])) { after.push(next[0]); next = childrenOf(next[0]); }
    const moved = [...before, ...after], [tail] = next;
    if (!moved.length || next.length !== 1 || !["Nipple", "Pipe"].includes(tail.component) || childrenOf(tail).length || moved.some((c) => heading(c) !== heading(tail))) return;
    const link = new Map([[tail, String(valve.id)]]);
    if (before.length) link.set(valve, before[0].connects_from);
    moved.forEach((c, i) => link.set(c, String(i ? moved[i - 1].id : tail.id)));
    const changed = (c) => (!link.has(c) ? c : { ...c, connects_from: link.get(c), ...(moved.includes(c) ? { _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), MOVED] } : {}) });
    const rest = out.filter((c) => !moved.includes(c)).map(changed);
    rest.splice(rest.findIndex((c) => c.id === tail.id) + 1, 0, ...moved.map(changed));
    out = rest;
  });
  return out;
}
