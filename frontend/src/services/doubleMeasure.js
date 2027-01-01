import { straightRuns } from "./cutCheck.js";
import { pointOf, vectorOf } from "./fittings.js";
import { normalizeComponentName, resolveParent } from "./geometryEngine.js";
import { isGasket } from "./flanges.js";
import { parsePrimaryDN } from "./parseUtils.js";
import { controlPoints, expandMeasures, placeRoute } from "./routePlacement.js";

/* ================================================================
   [FASE 10-FIKS] 10a: Målet på et rør kan allerede ha med flensen, ventilen
   eller overgangen ved siden av. Røret kortes bare når både kapplengdene i
   materiallisten og koordinatene på tegningen viser det, og bare én tolkning passer.
   ================================================================ */

const IN_LINE = new Set(["Flange", "Spectacle Blind", "Valve", "Reducer", "Plug", "Cap"]), FLANGE = new Set(["Flange", "Spectacle Blind"]);
const CUT_GAP_MM = 8, CLOSE_MM = 5, WELD_GAP_MM = 5, MAX_TRIALS = 800;
const sizeOf = (c) => Math.hypot(...pointOf(c, "end").map((v, i) => v - pointOf(c, "start")[i]));
const along = (a, b) => { const u = vectorOf(a), v = vectorOf(b); return !!u && !!v && u.reduce((s, x, i) => s + x * v[i], 0) > 0.999; };
const isPipe = (c) => c?.component === "Pipe" && Number(c.length_mm) > WELD_GAP_MM && vectorOf(c);

/** Rekker av deler uten rør imellom, med røret på hver side. */
function findStacks(placed) {
  const byId = new Map(placed.map((c) => [String(c.id), c])), children = new Map(placed.map((c) => [c, []]));
  const parentOf = (c) => byId.get(String(resolveParent(c.connects_from, byId) ?? "")) || null;
  placed.forEach((c) => { const p = parentOf(c); if (p) children.get(p).push(c); });
  const branched = (c) => /^BRANCH:/.test(String(c.connects_from)), part = (c) => c && IN_LINE.has(c.component) && vectorOf(c);
  return placed.filter((c) => part(c) && !(part(parentOf(c)) && !branched(c))).flatMap((first) => {
    const parts = [first];
    while (children.get(parts.at(-1)).length === 1 && part(children.get(parts.at(-1))[0])) parts.push(children.get(parts.at(-1))[0]);
    const before = parentOf(first), next = children.get(parts.at(-1)), after = next[0];
    if (next.length > 1 || branched(first) || parts.some((c) => c._estimatedLength && c.component !== "Reducer") || parts.some((c) => !along(c, first))) return [];
    const left = isPipe(before) && along(before, first) ? before : null, right = isPipe(after) && along(after, first) ? after : null;
    if ((before && !left) || (after && !right) || (!left && !right)) return []; // et annet hjørne eller T-stykke har egne mål
    const own = (c) => (c._flangeHost ? 0 : sizeOf(c)), sum = (list) => list.reduce((n, c) => n + own(c), 0), total = sum(parts);
    if (!(total > CLOSE_MM)) return [];
    const inner = parts.findIndex((c) => !FLANGE.has(c.component)), last = parts.findLastIndex((c) => !FLANGE.has(c.component));
    const lead = sum(inner < 0 ? [] : parts.slice(0, inner)), trail = sum(last < 0 ? [] : parts.slice(last + 1));
    const ways = left && right ? [[total / 2, total / 2], [lead, trail]] : left ? [[total, 0], [lead, 0]] : [[0, total], [0, trail]];
    const seen = new Set(["0|0"]);
    const options = ways.filter((w) => { const k = w.map((v) => v.toFixed(1)).join("|"); return !seen.has(k) && seen.add(k); })
      .map(([a, b]) => [[left, a], [right, b]].filter(([p, mm]) => p && mm > 0).map(([p, mm]) => ({ id: String(p.id), mm })))
      .filter((cuts) => cuts.every(({ id, mm }) => Number(byId.get(id).length_mm) - mm > WELD_GAP_MM));
    return options.length ? [{ parts, options }] : [];
  });
}

const shorten = (items, cuts) => {
  const by = new Map();
  cuts.forEach(({ id, mm }) => by.set(id, (by.get(id) || 0) + mm));
  return items.map((c) => {
    const mm = by.get(String(c.id));
    if (!mm) return c;
    const { _suspiciousLength: _s, ...rest } = c; // kapplengde og koordinater har bekreftet tallet
    return { ...rest, length_mm: Math.round((Number(c.length_mm) - mm) * 1000) / 1000, _includes_mm: Math.round(((c._includes_mm || 0) + mm) * 10) / 10 };
  });
};
const offsets = (placed, endpoints) => {
  const { known, ref, offset } = controlPoints(placed, endpoints);
  return ref ? known.map((k) => offset(k)) : [];
};
const worst = (off) => Math.max(0, ...off.filter(Number.isFinite).map(Math.abs));

/** Passer strekket med ett rør, eller inntil tre rør etter hverandre, i listen? */
function cutFits(placed, rows, pieces) {
  return straightRuns(placed, rows).filter((r) => r.cut !== null).map((r) => {
    const ok = pieces.some((_, i) => {
      for (let n = 1, sum = 0; n <= 3 && pieces[i + n - 1]?.dn === r.dn; n++) {
        sum += pieces[i + n - 1].mm;
        if (r.cut - sum >= -1 && r.cut - sum <= CUT_GAP_MM * n) return true;
      }
      return false;
    });
    return { ids: new Set(r.pipes.map((p) => String(p.id))), ok };
  });
}

function withoutStacks(items, endpoints, rows) {
  const pieces = rows.filter((r) => normalizeComponentName(r.component) === "Pipe").flatMap((r) => {
    const n = Number(r.quantity) || 1, mm = n > 1 ? Number(r.piece_mm) : Number(r.length_mm);
    return r.length_ambiguous || !(mm > 0) || !Number.isInteger(n) || n > 50 ? [] : Array.from({ length: n }, () => ({ dn: parsePrimaryDN(r.size_dn_nps || r.size), mm }));
  });
  if (!pieces.length) return items;
  const base = expandMeasures(items), first = placeRoute(base), stacks = findStacks(first);
  const start = offsets(first, endpoints);
  if (!stacks.length || start.length < 2 || start.every((o) => worst(o) <= CLOSE_MM)) return items;
  if (stacks.reduce((n, s) => n * (s.options.length + 1), 1) > MAX_TRIALS) return items;
  const build = (picked) => {
    // En overgang uten lest mål får standardlengden bare i en tolkning som blir bekreftet.
    const given = new Map(picked.flatMap(({ stack }) => stack.parts.filter((c) => c._estimatedLength).map((c) => [String(c.id), sizeOf(c)])));
    return shorten(base.map((c) => (given.has(String(c.id)) ? { ...c, length_mm: given.get(String(c.id)), _lengthSource: "coordinates" } : c)), picked.flatMap(({ cuts }) => cuts));
  };
  const moved = (off) => off.map((o, i) => o.some((v, a) => Number.isFinite(v) && Math.abs(v - start[i][a]) > 1));
  const coordsOk = (off, which) => off.every((o, i) => !which[i] || worst(o) <= CLOSE_MM);
  const good = [];
  const visit = (i, picked) => {
    if (i < stacks.length) { visit(i + 1, picked); stacks[i].options.forEach((cuts) => visit(i + 1, [...picked, { stack: stacks[i], cuts }])); return; }
    if (!picked.length) return;
    const list = build(picked), placed = placeRoute(list), off = offsets(placed, endpoints), which = moved(off);
    if (!which.some(Boolean) || !coordsOk(off, which)) return;
    const runs = cutFits(placed, rows, pieces);
    const proven = picked.every(({ cuts }) => { const on = runs.filter((r) => cuts.some((c) => r.ids.has(c.id))); return on.length > 0 && on.every((r) => r.ok); });
    // Hver endring må være nødvendig: uten den stemmer ikke koordinatene.
    if (!proven || !picked.every((p) => { const rest = offsets(placeRoute(build(picked.filter((x) => x !== p))), endpoints); return !coordsOk(rest, which); })) return;
    good.push({ list, n: picked.length });
  };
  visit(0, []);
  const top = Math.max(0, ...good.map((g) => g.n)), best = good.filter((g) => g.n === top);
  return best.length === 1 ? best[0].list : items;
}

/** Sveiseåpninger som er målt for seg, men også ligger i målene på hver side. */
function withoutGaps(items, endpoints, rows) {
  if (rows.some(isGasket) || items.some((c) => FLANGE.has(c.component))) return items;
  const base = expandMeasures(items), placed = placeRoute(base), before = offsets(placed, endpoints).map(worst);
  if (before.length < 2 || !Math.max(...before)) return items;
  const byId = new Map(placed.map((c) => [String(c.id), c]));
  const cuts = placed.filter((c) => c.component === "Pipe" && c._lengthSource !== "coordinates" && Number(c.length_mm) > 0 && Number(c.length_mm) <= WELD_GAP_MM).flatMap((c) => {
    const left = byId.get(String(c.connects_from)), next = placed.filter((x) => String(x.connects_from) === String(c.id));
    if (!isPipe(left) || next.length !== 1 || !isPipe(next[0]) || !along(left, c) || !along(c, next[0])) return [];
    return [left, next[0]].map((p) => ({ id: String(p.id), mm: Number(c.length_mm) / 2 }));
  });
  if (!cuts.length) return items;
  const list = shorten(base, cuts), after = offsets(placeRoute(list), endpoints).map(worst);
  return Math.max(...after) === 0 ? list : items;
}

export function withoutDoubleMeasures(items, endpoints, rows = []) {
  if (!Array.isArray(endpoints) || endpoints.length < 2) return items;
  return withoutGaps(withoutStacks(items, endpoints, rows), endpoints, rows);
}

/** Forklaringen under «Om målene i modellen». Tallet på tegningen er beholdt som lest. */
export function doubleMeasureInfo(components) {
  const on = components.filter((c) => c._includes_mm > 0);
  return on.length ? [`Målet på ${on.length} rør har allerede med en flens, ventil, overgang eller sveiseåpning. Røret er derfor kortet, og det stemmer med koordinatene på tegningen: ${on.map((c) => `nr. ${c.id} (${c._includes_mm} mm)`).join(", ")}.`] : [];
}
