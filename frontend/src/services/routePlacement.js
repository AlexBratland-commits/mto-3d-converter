import { checkCuts } from "./cutCheck.js";
import { equalFlange, flangeJoints, listedGaskets } from "./flanges.js";
import { estimateComponentLength, getVector, parseBendParts, resolveParent } from "./geometryEngine.js";
import { canonicalSizeKey, parsePrimaryDN } from "./parseUtils.js";

/* [FASE 5-FIKS] Plasserer AI-ruten med målene som er lest fra tegningen. */
const THIN = new Set(["Flange", "Spectacle Blind", "Drip Ring"]);
const IN_LINE = new Set(["Valve", "Reducer", "Nipple", ...THIN]);
export const TOLERANCE_MM = 30; // pakninger og avrunding
const dirOf = (c) => String(c.direction || "").trim().toUpperCase();
const isMark = (c) => ["Support", "DeckPenetration"].includes(c?.component); // [FASE 6-FIKS] gjennomføringer måles som støtter
export const isRead = (c) => ["AI_vision", "coordinates"].includes(c._lengthSource) && Number(c.length_mm) > 0;
const flag = (c, reason) => (c._reviewReasons?.includes(reason) ? c : { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), reason] });

/** Fall «1:100» som høydeendring per mm. Bare vannrette deler har fall. */
function slopeOf(c) {
  const m = String(c.fall ?? "").match(/^\s*1\s*:\s*(\d+(?:[.,]\d+)?)\s*$/);
  const ratio = m ? Number(m[1].replace(",", ".")) : 0;
  return ratio >= 5 ? (c.fall_direction === "against" ? 1 : -1) / ratio : 0;
}

const SIDES = { N: [0, 1], S: [0, -1], E: [1, 1], W: [1, -1], UP: [2, 1], DOWN: [2, -1] };
/** [FASE 5-FIKS] Skrått rør: målene i det skraverte feltet på tegningen, som [x, y, z] i mm. */
function skewOf(c) {
  if (c.component !== "Pipe" || !c.skew || typeof c.skew !== "object") return null;
  const legs = Object.entries(c.skew).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (legs.length < 2 || legs.some(([k, v]) => !SIDES[k.toUpperCase()] || !(Number(v) > 0))) return null;
  const out = [0, 0, 0], used = new Set();
  for (const [k, v] of legs) {
    const [axis, sign] = SIDES[k.toUpperCase()], i = axis === 2 ? 2 : axis === 1 ? 0 : 1;
    if (used.has(i)) return null; // N og S samtidig gir ikke mening
    used.add(i);
    out[i] = sign * Number(v);
  }
  return out;
}

function withSkew(c) {
  const legs = skewOf(c);
  if (!legs) return c;
  const size = Math.hypot(...legs), read = Number(c.length_mm);
  const main = legs.findIndex((v) => Math.abs(v) === Math.max(...legs.map(Math.abs)));
  const direction = [["W", "E"], ["S", "N"], ["DOWN", "UP"]][main][legs[main] > 0 ? 1 : 0];
  const { _needsLengthReview: _n, ...rest } = c;
  const out = { ...rest, direction, _skew: legs, length_mm: read > 0 ? read : Math.round(size), _lengthSource: "AI_vision" };
  return read > 0 && Math.abs(read - size) > Math.max(5, size * 0.01) ? flag(out, `Skrått mål ${read} mm passer ikke med ${Object.values(c.skew).join(" og ")} i det skraverte feltet`) : out;
}

/** Støttens eget mål deler røret, og bendets eget mål blir et rørstykke foran hjørnet. Totalmålene er uendret. */
export function expandMeasures(source) {
  // En støtte kan være målt fra forrige støtte. Summen fra rørets start regnes her, ikke av AI.
  const byId = new Map(source.map((c) => [String(c.id), c]));
  const offset = (c, seen = new Set()) => {
    const own = Number(c.offset_mm), from = byId.get(String(c.offset_from ?? ""));
    if (!(own > 0) || seen.has(c)) return null;
    if (!isMark(from)) return own;
    const before = offset(from, seen.add(c));
    return before === null ? null : before + own;
  };
  // [FASE 6-FIKS] Målet kan også gå fra støtten eller gjennomføringen til enden av røret.
  const toEnd = (c, seen = new Set()) => {
    const own = Number(c.offset_end_mm), from = byId.get(String(c.offset_from ?? ""));
    if (!(own > 0) || seen.has(c)) return null;
    if (!isMark(from)) return own;
    const rest = toEnd(from, seen.add(c));
    return rest === null ? null : rest + own;
  };
  const lengthBefore = (c) => { let p = byId.get(String(c.connects_from)); for (let n = 0; isMark(p) && n < source.length; n++) p = byId.get(String(p.connects_from)); return p?.component === "Pipe" ? Number(p.length_mm) : 0; };
  const fromStart = (c) => { const rest = toEnd(c), at = rest === null ? null : lengthBefore(c) - rest; return at > 0 ? at : null; };
  const items = source.map((c) => withSkew(isMark(c) ? { ...c, offset_mm: Number(c.offset_end_mm) > 0 ? fromStart(c) : offset(c), offset_from: null, offset_end_mm: null } : c));
  const out = items.map((c) => ({ ...c }));
  const find = (ref) => { const id = String(ref ?? "").replace("BRANCH:", ""); return out.find((c) => String(c.id) === id); };
  const ids = new Set(out.map((c) => String(c.id)));
  const newId = (base) => { let id = base; while (ids.has(id)) id += "'"; ids.add(id); return id; };
  const pipeBefore = (c) => { let p = find(c.connects_from); for (let n = 0; p && ["Support", "DeckPenetration", "Flange"].includes(p.component) && n < out.length; n++) p = find(p.connects_from); return p?.component === "Pipe" ? p : null; };

  items.filter((c) => isMark(c) && Number(c.offset_mm) > 0).sort((a, b) => b.offset_mm - a.offset_mm).forEach(({ id }) => {
    const s = out.find((c) => c.id === id), pipe = pipeBefore(s), at = Number(s.offset_mm);
    // [FASE 6-FIKS] Et mål som er lengre enn røret, er feil lest. Da er plassen ukjent. Et merke som alt er plassert, røres ikke.
    if (pipe && !pipe._skew && !s._measured && Number(pipe.length_mm) > 0 && at > Number(pipe.length_mm) + 1) s.offset_mm = null;
    if (!pipe || pipe._skew || !(Number(pipe.length_mm) > at)) return;
    s._measured = true;
    const rest = { ...pipe, id: newId(`${pipe.id}b`), connects_from: s.id, length_mm: Number(pipe.length_mm) - at, dimension_text: null, _splitFrom_mm: pipe.length_mm };
    // Alt som hang på enden av røret eller støtten, henger nå på siste rørstykke.
    // Støtter som står tidligere på samme rør, blir på første rørstykke. [FASE 5-FIKS]
    const earlier = (c) => c !== s && isMark(c) && Number(c.offset_mm) > 0 && Number(c.offset_mm) <= at && pipeBefore(c) === pipe;
    const before = out.filter(earlier), on = [pipe, s, ...before].map((c) => String(c.id));
    out.forEach((c) => { if (c !== s && c !== pipe && !before.includes(c) && on.includes(String(c.connects_from))) c.connects_from = rest.id; });
    before.forEach((c) => { c.connects_from = pipe.id; });
    pipe.length_mm = at;
    s.connects_from = pipe.id;
    out.splice(out.indexOf(s), 1);
    out.splice(out.indexOf(pipe) + 1, 0, s, rest);
  });

  items.filter((c) => c.component === "Bend" && Number(c.length_mm) > 0).forEach(({ id }) => {
    const b = out.find((c) => c.id === id), len = Number(b.length_mm), turn = parseBendParts(b.direction);
    b.length_mm = null;
    b._lengthSource = "bend_zero_length";
    if (!turn || Number(b.dimension_text) !== len || !find(b.connects_from)) return;
    const before = pipeBefore(b);
    const leg = { id: newId(`${b.id}a`), connects_from: b.connects_from, component: "Pipe", size_dn_nps: b.size_dn_nps, direction: turn[0], length_mm: len, dimension_text: b.dimension_text, _lengthSource: "AI_vision", _bendLeg: true, ...(before ? { fall: before.fall, fall_direction: before.fall_direction } : {}) };
    b.connects_from = leg.id;
    b.dimension_text = null;
    out.splice(out.indexOf(b), 0, leg);
  });
  return out;
}

/** Gir hver del start- og sluttpunkt. Kan ruten ikke følges, returneres delene urørt. */
export function placeRoute(observed, origin = { x: 0, y: 0, z: 0 }) {
  const items = expandMeasures(observed);
  const byId = new Map(items.map((c) => [String(c.id), { ...c }]));
  if (byId.size !== items.length) return observed;
  const parentOf = (c) => { const p = String(resolveParent(c.connects_from, byId) ?? ""); return byId.has(p) ? p : null; };
  const children = new Map(items.map((c) => [String(c.id), []]));
  items.forEach((c) => { const p = parentOf(c); if (p) children.get(p).push(String(c.id)); });

  const advance = new Map();
  byId.forEach((c, id) => {
    if (c.component === "Pipe") advance.set(id, Number(c.length_mm) || 0);
    else if (IN_LINE.has(c.component) && isRead(c)) advance.set(id, Number(c.length_mm));
    else if (c.component === "Tee" && isRead(c)) advance.set(id, Number(c.length_mm));
    else advance.set(id, 0);
    if (c.component === "Weldlet" || (c.component === "Tee" && !isRead(c))) Object.assign(c, { length_mm: null, _lengthSource: "marker" });
  });

  // Flens uten eget mål er en del av nabodelens mål. Den tar plass fra nabodelen, ikke i tillegg.
  const hosts = (h, c) => h && dirOf(h) === dirOf(c) && (h.component === "Pipe" ? h.length_mm > 0 : ["Valve", "Nipple", "Reducer"].includes(h.component) && isRead(h));
  const search = (c, step) => {
    for (let id = step(String(c.id)), n = 0; id && n < items.length; id = step(id), n++) {
      const h = byId.get(id);
      if (hosts(h, c)) return id;
      if (h.component === "Flange" && c.component === "Flange") return null; // [FASE 6-FIKS] andre siden av skjøten har sitt eget mål
      if (!THIN.has(h.component) || isRead(h) || dirOf(h) !== dirOf(c)) return null;
    }
    return null;
  };
  const only = (id) => (children.get(id).length === 1 ? children.get(id)[0] : null);
  const up = (id) => { const p = parentOf(byId.get(id)); return p && children.get(p).length === 1 ? p : null; };
  byId.forEach((c, id) => {
    if (!IN_LINE.has(c.component) || isRead(c)) return;
    const size = estimateComponentLength(c.component, parsePrimaryDN(c.size_dn_nps) || 100);
    // [FASE 6-FIKS] Like flenser på tegningen er lest. Da er lengden kjent, og røret ved siden av gir plass.
    const equal = c._flange_mm || equalFlange(items, c, isRead), near = [search(c, only), search(c, up)].filter((h) => h && advance.get(h) - equal >= 1);
    const pipeHost = equal && (near.find((h) => byId.get(h).component === "Pipe") || near.find((h) => byId.get(h).component !== "Valve"));
    if (pipeHost) {
      advance.set(id, equal);
      advance.set(pipeHost, advance.get(pipeHost) - equal);
      if (pipeHost === search(c, up)) byId.get(pipeHost)._innerFlange_mm = (byId.get(pipeHost)._innerFlange_mm || 0) + equal;
      byId.set(id, { ...c, length_mm: equal, _lengthSource: "equal_flange", _flangeHost: pipeHost });
      return;
    }
    if (equal && c.component === "Flange") { advance.set(id, equal); byId.set(id, { ...c, length_mm: equal, _lengthSource: "equal_flange" }); return; }
    advance.set(id, size);
    // Rett etter et bend finnes det alltid et mål fra hjørnet. Er det ikke lest, må det synes.
    if (THIN.has(c.component) && byId.get(parentOf(c))?.component !== "Bend") {
      const fits = (h) => h && advance.get(h) - size >= Number(byId.get(h).length_mm) / 2;
      // [FASE 6-FIKS] Målet på en ventil går mellom flensene. Er det et rør på den andre siden, hører flensen til røret.
      const before = search(c, up), after = search(c, only), pipe = (h) => byId.get(h)?.component === "Pipe";
      const host = (!pipe(before) && pipe(after) ? [after, before] : [before, after]).find(fits);
      if (host) {
        advance.set(host, advance.get(host) - size);
        // Målet slutter etter flensen. Koordinatkontrollen må bruke enden av hele målet.
        if (host === before) byId.get(host)._innerFlange_mm = (byId.get(host)._innerFlange_mm || 0) + size;
        byId.set(id, { ...byId.get(id), _flangeHost: host });
        return;
      }
    }
    // [FASE 6-FIKS] Blindflensen ytterst har sjelden mål på tegningen. Den flytter ingenting, så AI trenger ikke se på nytt.
    if (c.component === "Flange" && !children.get(id).length && byId.get(parentOf(c))?.component === "Flange") { byId.set(id, flag(c, `Tykkelsen på den ytterste flensen er ikke oppgitt. Modellen viser ${size} mm`)); return; }
    byId.set(id, { ...flag(c, `Lengden er ikke lest fra tegningen. Modellen bruker standardmålet ${size} mm`), _estimatedLength: true });
  });

  // [FASE 5-FIKS] En støtte rett på et rør uten eget mål havner på enden av røret. Det er ikke lest.
  // [FASE 6-FIKS] Står merket mellom to målte rør i samme retning, er det plassert av målene. Et kort stykke er en sveiseåpning.
  // Et rør AI har lest, har kilden AI_vision eller ingen. Utregnede mål har egen kilde og teller ikke.
  const measured = (c, dir) => c?.component === "Pipe" && [undefined, null, "AI_vision"].includes(c._lengthSource) && Number(c.length_mm) > 10 && c.direction === dir;
  items.forEach((s) => {
    if (!isMark(s) || Number(s.offset_mm) > 0) return;
    const direct = byId.get(parentOf(s));
    let host = direct;
    for (let n = 0; isMark(host) && n < items.length; n++) host = byId.get(parentOf(host));
    const between = direct === host && measured(host, host?.direction) && children.get(String(s.id)).some((k) => measured(byId.get(k), host.direction));
    const lost = (host?.component === "Pipe" && Number(host.length_mm) > 0) || (host?.component === "Bend" && s.component === "DeckPenetration");
    if (lost && !between) byId.set(String(s.id), { ...flag(byId.get(String(s.id)), `Målet fram til ${s.component === "Support" ? "støtten" : "gjennomføringen"} er ikke lest, så plasseringen er usikker`), _unplaced: true });
  });

  // Er bendet målt inn mot hjørnet, er det også et stykke ut av det. Uten rør imellom er det ikke lest.
  byId.forEach((c, id) => {
    const bend = byId.get(parentOf(c)), before = bend?.component === "Bend" ? byId.get(parentOf(bend)) : null;
    if (before?._bendLeg && ["Valve", "Reducer", "Nipple"].includes(c.component)) byId.set(id, { ...flag(c, "Målet fra hjørnet av bendet til denne delen er ikke lest"), _missingLeg: true });
  });

  const placed = new Map();
  items.filter((c) => !parentOf(c)).forEach((root, chain) => {
    const queue = [{ id: String(root.id), at: [origin.x + chain * 3000, origin.y, origin.z], dir: null }];
    while (queue.length) {
      const { id, at: before, dir } = queue.shift();
      if (placed.has(id)) continue;
      const c = byId.get(id);
      const gasket = getVector(c.direction)?.map((v) => v * (c._gasket_mm || 0)); // [FASE 6-FIKS] åpning til pakningen
      const at = gasket ? before.map((v, i) => Math.round((v + gasket[i]) * 1000) / 1000) : before;
      const turn = c.component === "Bend" ? parseBendParts(c.direction) : null;
      let vec = getVector(c.direction) || getVector(dir) || [0, 0, 0];
      if (!vec[2]) vec = [vec[0], vec[1], slopeOf(c)];
      if (c._skew) { const size = Math.hypot(...c._skew); vec = c._skew.map((v) => v / size); }
      const step = c._skew && advance.get(id) === Number(c.length_mm) ? Math.hypot(...c._skew) : advance.get(id);
      const end = at.map((v, i) => Math.round((v + vec[i] * step) * 1000) / 1000);
      placed.set(id, { ...c, start_x: at[0], start_y: at[1], start_z: at[2], end_x: end[0], end_y: end[1], end_z: end[2] });
      children.get(id).forEach((k) => queue.push({ id: k, at: end, dir: turn ? turn[1] : c.direction || dir }));
    }
  });
  return placed.size === items.length ? items.map((c) => placed.get(String(c.id))) : observed;
}

/** Modell fra før koordinatene ble lagret: kontrollen kan ikke regnes på nytt, og da skal ikke gammel melding stå. */
export function staleNotes(notes = []) {
  const left = notes.filter((n) => !/^Enden ved /.test(n));
  return left.length === notes.length ? notes : ["Modellen er rettet, men kontrollen mot koordinatene er fra før rettingen. Bygg 3D på nytt for å få den oppdatert.", ...left];
}

/** Delene fra starten av ruten og fram til c. */
export function pathFinder(components) {
  const byId = new Map(components.map((c) => [String(c.id), c]));
  return (c) => {
    const out = [];
    for (let x = c; x && !out.includes(x); x = byId.get(String(resolveParent(x.connects_from, byId) ?? ""))) out.unshift(x);
    return out;
  };
}

/** Hvor på ruten ligger feilen? Alt fram til siste felles del med en ende som stemmer, er bekreftet. */
function locate(path, failing, good, ref) {
  const route = path(failing);
  if (!route.includes(ref)) return "";
  const known = Math.max(-1, ...good.map((g) => { const p = new Set(path(g)); return route.findLastIndex((c) => p.has(c)); }));
  const tees = route.slice(0, known + 1).filter((c) => c.component === "Tee").length;
  return tees ? `etter T-stykke nr. ${tees} regnet fra start` : "";
}

/** Punktene med koordinater på tegningen, og hvor langt modellen er fra dem. Uten et helt punkt finnes det ikke noe utgangspunkt. */
export function controlPoints(components, endpoints) {
  const num = (v) => (v === null || v === undefined || v === "" ? NaN : Number(String(v).replace(/\s/g, "")));
  // [FASE 6-FIKS] Står det en støtte eller gjennomføring på røret, er det delt i to. Enden er da enden av siste stykke.
  const byId = new Map(components.map((c) => [String(c.id), c]));
  const pipeOf = (c) => { let p = byId.get(String(c.connects_from)); for (let n = 0; isMark(p) && n < components.length; n++) p = byId.get(String(p.connects_from)); return p; };
  const lastPiece = (c) => { let at = c; for (let n = 0; n < components.length; n++) { const next = components.find((x) => x._splitFrom_mm && x !== at && pipeOf(x) === at); if (!next) break; at = next; } return at; };
  const known = (Array.isArray(endpoints) ? endpoints : []).flatMap((e) => {
    const own = components.find((x) => String(x.id) === String(e?.component_id)), c = own?.component === "Pipe" && e.at !== "start" ? lastPiece(own) : own;
    const real = [num(e?.east), num(e?.north), num(e?.el)];
    if (!c || !Number.isFinite(c.start_x) || !real.some((v) => Number.isFinite(v))) return [];
    const s = e.at === "start" ? "start" : "end";
    const vec = getVector(c.direction) || [0, 0, 0], inner = s === "end" ? c._innerFlange_mm || 0 : 0;
    return [{ c, s, real, model: [c[`${s}_x`], c[`${s}_y`], c[`${s}_z`]].map((v, i) => v + vec[i] * inner) }];
  });
  // Bare høyden kan være oppgitt, f.eks. ved et bend. Utgangspunktet må ha alle tre.
  const full = (k) => k.real.every((v) => Number.isFinite(v));
  const ref = known.find(full);
  const offset = ({ real, model }) => real.map((v, i) => Math.round(v - ref.real[i] - (model[i] - ref.model[i])));
  return { known, ref, full, offset };
}

/** Koordinatene på tegningen er en uavhengig kontroll av alle målene. Avvik varsles, ingenting flyttes. */
export function checkEndpoints(components, endpoints) {
  const { known, ref, full, offset } = controlPoints(components, endpoints);
  const rest = ref ? known.filter((k) => k !== ref) : [];
  const hints = [];
  const path = pathFinder(components);
  const checks = rest.map((k) => {
    // [FASE 5-FIKS] Regnes fra forrige punkt på ruten, så samme feil ikke meldes på nytt for hvert punkt etter den.
    const route = path(k.c), off = offset(k);
    const place = (p) => route.indexOf(p.c) * 2 + (p.s === "end" ? 1 : 0);
    const wrong = off.flatMap((v, i) => {
      if (!(Math.abs(v) > TOLERANCE_MM)) return [];
      const before = known.filter((p) => p !== k && route.includes(p.c) && place(p) < place(k) && Number.isFinite(p.real[i])).sort((a, b) => place(b) - place(a))[0];
      const by = v - (before ? offset(before)[i] : 0);
      if (Math.abs(by) <= TOLERANCE_MM) return [];
      const read = route.slice(before ? route.indexOf(before.c) + (before.s === "end" ? 1 : 0) : 0, route.indexOf(k.c) + (k.s === "end" ? 1 : 0))
        .filter((c) => Number(c.length_mm) > 0 && Math.abs([c.end_x - c.start_x, c.end_y - c.start_y, c.end_z - c.start_z][i]) > 1).map((c) => Math.round(c.length_mm));
      return [[by, [["øst", "vest"], ["nord", "sør"], ["opp", "ned"]][i], read]];
    });
    return { c: k.c, wrong, ok: full(k) && off.every((v) => Math.abs(v) <= TOLERANCE_MM) };
  });
  const good = [ref?.c, ...checks.filter((x) => x.ok).map((x) => x.c)];
  const readList = (wrong) => wrong.filter(([, , r]) => r.length).map(([, n, r]) => `${n.join("–")} ${r.slice(-8).join(", ")}`).join("; ");
  // [FASE 6-FIKS] Er flere ender like mye feil, er det samme feil. Da er én melding nok.
  const alike = (a, b) => a.length > 0 && a.length === b.length && a.every(([v, n], i) => n.join() === b[i][1].join() && Math.abs(v - b[i][0]) <= 5);
  const notes = checks.flatMap(({ c, wrong }, at) => {
    const first = checks.findIndex((x) => alike(x.wrong, wrong));
    const more = wrong.length ? checks.filter((x, i) => i > at && alike(wrong, x.wrong)).length : 0;
    const where = wrong.length ? locate(path, c, good, ref.c) : "", lengths = readList(wrong);
    if (wrong.length) hints.push(`Enden ved del ${c.id} (${c.component} ${c.size_dn_nps}) stemmer ikke med koordinatene i retning ${wrong.map(([, n]) => n.join("–")).join(" og ")}. ${where ? `Feilen ligger trolig ${where}, for endene før det stemmer. ` : ""}Se på alle mål i den retningen fram til enden.${lengths ? ` Lest på strekket: ${lengths}. Er det flere tall langs det samme røret, også små, eller står et av dem på feil side av et hjørne?` : ""}`);
    return wrong.length && first === at ? [`Enden ved ${c.component} ${c.size_dn_nps}${more ? ` og ${more === 1 ? "en ende" : `${more} ender`} til` : ""} skal ligge ${wrong.map(([v, n]) => `${Math.abs(v)} mm lenger ${v > 0 ? n[0] : n[1]}`).join(" og ")} ifølge koordinatene på tegningen. Et mål eller et fall mangler, eller er lest feil.${where ? ` Se på målene ${where}.` : ""}${lengths ? ` Lest på strekket: ${lengths}.` : ""}`] : [];
  });
  return { checked: rest.length, notes, hints };
}

const AXES = ["x", "y", "z"];
const NO_BRANCH = "Ingenting er tegnet på grenen til T-stykket", STACKED = "Står på samme punkt som en annen avgreining", ANGLE = "Retningen inn og ut gir", CUT = "Lengden passer ikke med noen kapplengde i materiallisten", JOINT = "Flere flensskjøter enn pakninger i materiallisten";
const STRUCTURE = [NO_BRANCH, STACKED, ANGLE, CUT, JOINT];
const withoutStructureFlags = (c) => {
  const own = (r) => STRUCTURE.some((s) => r.includes(s));
  if (!c._reviewReasons?.some(own)) return c;
  const reasons = c._reviewReasons.filter((r) => !own(r));
  return { ...c, _reviewReasons: reasons, _needsReview: reasons.length > 0 };
};

/** [FASE 5-FIKS] Feil som koordinatene ikke avslører: T-stykker uten gren, og avgreininger på samme punkt. */
export function checkStructure(components, rows = []) {
  const byId = new Map(components.map((c) => [String(c.id), c]));
  const children = new Map();
  components.forEach((c) => { const p = String(resolveParent(c.connects_from, byId) ?? ""); children.set(p, [...(children.get(p) || []), c]); });
  const reasons = new Map(), notes = [], hints = [];
  const name = (c) => `del ${c.id} (${c.component} ${c.size_dn_nps})`;

  const isBranched = (c) => (children.get(String(c.id)) || []).some((k) => /^BRANCH:/.test(String(k.connects_from)) || (getVector(k.direction) && dirOf(k) !== dirOf(c)));
  const open = components.filter((c) => c.component === "Tee" && !isBranched(c));
  open.forEach((c) => { reasons.set(c, NO_BRANCH); hints.push(`Grenen ut fra ${name(c)} mangler. Følg den helt ut og les målet.`); });
  if (open.length) notes.push(`${open.length} T-stykke${open.length === 1 ? "" : "r"} mangler gren i modellen.`);

  const points = components.filter((c) => ["Tee", "Weldlet"].includes(c.component) && Number.isFinite(c.start_x));
  let pairs = 0;
  points.forEach((a, i) => points.slice(i + 1).forEach((b) => {
    if (["x", "y", "z"].some((k) => Math.abs(a[`start_${k}`] - b[`start_${k}`]) > 1)) return;
    if (a.component === "Weldlet" && b.component === "Weldlet" && dirOf(a) !== dirOf(b)) return;
    pairs++;
    [a, b].forEach((c) => reasons.set(c, [reasons.get(c), STACKED].filter(Boolean).join(". ")));
    hints.push(`Avgreiningene ${name(a)} og ${name(b)} står på samme punkt. Det finnes et eget mål langs røret fram til hver av dem.`);
  }));
  if (pairs) notes.push(`${pairs} ${pairs === 1 ? "sted" : "steder"} står to avgreininger oppå hverandre, så minst én er feil plassert.`);

  // [FASE 6-FIKS] Hver flensskjøt har en pakning i listen. Er det flere skjøter, sitter en flens feil.
  const joints = flangeJoints(components);
  listedGaskets(rows).forEach((listed, dn) => {
    const own = joints.filter((j) => j.dn === dn);
    if (listed === null || own.length <= listed) return;
    own.flatMap((j) => [j.p, j.c]).filter((c) => c.component === "Flange").forEach((c) => reasons.set(c, [...new Set([reasons.get(c), JOINT].filter(Boolean))].join(". ")));
    notes.push(`Modellen har ${own.length} flensskjøter i DN${dn}, men materiallisten har ${listed === 1 ? "en pakning" : `${listed} pakninger`}. Se om flensene sitter på riktig del.`);
    hints.push(`Flensene i DN${dn} (${own.map((j) => `mellom del ${j.p.id} og del ${j.c.id}`).join(", ")}) gir flere flensskjøter enn det finnes pakninger i materiallisten. Se på tegningen hvilken del hver flens faktisk sitter på. En ventil med sveiseender (BE, BW, SW) har ingen flenser.`);
  });

  // [FASE 5-FIKS] Et bend er 45 eller 90 grader. Gir retningene noe annet, er en av dem lest feil.
  const run = (c) => { const v = AXES.map((a) => c[`end_${a}`] - c[`start_${a}`]), n = Math.hypot(...v); return n > 1 ? v.map((x) => x / n) : null; };
  const passes = (c) => ["Support", "DeckPenetration", "Flange", "Weldlet", "Instrument"].includes(c.component);
  const into = (c) => { for (let x = byId.get(String(resolveParent(c.connects_from, byId) ?? "")), n = 0; x && n < components.length; x = byId.get(String(resolveParent(x.connects_from, byId) ?? "")), n++) { const v = run(x); if (v) return v; if (!passes(x)) return null; } return null; };
  const outOf = (c, n = 0) => { for (const k of children.get(String(c.id)) || []) { const v = run(k) || (passes(k) && n < components.length ? outOf(k, n + 1) : null); if (v) return v; } return null; };
  const angles = components.filter((c) => c.component === "Bend").map((c) => {
    const a = into(c), b = outOf(c);
    return { c, deg: a && b ? Math.round((Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI) : null };
  });
  const near = (deg, to) => deg !== null && Math.abs(deg - to) <= 5;
  const odd = angles.filter(({ deg }) => deg !== null && !near(deg, 45) && !near(deg, 90));
  odd.forEach(({ c, deg }) => {
    reasons.set(c, [reasons.get(c), `${ANGLE} ${deg}°, men et bend er 45° eller 90°`].filter(Boolean).join(". "));
    hints.push(`Ved ${name(c)} gir retningene ${deg}°. Et bend er 45° eller 90°. Er røret før eller etter skrått, sjekk "skew" mot nordpilen: hvilke to retninger har sidene av det skraverte feltet?`);
  });
  if (odd.length) notes.push(`${odd.length} bend har en retning som ikke er mulig. Se radene merket i tabellen.`);
  const listed = rows.filter((r) => /\bELB(?:OW)?\.?\s*45|\b45\s*(?:°|DEG)/i.test(r.description || "")).reduce((n, r) => n + (Number(r.quantity) || 0), 0);
  const drawn = angles.filter(({ deg }) => near(deg, 45)).length;
  if (listed && !odd.length && angles.every(({ deg }) => deg !== null) && drawn !== listed) {
    notes.push(`Modellen har ${drawn} bend på 45°, men materiallisten har ${listed}.`);
    hints.push(`Materiallisten har ${listed} bend på 45°, men retningene dine gir ${drawn}. Sjekk "skew" på de skrå rørene.`);
  }
  return { notes, hints, oddBends: odd.map(({ c }) => String(c.id)), components: components.map((c) => (reasons.has(c) ? flag(c, reasons.get(c)) : c)) };
}

/** [FASE 6-FIKS] 6o: Rørene som ligger mellom to punkter med koordinater i rørets egen retning. Bare de er bekreftet av at endene stemmer. */
function provenPipes(components, endpoints) {
  const { known, ref } = controlPoints(components, endpoints), path = pathFinder(components), proven = new Set();
  if (!ref) return proven;
  const routes = known.map((k) => { const r = path(k.c); return { k, on: new Set(k.s === "end" ? r : r.slice(0, -1)), root: r[0] }; });
  components.filter((c) => c.component === "Pipe").forEach((c) => {
    const axes = AXES.flatMap((a, i) => (Math.abs(c[`end_${a}`] - c[`start_${a}`]) > 1 ? [i] : []));
    if (axes.length && axes.every((i) => { const at = routes.filter(({ k, root }) => Number.isFinite(k.real[i]) && root === path(c)[0]); return at.some((r) => r.on.has(c)) && at.some((r) => !r.on.has(c)); })) proven.add(String(c.id));
  });
  return proven;
}

/** Kapplengdene mot modellen, uten strekk som koordinatene har bekreftet. */
export function cutFindings(components, endpoints, rows) {
  const proof = checkEndpoints(components, endpoints), found = checkCuts(components, rows);
  const proven = proof.checked && !proof.notes.length ? provenPipes(components, endpoints) : new Set();
  return { ...found, bad: found.bad.filter((r) => !(r.allowance && r.pipes.every((p) => proven.has(String(p.id))))) };
}

export const cutHints = ({ trusted, bad, left }) => [
  ...(trusted ? bad.map((r) => `Strekket med del ${r.pipes.map((p) => p.id).join(", ")} er ${Math.round(r.length)} mm, og det passer ikke med noen kapplengde i materiallisten. Les målene på det på nytt.`) : []),
  ...left.map((p) => `Materiallisten har et rør DN${p.dn} på ${p.mm} mm som ikke finnes i ruten din. Et rør eller et mål kan være hoppet over.`),
];

/** Alle meldinger om målene i en AI-lest rute, regnet ut fra delene slik de står nå. */
export function routeNotes(all, endpoints, rows = []) {
  const checked = checkStructure(all.map(withoutStructureFlags), rows), structure = checked.notes;
  // [FASE 6-FIKS] Strekkene mot kapplengdene. Regnes på nytt når en lengde rettes.
  const cuts = cutFindings(checked.components, endpoints, rows), ids = (runs) => new Set(cuts.trusted ? runs.flatMap((r) => r.pipes.map((p) => String(p.id))) : []);
  const good = ids(cuts.good), bad = ids(cuts.bad);
  const components = checked.components.map(({ _cutOk: _c, ...c }) => (bad.has(String(c.id)) && !c._approved ? flag(c, CUT) : good.has(String(c.id)) ? { ...c, _cutOk: true } : c));
  const ends = checkEndpoints(components, endpoints);
  const count = (test) => components.filter((c) => !c._approved && test(c)).length; // [FASE 6-FIKS] kontrollert av mennesket teller ikke
  const legs = count((c) => c._missingLeg), guessed = count((c) => c._estimatedLength);
  const computed = count((c) => c._lengthSource === "coordinates" && c.component === "Pipe"), flanges = count((c) => c._lengthSource === "coordinates" && c.component === "Flange"), turned = count((c) => c._computedSkew);
  const loose = count((c) => c._unplaced && c.component === "Support"), decks = count((c) => c._unplaced && c.component === "DeckPenetration");
  const blank = count((c) => c.component === "Pipe" && !(Number(c.length_mm) > 0));
  return { components, notes: [
    ...ends.notes,
    ...(legs ? [`${legs === 1 ? "Et mål" : `${legs} mål`} fra hjørnet av et bend til neste del mangler. Se radene merket i tabellen.`] : []),
    ...(computed ? [`${computed} rørlengde${computed === 1 ? "" : "r"} er regnet ut fra koordinatene på tegningen, fordi målet ikke ble lest. Se radene merket i tabellen.`] : []),
    ...(flanges ? ["Lengden på en flens er regnet ut fra koordinatene på tegningen, fordi målet ikke ble lest. Se raden merket i tabellen."] : []),
    ...(turned ? [`${turned} skrå rør har fått retningen regnet ut fra koordinatene. Se radene merket i tabellen.`] : []),
    ...(blank ? [`${blank} rør mangler mål og er ikke tegnet, så delene etter ${blank === 1 ? "det" : "dem"} står for tett. Skriv inn lengden i tabellen.`] : []),
    ...structure,
    ...(bad.size ? [`${cuts.bad.length} ${cuts.bad.length === 1 ? "rett strekk" : "rette strekk"} passer ikke med kapplengdene i materiallisten: ${cuts.bad.map((r) => Math.round(r.length)).join(", ")} mm fra hjørne til hjørne. ${cuts.matched} av ${cuts.total} passer.`] : []),
    ...(cuts.left.length ? [`${cuts.left.length === 1 ? "Et rør" : `${cuts.left.length} rør`} i materiallisten finnes ikke igjen i modellen: ${cuts.left.map((p) => `DN${p.dn}, ${p.mm} mm`).join("; ")}. Et mål kan være hoppet over, eller røret hører til en støtte.`] : []),
    ...(loose ? [`${loose} ${loose === 1 ? "støtte mangler" : "støtter mangler"} mål, så plasseringen er usikker. Rørene påvirkes ikke.`] : []),
    ...(decks ? [`${decks} ${decks === 1 ? "gjennomføring mangler" : "gjennomføringer mangler"} mål, så plasseringen er usikker. Rørene påvirkes ikke.`] : []),
    ...(guessed ? [`${guessed} ${guessed === 1 ? "del mangler" : "deler mangler"} lest mål og har standardlengde. Se radene merket i tabellen.`] : []),
    ...(ends.checked ? [] : ["Målene er ikke kontrollert mot koordinater. AI fant dem ikke på tegningen."]),
  ] };
}

const MOVABLE = new Set(["Pipe", "Valve", "Reducer", "Nipple", ...THIN]);
const shift = (c, by, keys) => ({ ...c, ...Object.fromEntries(keys.flatMap((k) => AXES.map((a, i) => [`${k}_${a}`, Math.round((Number(c[`${k}_${a}`]) + by[i]) * 1000) / 1000]))) });
export const move = (c, by) => {
  const point = (p) => (Array.isArray(p) ? p.map((v, i) => v + by[i]) : p && Number.isFinite(p.x) ? { ...p, x: p.x + by[0], y: p.y + by[1], z: p.z + by[2] } : p);
  return { ...shift(c, by, ["start", "end"]), ...(c.centre ? { centre: point(c.centre) } : {}), ...(c.branch_points ? { branch_points: c.branch_points.map(point) } : {}) };
};

/** [FASE 5-FIKS] Mennesket rettet en lengde i tabellen: enden av delen og alt etter den flyttes like mye. */
export function applyLengthEdits(before, after) {
  const old = new Map(before.map((c) => [String(c.id), c]));
  let out = after;
  after.forEach((row) => {
    const was = old.get(String(row.id));
    const from = Number(was?.length_mm) || 0, to = Number(String(row.length_mm ?? "").replace(",", "."));
    if (!was || row.id === undefined || !MOVABLE.has(row.component) || !(to > 0) || to === from) return;
    if (["start", "end"].some((k) => AXES.some((a) => Number(row[`${k}_${a}`]) !== Number(was[`${k}_${a}`])))) return;
    const run = AXES.map((a) => was[`end_${a}`] - was[`start_${a}`]), size = Math.hypot(...run);
    const vec = size > 0 ? run.map((v) => v / size) : getVector(row.direction);
    if (!vec) return;
    const by = vec.map((v) => v * (to - from));
    const byId = new Map(out.map((c) => [String(c.id), c]));
    const later = new Set([String(row.id)]);
    for (let grown = true; grown;) {
      grown = false;
      out.forEach((c) => { const id = String(c.id); if (!later.has(id) && later.has(String(resolveParent(c.connects_from, byId) ?? ""))) { later.add(id); grown = true; } });
    }
    out = out.map((c) => {
      if (String(c.id) !== String(row.id)) return later.has(String(c.id)) ? move(c, by) : c;
      const reasons = (c._reviewReasons || []).filter((r) => !/lengde|mål/i.test(r));
      const { _estimatedLength: _e, _missingLeg: _m, _needsLengthReview: _n, _suspiciousLength: _s, _missingLength: _g, ...rest } = shift(c, by, ["end"]);
      return { ...rest, length_mm: to, dimension_text: null, _lengthSource: "manual", _reviewReasons: reasons, _needsReview: reasons.length > 0 };
    });
  });
  return out;
}

/** Klemme og nav tegnes med flenssymbol. De er i materiallisten, bare under et annet navn. */
export function withoutJoints(extraIssues, rows) {
  const joints = new Map();
  rows.filter((r) => /^(kobling|hub|blindnav)$/i.test(r.component || "")).forEach((r) => {
    const k = canonicalSizeKey(r.size_dn_nps);
    joints.set(k, (joints.get(k) || 0) + (Number(r.quantity) || 1));
  });
  return extraIssues.filter((i) => i.component !== "DeckPenetration").flatMap((i) => { // [FASE 6-FIKS] gjennomføringer står aldri i listen
    const left = i.component === "Flange" ? i.extra - (joints.get(i.size) || 0) : i.extra;
    return left > 0 ? [{ ...i, extra: left }] : [];
  });
}
