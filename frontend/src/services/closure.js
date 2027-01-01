import { getVector } from "./geometryEngine.js";
import { normalizeSizeToDN, parsePrimaryDN, PIPE_STANDARDS } from "./parseUtils.js";
import { checkCuts } from "./cutCheck.js";
import { TEE_CENTRE_TO_END } from "./scoreEngine.js";
import { checkStructure, controlPoints, expandMeasures, pathFinder, placeRoute, TOLERANCE_MM } from "./routePlacement.js";

/* ================================================================
   [FASE 5-FIKS] Manglende mål regnes ut fra koordinatene på tegningen,
   men bare når ett svar er mulig. Alt som regnes ut, flagges.
   ================================================================ */

const AXES = ["x", "y", "z"];
const SIDES = [["E", "W"], ["N", "S"], ["UP", "DOWN"]];
const PASSES = new Set(["Support", "DeckPenetration", "Instrument"]);
const flag = (c, reason) => ({ ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), reason] });
const off0 = (v) => Math.abs(v) <= TOLERANCE_MM;

/** «3x1/2» uten tommetegn er tommer når 3" er røret delen sitter på. Ellers vet vi det ikke. */
export function withInchSizes(items) {
  const byId = new Map(items.map((c) => [String(c.id), c]));
  return items.map((c) => {
    const size = String(c.size_dn_nps || "").replace(/\s/g, "");
    if (!/^\d+(?:\/\d+)?(?:x\d+(?:\/\d+)?)?$/i.test(size)) return c;
    const parent = byId.get(String(c.connects_from ?? "").replace("BRANCH:", ""));
    const [main, branch] = size.split(/x/i).map((s) => normalizeSizeToDN(`${s}"`));
    const on = parsePrimaryDN(parent?.size_dn_nps);
    // [FASE 6-FIKS] En overgang kan også stå med den minste enden mot røret.
    if (!parent || !/^DN/.test(main) || (on !== parsePrimaryDN(main) && !(c.component === "Reducer" && /^DN/.test(branch || "") && on === parsePrimaryDN(branch)))) return c;
    const known = { ...c, size_dn_nps: !branch || branch === main ? main : `${main}x${branch}` };
    byId.set(String(c.id), known); // [FASE 6-FIKS] neste del måles mot den tolkede størrelsen
    return known;
  });
}

/** Rette rør i én retning på strekket. T-stykker, bend og olets skiller dem, for der er plasseringen et eget mål. */
function straightRuns(stretch, axis, sign) {
  const runs = [];
  let run = null;
  stretch.forEach((c) => {
    const vec = getVector(c.direction);
    if (c.component === "Pipe" && !c._skew && vec && vec[axis] === sign) {
      if (!run) runs.push((run = { pipes: [], marks: [], tail: c }));
      run.pipes.push(c);
      run.tail = c;
    } else if (run && PASSES.has(c.component)) { run.marks.push(c); run.tail = c; }
    else run = null;
  });
  return runs;
}

/** Ett tillegg som koordinatene krever, eller null. Med `choose` avgjør kapplengdene når flere rør er mulige. */
function nextFix(placed, endpoints, choose = null) {
  const { known, ref, offset } = controlPoints(placed, endpoints);
  if (!ref) return null;
  const path = pathFinder(placed);
  const points = known.map((k) => { const route = path(k.c); return { ...k, route, reach: route.length - (k.s === "end" ? 0 : 1), off: offset(k) }; });
  for (const k of [...points].sort((a, b) => a.reach - b.reach)) {
    for (const axis of [0, 1, 2]) {
      const v = k.off[axis];
      if (!Number.isFinite(v) || off0(v)) continue;
      // Alt fram til siste felles del med et punkt som stemmer i denne aksen, er bekreftet.
      let from = 0;
      points.forEach((p) => {
        if (!Number.isFinite(p.off[axis]) || !off0(p.off[axis])) return;
        let n = 0;
        while (n < p.reach && n < k.reach && p.route[n] === k.route[n]) n++;
        from = Math.max(from, n);
      });
      if (k.route[0] !== ref.c && from === 0) continue;
      const stretch = k.route.slice(from, k.reach);
      const extent = (c) => Math.abs(c[`end_${AXES[axis]}`] - c[`start_${AXES[axis]}`]) > 1;
      const runs = straightRuns(stretch, axis, Math.sign(v));
      const fixFor = ({ pipes, marks, tail }) => { const blank = pipes.filter((c) => !(Number(c.length_mm) > 0)); return { by: Math.abs(v), pipe: blank[0] || pipes.at(-1), blank: blank.length === 1, first: pipes[0], marks, tail, next: k.route[k.route.indexOf(tail) + 1] || null, blanks: blank.length }; };
      // [FASE 6-FIKS] 6z: mangler det et mål også i motsatt retning, finnes det mange svar som går opp. Da regnes ingenting ut.
      const back = straightRuns(stretch, axis, -Math.sign(v)).flatMap((r) => r.pipes);
      if (back.some((c) => !(Number(c.length_mm) > 0))) continue;
      if (choose) {
        const picked = choose(runs.map(fixFor).filter((f) => f.blanks < 2));
        if (picked) return { ...picked, byCut: true };
        continue;
      }
      if (stretch.some((c) => extent(c) && (c.component !== "Pipe" || c._skew))) continue;
      if (runs.length !== 1) continue;
      const [{ pipes }] = runs, fix = fixFor(runs[0]);
      const agrees = points.some((p) => p !== k && p.route.slice(0, p.reach).includes(pipes.at(-1)) && Number.isFinite(p.off[axis]) && off0(p.off[axis] - v));
      if (fix.blanks > 1 || (!fix.blanks && (!agrees || back.length))) continue; // uten et tomt rør kan feilen like gjerne ligge i røret som går tilbake
      return fix;
    }
  }
  return null;
}

/** [FASE 6-FIKS] En sveiseåpning rett etter et T-stykke betyr at T-stykkets eget mål er hoppet over. */
function teeLegBefore(items, { by, first, blank }) {
  const tee = items.find((c) => String(c.id) === String(first?.connects_from ?? "").replace("BRANCH:", ""));
  const leg = tee?.component === "Tee" ? TEE_CENTRE_TO_END[parsePrimaryDN(first.size_dn_nps)] : null;
  return !blank && leg && Number(first.length_mm) <= GAP_MM && Math.abs(leg - by) <= 3 ? tee : null;
}

function applyFix(source, fix) {
  const { by, pipe, blank, tail, next, byCut, first, marks = [] } = fix, tee = teeLegBefore(source, fix);
  // [FASE 6-FIKS] Vet vi ikke hvor på strekket målet hører til, er merkene på strekket også usikre.
  const loose = new Set(tee || blank || byCut ? [] : marks.filter((m) => ["Support", "DeckPenetration"].includes(m.component)).map((m) => String(m.id)));
  const items = loose.size ? source.map((c) => (loose.has(String(c.id)) && !c._unplaced ? { ...flag(c, "Et mål på samme strekk er ikke lest, så plasseringen er usikker"), _unplaced: true } : c)) : source;
  const reason = `${by} mm er regnet ut fra koordinatene på tegningen, fordi målet ikke ble lest.${byCut ? " Kapplengdene i materiallisten viser at det hører til her." : ""} Kontroller`;
  if (!tee && (blank || !next)) {
    return items.map((c) => {
      if (String(c.id) !== String(pipe.id)) return c;
      const { _needsLengthReview: _n, _missingLength: _m, ...rest } = c;
      return { ...flag(rest, reason), length_mm: (Number(c.length_mm) || 0) + by, dimension_text: null, _lengthSource: "coordinates" };
    });
  }
  const ids = new Set(items.map((c) => String(c.id)));
  let id = `${pipe.id}k`;
  while (ids.has(id)) id += "'";
  const extra = flag({ id, connects_from: tee ? first.connects_from : String(tail.id), component: "Pipe", size_dn_nps: pipe.size_dn_nps, direction: pipe.direction, length_mm: by, dimension_text: null, _lengthSource: "coordinates" }, reason);
  const out = items.map((c) => (String(c.id) === String((tee ? first : next).id) ? { ...c, connects_from: id } : c));
  out.splice(out.findIndex((c) => String(c.id) === String((tee || tail).id)) + 1, 0, extra);
  return out;
}

/** Nøyaktig ett rør må gi bedre samsvar med kapplengdene enn før, og selv passe. */
function chooserFor(items, placed, rows) {
  const before = checkCuts(placed, rows);
  return (fixes) => {
    const scored = fixes.map((fix) => ({ fix, cuts: checkCuts(placeRoute(applyFix(items, fix)), rows) }));
    const better = scored.filter(({ fix, cuts }) => cuts.trusted && cuts.matched > before.matched && cuts.good.some((r) => r.pipes.some((p) => String(p.id) === String(fix.pipe.id))));
    const top = Math.max(...better.map((x) => x.cuts.matched)), best = better.filter((x) => x.cuts.matched === top);
    return best.length === 1 ? best[0].fix : null;
  };
}

function closeRuns(start, endpoints, rows = null) {
  let items = start, placed = placeRoute(items), added = 0;
  for (let n = 0; n < 12; n++) {
    const fix = nextFix(placed, endpoints) || (rows ? nextFix(placed, endpoints, chooserFor(items, placed, rows)) : null);
    if (!fix) break;
    items = applyFix(items, fix);
    added++;
    placed = placeRoute(items);
  }
  const { known, ref, offset } = controlPoints(placed, endpoints);
  const open = ref ? known.reduce((n, k) => n + offset(k).filter((v) => Number.isFinite(v) && !off0(v)).length, 0) : 0;
  return { items, open, added };
}

/** Alle måter de to tallene i det skraverte feltet kan ligge på. */
function skewChoices(skew) {
  const read = Object.entries(skew).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k.toUpperCase(), Number(v)]);
  if (read.length !== 2) return [];
  const seen = new Map(), [[, a], [, b]] = read;
  for (const i of [0, 1, 2]) for (const j of [0, 1, 2]) if (i !== j) for (const s of SIDES[i]) for (const t of SIDES[j]) {
    const legs = [[s, a], [t, b]].sort((x, y) => (x[0] < y[0] ? -1 : 1));
    seen.set(JSON.stringify(legs), { skew: Object.fromEntries(legs), changed: legs.filter(([k, v]) => !read.some(([rk, rv]) => rk === k && rv === v)).length });
  }
  return [...seen.values()].sort((x, y) => x.changed - y.changed);
}

const GAP_MM = 5; // sveiseåpning, aldri et eget rør inntil et bend

/** Alle måter å flytte inntil tre rør til andre siden av ett bend. */
function movesAtBend(items, bendId) {
  const byId = new Map(items.map((c) => [String(c.id), c]));
  const parentOf = (c) => byId.get(String(c?.connects_from ?? ""));
  const childrenOf = (c) => items.filter((x) => String(x.connects_from ?? "").replace("BRANCH:", "") === String(c.id));
  const isPipe = (c) => c?.component === "Pipe" && !c._skew && Number(c.length_mm) > 0 && getVector(c.direction);
  const b = byId.get(bendId), p = parentOf(b), next = childrenOf(b), q = next.length === 1 ? next[0] : null;
  if (!isPipe(p) || !isPipe(q) || childrenOf(p).length !== 1) return [];
  const only = (c) => { const kids = childrenOf(c); return kids.length === 1 ? kids[0] : null; };
  const options = [];
  const tryGroups = (near, step, to, link) => {
    const group = [near];
    while (group.length <= 3) {
      const rest = step(group.at(-1));
      if (!isPipe(rest) || rest.direction !== near.direction) return;
      // Røret som blir igjen kan ikke være en sveiseåpning.
      if (Number(near.length_mm) > TOLERANCE_MM && Number(rest.length_mm) > GAP_MM) options.push(link([...group], to, rest));
      group.push(rest);
    }
  };
  const build = (group, to, links, after) => {
    const row = (c) => {
      const linked = links.has(c) ? { ...c, connects_from: links.get(c) } : c;
      if (!group.includes(c)) return linked;
      const { fall: _f, fall_direction: _d, ...moved } = linked;
      return { ...flag(moved, `${c.length_mm} mm er flyttet til andre siden av bendet. Bare da stemmer koordinatene på tegningen. Kontroller`), direction: to.direction };
    };
    const rest = items.filter((c) => !group.includes(c)); // raden flyttes også, så tabellen følger røret
    rest.splice(rest.indexOf(b) + (after ? 1 : 0), 0, ...(after ? group : [...group].reverse()));
    return rest.map(row);
  };
  // Foran bendet → etter. Avstanden fra hjørnet beholdes.
  tryGroups(p, (c) => { const x = parentOf(c); return x && only(x) === c ? x : null; }, q, (group, to) =>
    build(group, to, new Map([[b, group.at(-1).connects_from], ...group.map((c, i) => [c, String(i ? group[i - 1].id : b.id)]), [q, String(group.at(-1).id)]]), true));
  tryGroups(q, only, p, (group, to, rest) =>
    build(group, to, new Map([...group.map((c, i) => [c, i === group.length - 1 ? b.connects_from : String(group[i + 1].id)]), [b, String(q.id)], [rest, String(b.id)]]), false));
  return options;
}

/** [FASE 6-FIKS] Mål ved et bend er lagt på feil side. Flyttes bare når nøyaktig én løsning får alle koordinatene til å stemme. */
function swapAtBend(items, endpoints, open) {
  const bends = items.filter((c) => c.component === "Bend").map((c) => String(c.id));
  const fits = (list) => {
    const { known, ref, offset } = controlPoints(placeRoute(list), endpoints);
    return ref && known.every((k) => offset(k).every((v) => !Number.isFinite(v) || off0(v)));
  };
  const single = bends.map((id) => movesAtBend(items, id)), one = single.flat().filter(fits);
  if (one.length || open < 2 || bends.length > 12) return one.length === 1 ? one[0] : null;
  const pairs = single.flatMap((lists, i) => lists.flatMap((list) => bends.slice(i + 1).flatMap((id) => movesAtBend(list, id)))), two = pairs.filter(fits);
  if (two.length) return two.length === 1 ? two[0] : null;
  // [FASE 6-FIKS] Flytting og ett manglende mål samtidig. Færrest flyttinger prøves først, og bare én løsning kan passe.
  for (const lists of [single.flat(), pairs]) {
    const full = lists.map((list) => closeRuns(list, endpoints)).filter((r) => r.added === 1 && !r.open && fits(r.items));
    if (full.length) return full.length === 1 ? full[0].items : null;
  }
  return null;
}

/** [FASE 6-FIKS] Én flens uten lest mål er det eneste ukjente. Da sier koordinatene hvor lang den er, med pakningene i. */
export function withFlangeFromEnds(items, endpoints) {
  const placed = placeRoute(items), open = placed.filter((c) => c._estimatedLength);
  const { known, ref, offset } = controlPoints(placed, endpoints), [f] = open;
  if (open.length !== 1 || !["Flange", "Spectacle Blind"].includes(f.component) || !ref || known.length < 2) return items;
  const vec = getVector(f.direction), path = pathFinder(placed);
  if (!vec || vec.filter(Boolean).length !== 1) return items;
  // Avstanden regnes langs flensen. Punkter før den skal stemme fra før, punkter etter skal være like langt unna.
  const after = (k) => path(k.c).includes(f) && !(k.c === f && k.s === "start");
  if (after(ref)) return items;
  const along = [];
  for (const k of known) {
    const off = offset(k);
    if (off.some((v, i) => Number.isFinite(v) && !off0(v) && !(vec[i] && after(k)))) return items;
    const axis = vec.findIndex(Boolean);
    if (after(k) && Number.isFinite(off[axis])) along.push(off[axis] * vec[axis]);
  }
  if (!along.length || Math.max(...along) - Math.min(...along) > 5) return items;
  const by = Math.min(...along), length_mm = Math.round(Math.hypot(f.end_x - f.start_x, f.end_y - f.start_y, f.end_z - f.start_z) + by);
  const od = PIPE_STANDARDS.find((s) => Number(s.dn) === parsePrimaryDN(f.size_dn_nps))?.od_mm;
  if (f.component === "Spectacle Blind") { // tynnere enn avviket som ellers godtas, så resten må stemme nøyaktig
    const outermost = (c) => c !== f && c.component === "Flange" && !(Number(c.dimension_text) > 0); // tykkelsen er ikke oppgitt
    if (known.some((k) => !outermost(k.c) && offset(k).some((v, i) => Number.isFinite(v) && Math.abs(v) > 5 && !(vec[i] && after(k)))) || length_mm < 6) return items;
  } else if (by <= TOLERANCE_MM) return items;
  if (!od || length_mm > (f.component === "Flange" ? 2.5 * od : 40)) return items;
  return items.map((c) => (String(c.id) === String(f.id) ? { ...flag(c, `${length_mm} mm er regnet ut fra koordinatene på tegningen, fordi målet ikke ble lest. Pakninger kan være med i tallet. Kontroller`), length_mm, dimension_text: null, _lengthSource: "coordinates" } : c));
}

/** Bendene rundt et skrått rør får retning fra naborørene. Selve det skrå røret styres av `skew`. */
export function closeRoute(source, endpoints, rows = []) {
  if (!Array.isArray(endpoints) || !endpoints.length) return source;
  const items = expandMeasures(source);
  const plain = closeRuns(items, endpoints);
  const tilted = items.filter((c) => c._skew);
  // Kapplengdene brukes til slutt, når retningene er på plass.
  const finish = (list) => closeRuns(list, endpoints, rows).items;
  const swapped = plain.open ? swapAtBend(items, endpoints, plain.open + plain.added) : null; // [FASE 6-FIKS] et utregnet mål kan ha skjult et avvik
  if (swapped) return closeRuns(swapped, endpoints).items;
  const result = (r) => { const out = r.open ? finish(r.items) : r.items; return out === items ? source : out; };
  if (!plain.open || !tilted.length || tilted.length > 4) return result(plain);

  const turn = (list, id, skew) => list.map((c) => { if (String(c.id) !== id) return c; const { _skew: _s, ...rest } = c; return { ...rest, skew }; });
  const options = tilted.map((c) => {
    const id = String(c.id);
    const byId = new Map(items.map((x) => [String(x.id), x]));
    const ends = [byId.get(String(c.connects_from)), ...items.filter((x) => String(x.connects_from) === id)].filter((x) => x?.component === "Bend").map((x) => String(x.id));
    // Bare retninger som gir ekte bend i begge ender.
    return skewChoices(c.skew).filter(({ skew }) => { const { oddBends } = checkStructure(placeRoute(turn(items, id, skew))); return !ends.some((b) => oddBends.includes(b)); }).map((o) => ({ ...o, id }));
  });
  if (options.some((o) => !o.length) || options.reduce((n, o) => n * o.length, 1) > 600) return result(plain);

  let best = [];
  const visit = (i, list, changed, picked) => {
    if (i === options.length) {
      const r = closeRuns(list, endpoints), rank = r.open * 100 + changed;
      if (!best.length || rank < best[0].rank) best = [{ ...r, rank, picked }];
      else if (rank === best[0].rank) best.push({ ...r, rank, picked });
      return;
    }
    options[i].forEach((o) => visit(i + 1, o.changed ? turn(list, o.id, o.skew) : list, changed + o.changed, o.changed ? [...picked, o] : picked));
  };
  visit(0, items, 0, []);
  if (best.length !== 1 || best[0].open >= plain.open) return result(plain);
  const turned = new Map(best[0].picked.map((o) => [o.id, o.skew]));
  return finish(best[0].items).map((c) => (turned.has(String(c.id)) ? { ...flag(c, `Retningen er regnet ut fra koordinatene: ${Object.entries(turned.get(String(c.id))).map(([k, v]) => `${k} ${v}`).join(" og ")}. Kontroller`), _computedSkew: true } : c));
}
