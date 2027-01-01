import { normalizeComponentName, resolveParent } from "./geometryEngine.js";
import { parsePrimaryDN } from "./parseUtils.js";
import { degreesBetween, elbowKind, elbowReach as standardReach, pointOf, teeReach, vectorOf } from "./fittings.js";

/* ================================================================
   [FASE 6-FIKS] Kapplengdene i materiallisten som kontroll av målene.
   Mål mellom to hjørner minus bend og T-stykke = lengden røret kappes til.
   ================================================================ */

const GAP_MM = 8;      // rotåpninger per rør
const NO_PIPE_MM = 10; // to deler rett mot hverandre
const MIN_RUNS = 5, MIN_SHARE = 0.7, MIN_LEFT = 4;
const PASSES = new Set(["Support", "DeckPenetration", "Instrument", "Weldlet"]);
// [FASE 6-FIKS] DN20-bend er 38 mm i ny og 29 mm i eldre standard. Da kan kapplengden ikke kontrolleres.
const reachFor = (kinds) => (dn, degrees) => (dn === 20 || kinds.get(dn) === false ? null : standardReach(dn, degrees, kinds.get(dn) || null));
/** [FASE 6-FIKS] 6t: radien materiallisten oppgir per størrelse. `false` når den har flere ulike. */
export function elbowKinds(rows = []) {
  const out = new Map();
  rows.filter((r) => normalizeComponentName(r.component) === "Bend").forEach((r) => { const dn = parsePrimaryDN(r.size_dn_nps || r.size), kind = elbowKind(r.description) || "LR"; out.set(dn, out.has(dn) && out.get(dn) !== kind ? false : kind); });
  return out;
}
const straight = (a, b) => a && b && degreesBetween(a, b) < 1;

/** Rette strekk mellom hjørner, med kapplengde der alle standardmålene er kjent. */
export function straightRuns(components, rows = []) {
  const elbowReach = reachFor(elbowKinds(rows));
  const byId = new Map(components.map((c) => [String(c.id), c]));
  const parentOf = (c) => byId.get(String(resolveParent(c.connects_from, byId) ?? "")) || null;
  const children = new Map(components.map((c) => [c, []]));
  components.forEach((c) => { const p = parentOf(c); if (p) children.get(p).push(c); });
  const isPipe = (c) => c.component === "Pipe" && Number(c.length_mm) > 0 && vectorOf(c);

  // Nærmeste del med betydning bakover. Kommer røret ut av siden på en olet, er målet fra senter ukjent.
  const behind = (c, dir) => {
    let p = parentOf(c), side = /^BRANCH:/.test(String(c.connects_from));
    while (p && PASSES.has(p.component)) {
      if (p.component === "Weldlet") { let q = parentOf(p); while (q && PASSES.has(q.component)) q = parentOf(q); if (side || !q || !straight(vectorOf(q), dir)) return { olet: true }; }
      side = /^BRANCH:/.test(String(p.connects_from));
      p = parentOf(p);
    }
    return { part: p, side };
  };
  const ahead = (c, dir) => {
    const queue = [...children.get(c)], found = [];
    while (queue.length) {
      const k = queue.shift();
      if (/^BRANCH:/.test(String(k.connects_from)) && !PASSES.has(k.component)) continue;
      if (PASSES.has(k.component)) queue.push(...children.get(k)); else found.push(k);
    }
    return found.find((k) => k.component === "Pipe" && (!isPipe(k) || straight(vectorOf(k), dir))) || found.find((k) => k.component !== "Pipe") || null;
  };
  const reachInto = (part, dir, dn, side) => {
    if (!part || (["Bend", "Tee"].includes(part.component) && vectorOf(part))) return 0; // har egne ender i modellen
    if (part.component === "Bend") {
      const before = behind(part, dir).part, a = before && vectorOf(before);
      return a ? elbowReach(dn, degreesBetween(a, dir)) : null;
    }
    if (part.component === "Tee") {
      const before = behind(part, dir).part, main = parsePrimaryDN(part.size_dn_nps) || dn;
      return side || (before && !straight(vectorOf(before), dir)) ? teeReach(main, dn) : teeReach(main);
    }
    return part._estimatedLength || !vectorOf(part) ? null : 0;
  };
  const reachOut = (part, dir, dn) => {
    if (!part || (["Bend", "Tee"].includes(part.component) && vectorOf(part))) return 0;
    if (part.component === "Bend") {
      let next = children.get(part)[0];
      while (next && !vectorOf(next) && PASSES.has(next.component)) next = children.get(next)[0];
      const b = next && vectorOf(next);
      return b ? elbowReach(dn, degreesBetween(dir, b)) : null;
    }
    if (part.component === "Tee") return teeReach(parsePrimaryDN(part.size_dn_nps) || dn);
    return part._estimatedLength || !vectorOf(part) ? null : 0;
  };

  const runs = [];
  components.filter(isPipe).forEach((first) => {
    const dir = vectorOf(first), start = behind(first, dir);
    if (!start.side && start.part?.component === "Pipe" && straight(vectorOf(start.part), dir)) return; // midt i et strekk
    const pipes = [first];
    let next = ahead(first, dir);
    while (next && isPipe(next) && !pipes.includes(next)) { pipes.push(next); next = ahead(next, dir); }
    const dn = parsePrimaryDN(first.size_dn_nps), length = pipes.reduce((n, p) => n + Math.hypot(...pointOf(p, "end").map((v, i) => v - pointOf(p, "start")[i])), 0);
    const known = dn && !start.olet && start.part?.component !== "Pipe" && next?.component !== "Pipe" && pipes.every((p) => parsePrimaryDN(p.size_dn_nps) === dn);
    const a = known ? reachInto(start.part, dir, dn, start.side) : null, b = known ? reachOut(next, dir, dn) : null;
    runs.push({ pipes, dn, length, cut: a === null || b === null ? null : length - a - b });
  });
  return runs;
}

/** Størst mulig fordeling av radene. `forced` må være med. Null når det blir for mange muligheter. */
function assign(options, forced = -1) {
  const order = options.map((_, i) => i).sort((a, b) => options[a].length - options[b].length);
  let best = -1, steps = 0;
  const visit = (n, used, count) => {
    if (++steps > 20000 || count + order.length - n <= best) return;
    if (n === order.length) { best = count; return; }
    const i = order[n];
    options[i].forEach((rows) => { if (!rows.some((r) => used.has(r))) visit(n + 1, new Set([...used, ...rows]), count + 1); });
    if (i !== forced) visit(n + 1, used, count);
  };
  visit(0, new Set(), 0);
  return steps > 20000 ? null : best;
}

/** [FASE 6-FIKS] 6o: Størrelser der listen har en støttefot. `_footSize` settes når raden for foten er tatt ut av listen. */
export const footSizes = (rows) => new Set(rows.filter((r) => r._footSize || /TRUNNION|BASE ?PLATE|DUMMY|\bSHOE\b/i.test(`${r.component} ${r.description || ""}`)).map((r) => parsePrimaryDN(r.size_dn_nps || r.size)));

export function checkCuts(components, rows = []) {
  const none = { trusted: false, matched: 0, total: 0, good: [], bad: [], left: [], over: [], extra: [], weak: false };
  // [FASE 6-FIKS] 6y: en rad med flere like rør brukes bare når lengden per stykk er kjent. Ellers er listen ufullstendig for størrelsen.
  const unsure = new Set(), pieces = rows.filter((r) => normalizeComponentName(r.component) === "Pipe").flatMap((r) => {
    const dn = parsePrimaryDN(r.size_dn_nps || r.size), n = Number(r.quantity) || 1, each = n > 1 ? Number(r.piece_mm) : Number(r.length_mm);
    if (r.length_ambiguous || !(each > 0) || n > 50 || !Number.isInteger(n)) { unsure.add(dn); return []; }
    return Array.from({ length: n }, () => ({ dn, mm: each }));
  });
  if (pieces.length < MIN_RUNS) return none;
  const all = straightRuns(components, rows), runs = all.filter((r) => r.cut !== null);
  if (runs.length < MIN_LEFT) return none;

  const optionsFor = (extra) => runs.map(({ dn, cut }) => {
    if (Math.abs(cut) < NO_PIPE_MM) return [[]];
    const out = [];
    pieces.forEach((_, i) => {
      for (let n = 1, sum = 0; n <= 3 && i + n <= pieces.length && pieces[i + n - 1].dn === dn; n++) {
        sum += pieces[i + n - 1].mm;
        if ([0, extra].some((e) => cut + e - sum >= 0 && cut + e - sum <= GAP_MM * n)) out.push(Array.from({ length: n }, (_, k) => i + k));
      }
    });
    return out;
  });
  const plain = optionsFor(0);
  let options = plain, matched = assign(options);
  if (matched === null) return none;
  const extras = [50, 100, 150, 200].map(optionsFor);
  extras.forEach((o) => {
    const n = assign(o);
    if (n !== null && n >= matched + 2) { options = o; matched = n; }
  });
  const fits = options.map((o, i) => (o.length ? assign(options, i) === matched : false));
  const only = (i, choices) => options.map((o, n) => (n === i ? choices : o));
  // [FASE 6-FIKS] 6y: strekket er funnet bare når det passer uten tillegg, og når ikke et annet strekk like gjerne kan ha brukt lengden.
  const exact = fits.map((ok, i) => ok && plain[i].length > 0 && assign(only(i, plain[i]), i) === matched);
  const needed = fits.map((ok, i) => { if (!ok) return false; const n = assign(only(i, [])); return n !== null && n < matched; });
  // [FASE 6-FIKS] 6o: Passer alle strekk i en størrelse, men en kapplengde ikke kan brukes av noen av dem, mangler et rør.
  // Foten på en støtte kappes av rør i listen, men er ikke en del av linjen. Da kan vi ikke vite hvilket rør som er til overs.
  const footed = footSizes(rows);
  const whole = (dn) => !footed.has(dn) && !unsure.has(dn) && runs.every((r, i) => r.dn !== dn || exact[i]) && all.every((r) => r.dn !== dn || r.cut !== null) && components.every((c) => c.component !== "Pipe" || Number(c.length_mm) > 0 || parsePrimaryDN(c.size_dn_nps) !== dn) && runs.some((r) => r.dn === dn) && runs.every((r, i) => r.dn !== dn || fits[i]);
  const usable = (piece) => options.some((o, i) => o.some((rows) => rows.includes(piece) && assign(options.map((x, n) => (n === i ? [rows] : x)), i) === matched));
  const left = matched / runs.length >= MIN_SHARE ? pieces.filter((p, i) => whole(p.dn) && !usable(i)) : [];
  if (runs.length < MIN_RUNS) return { ...none, left };
  const trusted = matched / runs.length >= MIN_SHARE, known = (r) => !unsure.has(r.dn);
  return {
    left, trusted, matched, total: runs.length, weak: !trusted,
    over: runs.filter((r, i) => exact[i] && !needed[i] && known(r)), extra: runs.filter((r, i) => fits[i] && !exact[i] && known(r)),
    // [FASE 6-FIKS] Et rør med feltsveis har ofte tillegg i listen. Det kan også være en lesefeil, så koordinatene avgjør.
    good: runs.filter((_, i) => exact[i] && needed[i]), bad: runs.filter((r, i) => !fits[i] && known(r)).map((r) => (extras.some((o) => o[runs.indexOf(r)].length) ? { ...r, allowance: true } : r)),
  };
}
