import { getVector, normalizeComponentName, parseBendParts, resolveParent } from "./geometryEngine.js";
import { canonicalSizeKey, parsePrimaryDN, PIPE_STANDARDS } from "./parseUtils.js";
import { straightRuns } from "./cutCheck.js";
import { elbowReach, REDUCER_MM } from "./fittings.js";
import { flangeClass, flangeSize } from "./flangeStandard.js";

/* [FASE 6-FIKS] Flensene kontrollert mot materiallisten og mot hverandre. */
const FACED = new Set(["Flange", "Spectacle Blind"]);
const dnOf = (c) => parsePrimaryDN(c.size_dn_nps || c.size);
const heading = (c) => String(c.direction || "").trim().toUpperCase();
export const isGasket = (r) => /^gasket|\bGSK\b|\bGASKET\b|SEAL RING/i.test(`${r.component || ""} ${r.description || ""}`) && !/bolt/i.test(r.component || "");

/** [FASE 6-FIKS] Flens på grenrør («6x3/4" NIPPO FLG») er en flens i grenens størrelse. */
export function withBranchFlangeSize(r) {
  const size = String(r.size_dn_nps || r.size || "").match(/^DN\d+\s*x\s*(DN\d+)$/i);
  return size && /NIPP?O[\s-]*FL/i.test(`${r.component || ""} ${r.description || ""}`) ? { ...r, component: "Flange", size_dn_nps: size[1].toUpperCase(), ...(r.size ? { size: size[1].toUpperCase() } : {}), _branchFlange: r.size_dn_nps || r.size } : r;
}

/** Samme navn og størrelse i modellen som i listen. Bare når listen gir ett svar. */
export function nameFromList(items, rows = []) {
  const branch = new Map(rows.filter((r) => r._branchFlange).map((r) => [String(r._branchFlange).replace(/\s/g, "").toUpperCase(), r.size_dn_nps]));
  const out = items.map((c) => { const s = c.component === "Flange" ? branch.get(String(c.size_dn_nps || "").replace(/\s/g, "").toUpperCase()) : null; return s ? { ...c, size_dn_nps: s } : c; });
  const wanted = (type, dn) => rows.filter((r) => normalizeComponentName(r.component) === type && canonicalSizeKey(r.size_dn_nps) === dn).reduce((n, r) => n + (Number(r.quantity) || 1), 0);
  const drawn = (type, dn) => out.filter((c) => c.component === type && canonicalSizeKey(c.size_dn_nps) === dn);
  new Set(rows.filter((r) => normalizeComponentName(r.component) === "Spectacle Blind").map((r) => canonicalSizeKey(r.size_dn_nps))).forEach((dn) => {
    const flanges = drawn("Flange", dn), thin = flanges.filter((c) => Number(c.dimension_text) > 0 && Number(c.length_mm) <= 40);
    if (wanted("Spectacle Blind", dn) - drawn("Spectacle Blind", dn).length !== 1 || flanges.length - wanted("Flange", dn) !== 1) return;
    // [FASE 6-FIKS] Uten lest tykkelse: den ytterste flensen mot en annen flens.
    const { parentOf, childrenOf } = family(out);
    const outer = flanges.filter((c) => !(Number(c.dimension_text) > 0) && !childrenOf(c).length && parentOf(c)?.component === "Flange");
    const [found, ...more] = thin.length ? thin : outer;
    if (found && !more.length) out[out.indexOf(found)] = { ...found, component: "Spectacle Blind" };
  });
  return out;
}

/** [FASE 6-FIKS] Nipoflange lest som olet, rør og flens. Røret er selve nipoflangen. */
export function nippoFromBranch(items, rows = []) {
  const nippo = rows.filter((r) => r._branchFlange);
  if (nippo.length !== 1 || (Number(nippo[0].quantity) || 1) !== 1) return items;
  const { parentOf, childrenOf } = family(items), dn = canonicalSizeKey(nippo[0].size_dn_nps), key = (s) => String(s || "").replace(/\s/g, "").toUpperCase(), on = key(nippo[0]._branchFlange);
  const olets = items.filter((c) => c.component === "Weldlet" && key(c.size_dn_nps) === on);
  const listed = rows.filter((r) => normalizeComponentName(r.component) === "Weldlet" && key(r.size_dn_nps) === on).reduce((n, r) => n + (Number(r.quantity) || 1), 0);
  if (olets.length - listed !== 1 || rows.filter((r) => normalizeComponentName(r.component) === "Flange" && canonicalSizeKey(r.size_dn_nps) === dn).reduce((n, r) => n + (Number(r.quantity) || 1), 0) - items.filter((c) => c.component === "Flange" && canonicalSizeKey(c.size_dn_nps) === dn).length !== 1) return items;
  const found = olets.flatMap((olet) => {
    const small = (c) => canonicalSizeKey(c.size_dn_nps) === dn && canonicalSizeKey(c.size_dn_nps) !== canonicalSizeKey(parentOf(olet)?.size_dn_nps);
    const pipe = childrenOf(olet).filter((c) => /^BRANCH:/.test(String(c.connects_from)) || (c.component === "Pipe" && small(c)));
    const end = pipe.length === 1 ? childrenOf(pipe[0]) : [];
    const fits = pipe[0]?.component === "Pipe" && Number(pipe[0].dimension_text) === Number(pipe[0].length_mm) && canonicalSizeKey(pipe[0].size_dn_nps) === dn && end.length === 1 && end[0].component === "Flange" && !childrenOf(end[0]).length && parentOf(olet);
    return fits ? [{ olet, pipe: pipe[0] }] : [];
  });
  if (found.length !== 1) return items;
  const [{ olet, pipe }] = found, host = String(parentOf(olet).id);
  return items.filter((c) => c !== olet).map((c) => {
    if (c === pipe) return { ...c, component: "Flange", _lengthSource: "AI_vision", connects_from: `BRANCH:${host}`, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), "Lest som rør. Materiallisten viser at det er en nipoflange"] };
    return String(resolveParent(c.connects_from, new Map(items.map((x) => [String(x.id), x]))) ?? "") === String(olet.id) ? { ...c, connects_from: String(c.connects_from).startsWith("BRANCH:") ? `BRANCH:${host}` : olet.connects_from } : c;
  });
}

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

const classOf = (c) => flangeClass(c.rating, c.description);
/** [FASE 6-FIKS] 6t: Umålte flenser får mål fra B16.5 når listen gir én klasse. Ulike klasser i samme størrelse må aldri låne lengde av hverandre. */
export function withListedFlanges(items, rows = []) {
  const { parentOf, childrenOf } = family(items);
  const listed = rows.filter((r) => normalizeComponentName(r.component) === "Flange" || (/BLIND|\bBLD\b/i.test(`${r.component} ${r.description || ""}`) && !/SPECT|SPADE|SPACER/i.test(`${r.component} ${r.description || ""}`)));
  const isBlind = (r) => /BLIND|\bBLD\b/i.test(`${r.component} ${r.description || ""}`);
  return items.map((c) => {
    if (c.component !== "Flange") return c;
    const own = listed.filter((r) => dnOf(r) === dnOf(c)), joined = own.filter((r) => !isBlind(r));
    const mixed = new Set(joined.map((r) => classOf(r) ?? "?")).size > 1;
    const out = mixed ? { ...c, _flangeMixed: true } : c;
    if (Number(c.dimension_text) > 0 || Number(c.length_mm) > 0 && c._lengthSource === "AI_vision") return out;
    const outer = !childrenOf(c).length && parentOf(c)?.component === "Flange", blinds = own.filter(isBlind);
    const pool = (outer && blinds.length ? blinds : joined).filter((r) => !classOf(c) || classOf(r) === classOf(c));
    const classes = new Set(pool.map(classOf)), [cls] = classes, size = classes.size === 1 && cls ? flangeSize(dnOf(c), cls) : null;
    if (!size) return out;
    if (outer && blinds.length) return { ...out, _standard: { mm: Math.round(size.thick), cls } };
    if (outer || !pool.every((r) => /\bWN\b|WELD(ING)?[- ]?NECK/i.test(`${r.component} ${r.description || ""}`))) return out;
    // Fra CL600 og med RTJ kommer tetningsflaten i tillegg til målet i tabellen.
    return { ...out, _standard: { mm: size.long, cls, more: cls >= 600 || pool.some((r) => /\bRTJ\b|RING[- ]?JOINT/i.test(r.description || "")) } };
  });
}

/** Lengden på flensen selv, regnet fra like flenser på tegningen. Null når færre enn to er enige. */
export function equalFlange(components, flange, isRead) {
  if (flange.component !== "Flange") return null;
  const { parentOf, childrenOf } = family(components), dn = dnOf(flange);
  // Ytterst på en annen flens sitter det gjerne en blindflens, og den har en annen lengde.
  if (!childrenOf(flange).length && parentOf(flange)?.component === "Flange") return null;
  const cls = classOf(flange);
  // [FASE 6-FIKS] 6t: bare flenser i samme klasse er like. Er klassene blandet, må begge være kjent.
  const alike = (c) => (cls && classOf(c) ? cls === classOf(c) : !flange._flangeMixed);
  const found = components.filter((c) => c.component === "Flange" && isRead(c) && dnOf(c) === dn && alike(c)).map((c) => {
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

/** [FASE 6-FIKS] En enslig flens mellom en sveist eller gjenget ventil og en plugg har ingen motflens, og er et feillest symbol. */
export function dropFlangeBeforePlug(items, rows = []) {
  const { parentOf, childrenOf } = family(items), gone = new Map();
  items.filter((c) => c.component === "Flange" && !(Number(c.dimension_text) > 0)).forEach((f) => {
    const valve = parentOf(f), kids = childrenOf(f), own = rows.filter((r) => normalizeComponentName(r.component) === "Valve" && dnOf(r) === dnOf(f));
    if (valve?.component !== "Valve" || dnOf(valve) !== dnOf(f) || kids.length !== 1 || kids[0].component !== "Plug") return;
    if (own.length && own.every((r) => /\b(BE|BW|SW|FTE|MTE|THD|NPT)\b/.test(r.description || "") && !/\b(RTJ|RF|FF|FLG|FLGD|FLANGED)\b/i.test(r.description || ""))) gone.set(f, { valve, plug: kids[0] });
  });
  if (!gone.size) return items;
  const plugs = new Map([...gone.values()].map(({ valve, plug }) => [plug, valve])), valves = new Set(plugs.values());
  return items.filter((c) => !gone.has(c)).map((c) => (plugs.has(c) ? { ...c, connects_from: String(plugs.get(c).id) }
    : valves.has(c) ? { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), "Et flenssymbol mellom ventilen og pluggen er tatt bort, fordi ventilen ikke har flens i materiallisten"] } : c));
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

/** Flenslengden som gjør at flest strekk passer med en egen kapplengde. Null når færre enn to er enige, bare to av flere er det, eller svaret ikke er alene. */
function flangeFromCuts(runs, pieces, max) {
  const options = [];
  for (let gap = 0; gap <= 3; gap++) for (let mm = 20; mm <= max; mm++) options.push({ mm, gap });
  const score = ({ mm, gap }) => {
    const free = [...pieces];
    return runs.filter(({ total, n }) => {
      const cut = total - n * mm;
      if (Math.abs(cut) <= 2) return true; // flensen er sveist rett på bendet
      const i = free.findIndex((p) => Math.abs(cut - 2 * gap - p) <= 1);
      if (i !== -1) free.splice(i, 1);
      return i !== -1;
    }).length;
  };
  const scored = options.map((o) => ({ ...o, hits: score(o) })), top = Math.max(...scored.map((o) => o.hits));
  const best = scored.filter((o) => o.hits === top).map((o) => o.mm), low = Math.min(...best), high = Math.max(...best);
  return (top === runs.length ? top >= 2 : top >= 3 && top * 2 > runs.length) && high - low <= 8 ? Math.round((low + high) / 2) : null;
}

/** [FASE 6-FIKS] Lengden på flenser som ikke er målt, fra kapplengdene og nippelen i listen. `place` er placeRoute. */
export function withFlangeLengths(items, rows, place) {
  if (!items.some((c) => c.component === "Flange" && !c._flange_mm && !(Number(c.dimension_text) > 0))) return items;
  const placed = place(items), own = new Map(), split = new Map();
  const hosted = placed.filter((c) => c.component === "Flange" && c._flangeHost);
  if (!hosted.length) return items;
  const byId = new Map(placed.map((c) => [String(c.id), c]));
  const size = (c) => Math.hypot(c.end_x - c.start_x, c.end_y - c.start_y, c.end_z - c.start_z);
  const listed = (type, dn) => rows.filter((r) => normalizeComponentName(r.component) === type && dnOf(r) === dn && Number(r.length_mm) > 0 && !r.length_ambiguous && !(Number(r.quantity) > 1)).map((r) => Number(r.length_mm));
  hosted.forEach((f) => {
    const nipple = byId.get(String(f._flangeHost)), lengths = nipple.component === "Nipple" ? new Set(listed("Nipple", dnOf(nipple))) : new Set();
    const rest = lengths.size === 1 ? Number(nipple.length_mm) - [...lengths][0] : 0;
    if (rest >= 20 && hosted.filter((x) => x._flangeHost === f._flangeHost).length === 1) own.set(String(f.id), rest);
  });
  const cut = straightRuns(placed, rows).filter((r) => r.cut !== null);
  new Set(hosted.map(dnOf)).forEach((dn) => {
    const same = items.filter((c) => c.component === "Flange" && dnOf(c) === dn); // [FASE 6-FIKS] 6t
    if (same.some((c) => c._flangeMixed) || new Set(same.map((c) => classOf(c) ?? "?")).size > 1) return;
    const runs = cut.filter((r) => r.dn === dn).map((r) => {
      const on = hosted.filter((f) => r.pipes.some((p) => String(p.id) === String(f._flangeHost)) && dnOf(f) === dn);
      return { n: on.length, total: r.cut + on.reduce((s, f) => s + size(f), 0) };
    }).filter((r) => r.n);
    const mm = flangeFromCuts(runs, listed("Pipe", dn), 2.5 * (PIPE_STANDARDS.find((s) => Number(s.dn) === dn)?.od_mm || 0)); // ingen sveiseflens er lengre enn det
    if (mm) items.filter((c) => c.component === "Flange" && dnOf(c) === dn && !(Number(c.dimension_text) > 0)).forEach((c) => { if (!own.has(String(c.id))) own.set(String(c.id), mm); });
  });
  // [FASE 6-FIKS] Ett mål over overgang og flens. Overgangen har fast lengde etter ASME B16.9.
  hosted.forEach((f) => {
    const r = byId.get(String(f._flangeHost));
    if (r.component !== "Reducer" || own.has(String(f.id)) || f._lengthSource === "equal_flange" || hosted.filter((x) => x._flangeHost === f._flangeHost).length !== 1) return;
    const dns = (String(r.size_dn_nps || "").match(/\d+/g) || []).map(Number), rest = Number(r.length_mm) - (REDUCER_MM[Math.max(...dns)] || Infinity);
    const od = PIPE_STANDARDS.find((s) => Number(s.dn) === dnOf(f))?.od_mm || 0;
    if (dns.length === 2 && rest >= 30 && rest <= 2.5 * od) { own.set(String(f.id), rest); split.set(String(f.id), REDUCER_MM[Math.max(...dns)]); }
  });
  // Ytterst på en annen flens sitter det gjerne en blindflens, og den har en annen lengde.
  const { parentOf, childrenOf } = family(items);
  return items.map((c) => (own.has(String(c.id)) && !c._listLength_mm && (childrenOf(c).length || parentOf(c)?.component !== "Flange") ? { ...c, _flange_mm: own.get(String(c.id)), ...(split.has(String(c.id)) ? { _reducerSplit_mm: split.get(String(c.id)) } : {}) } : c)); // [FASE 6-FIKS] 6t: delingen meldes
}
