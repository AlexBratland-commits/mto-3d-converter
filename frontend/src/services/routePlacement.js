import { checkCuts } from "./cutCheck.js";
import { carryAlong } from "./marks.js"; // [FASE 10-FIKS]
import { equalFlange, flangeJoints, listedGaskets } from "./flanges.js";
import { estimateComponentLength, getVector, largestDN, normalizeDirKey, parseBendParts, resolveParent } from "./geometryEngine.js";
import { placeMark } from "./marks.js";
import { canonicalSizeKey } from "./parseUtils.js";

/* [FASE 5-FIKS] Plasserer AI-ruten med målene som er lest fra tegningen. */
const THIN = new Set(["Flange", "Spectacle Blind", "Drip Ring"]);
const IN_LINE = new Set(["Valve", "Reducer", "Nipple", ...THIN]);
// [FASE 6-FIKS] 6u: disse har aldri egen lengde langs røret. Alt annet som er målt, tar plass.
const NO_LENGTH = new Set(["Support", "DeckPenetration", "Weldlet", "Bend", "Instrument"]);
export const TOLERANCE_MM = 30; // pakninger og avrunding
const SMALL_MM = 8; // [FASE 8-FIKS] 8b: herfra og opp til toleransen er det et åpent punkt
const dirOf = (c) => String(c.direction || "").trim().toUpperCase();
const isMark = (c) => ["Support", "DeckPenetration"].includes(c?.component); // [FASE 6-FIKS] gjennomføringer måles som støtter
export const isRead = (c) => ["AI_vision", "coordinates", "MTO"].includes(c._lengthSource) && Number(c.length_mm) > 0;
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
  const hostOf = (c) => { let p = byId.get(String(c.connects_from).replace("BRANCH:", "")); for (let n = 0; isMark(p) && n < source.length; n++) p = byId.get(String(p.connects_from).replace("BRANCH:", "")); return p?.component === "Pipe" ? p : null; };
  // [FASE 10-FIKS] 10f: røret merket står på, og målet fra starten av det. Kjeden kan gå forbi et T-stykke.
  const spot = (c, seen = new Set()) => {
    const own = Number(c.offset_mm), from = byId.get(String(c.offset_from ?? "")), host = hostOf(c);
    if (!(own > 0) || seen.has(c)) return null;
    if (!isMark(from)) return { pipe: host, mm: own };
    const before = spot(from, seen.add(c));
    if (!before) return null;
    const mm = before.mm + own, to = before.pipe && carryAlong(source, before.pipe, mm);
    if (!before.pipe || (!to && host === before.pipe)) return { pipe: host, mm };
    return to && [to.pipe, before.pipe, hostOf(from)].includes(host) ? to : null;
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
  const spots = new Map(source.filter((c) => isMark(c) && !(Number(c.offset_end_mm) > 0)).map((c) => [String(c.id), spot(c)]));
  const moved = (c) => { const s = spots.get(String(c.id)); return s?.pipe && s.pipe !== hostOf(c) ? String(s.pipe.id) : null; };
  // Det som hang på et merke som flyttes til neste rør, henger på det merket sto på.
  const onto = (c) => { let ref = c.connects_from; for (let n = 0; n < source.length; n++) { const p = byId.get(String(ref)); if (!isMark(p) || !moved(p)) break; ref = p.connects_from; } return ref; };
  const items = source.map((c) => withSkew(isMark(c) ? { ...c, connects_from: moved(c) || onto(c), offset_mm: Number(c.offset_end_mm) > 0 ? fromStart(c) : spots.get(String(c.id))?.mm ?? null, offset_from: null, offset_end_mm: null } : onto(c) === c.connects_from ? c : { ...c, connects_from: onto(c) }));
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
    else if (!NO_LENGTH.has(c.component) && isRead(c)) advance.set(id, Number(c.length_mm));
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
    const std = c._standard, size = std?.mm ?? estimateComponentLength(c.component, largestDN(c.size_dn_nps)); // [FASE 6-FIKS] 6t
    const told = (x) => (c._reducerSplit_mm ? flag(x, `Målet gjelder overgang og flens sammen. Overgangen er satt til ${c._reducerSplit_mm} mm etter ASME B16.9, og flensen er resten`) : x);
    // [FASE 6-FIKS] Like flenser på tegningen er lest. Da er lengden kjent, og røret ved siden av gir plass.
    const equal = c._flange_mm || equalFlange(items, c, isRead), near = [search(c, only), search(c, up)].filter((h) => h && advance.get(h) - equal >= 1);
    const pipeHost = equal && (near.find((h) => byId.get(h).component === "Pipe") || near.find((h) => byId.get(h).component !== "Valve"));
    if (pipeHost) {
      advance.set(id, equal);
      advance.set(pipeHost, advance.get(pipeHost) - equal);
      if (pipeHost === search(c, up)) byId.get(pipeHost)._innerFlange_mm = (byId.get(pipeHost)._innerFlange_mm || 0) + equal;
      byId.set(id, { ...told(c), length_mm: equal, _lengthSource: "equal_flange", _flangeHost: pipeHost });
      return;
    }
    if (equal && c.component === "Flange") { advance.set(id, equal); byId.set(id, { ...told(c), length_mm: equal, _lengthSource: "equal_flange" }); return; }
    // [FASE 6-FIKS] 6t: finnes ikke målet i tabellen, er lengden ukjent. Den skal ikke regnes om fra en annen størrelse.
    if (size === null) {
      // Ligger den inne i målet til naboen, stemmer totalen likevel.
      const inner = THIN.has(c.component) && byId.get(parentOf(c))?.component !== "Bend" && (search(c, up) || search(c, only));
      byId.set(id, { ...flag(c, "Lengden er ikke lest, og det finnes ikke standardmål for denne størrelsen. Delen har ingen lengde i modellen"), length_mm: null, ...(inner ? {} : { _estimatedLength: true }) });
      return;
    }
    advance.set(id, size);
    byId.set(id, { ...c, length_mm: size, _lengthSource: "ASME_estimate" });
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
        // [FASE 6-FIKS] 6t: målet for riktig klasse meldes samlet. Et anslag uten klasse meldes på raden.
        const own = { ...byId.get(id), _flangeHost: host };
        byId.set(id, std && !std.more ? { ...own, _fromStandard: true } : flag(own, std ? `Flensen er satt til standardmålet ${size} mm (B16.5 CL${std.cls}). Høyden på tetningsflaten kommer i tillegg` : `Lengden på delen er ikke lest. Modellen bruker et anslag på ${size} mm. Totalmålet er riktig, men skillet mot naboen er usikkert`));
        return;
      }
    }
    // [FASE 6-FIKS] Blindflensen ytterst har sjelden mål på tegningen. Den flytter ingenting, så AI trenger ikke se på nytt.
    if (c.component === "Flange" && !children.get(id).length && byId.get(parentOf(c))?.component === "Flange") { byId.set(id, flag(byId.get(id), `Tykkelsen på den ytterste flensen er ikke oppgitt. Modellen viser ${size} mm`)); return; }
    byId.set(id, { ...flag(byId.get(id), `Lengden er ikke lest fra tegningen. Modellen bruker standardmålet ${size} mm`), _estimatedLength: true });
  });

  // [FASE 5-FIKS] En støtte rett på et rør uten eget mål havner på enden av røret. Det er ikke lest.
  // [FASE 6-FIKS] Står merket mellom to målte rør i samme retning, er det plassert av målene. Et kort stykke er en sveiseåpning.
  // Et rør AI har lest, har kilden AI_vision eller ingen. Utregnede mål har egen kilde og teller ikke.
  const measured = (c, dir) => c?.component === "Pipe" && [undefined, null, "AI_vision"].includes(c._lengthSource) && Number(c.length_mm) > 10 && c.direction === dir;
  items.forEach((s) => {
    if (!isMark(s)) return;
    const direct = byId.get(parentOf(s));
    let host = direct;
    for (let n = 0; isMark(host) && n < items.length; n++) host = byId.get(parentOf(host));
    if (Number(s.offset_mm) > 0) {
      // [FASE 6-FIKS] 6z: et skrått rør deles ikke ved støtten, så den står i enden til den er plassert for hånd.
      if (host?._skew && !s._measured) byId.set(String(s.id), { ...flag(byId.get(String(s.id)), `${s.component === "Support" ? "Støtten" : "Gjennomføringen"} står ${Math.round(s.offset_mm)} mm ut på et skrått rør. Plassen må settes for hånd`), _unplaced: true });
      return;
    }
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
      let vec = c._noDirection ? [0, 0, 0] : getVector(c.direction) || getVector(dir) || [0, 0, 0]; // [FASE 6-FIKS] 6u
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
  const residual = Math.max(0, ...rest.flatMap((k) => offset(k).filter(Number.isFinite).map(Math.abs)).filter((v) => v <= TOLERANCE_MM)); // [FASE 6-FIKS] 6z
  const notes = checks.flatMap(({ c, wrong }, at) => {
    const first = checks.findIndex((x) => alike(x.wrong, wrong));
    const more = wrong.length ? checks.filter((x, i) => i > at && alike(wrong, x.wrong)).length : 0;
    const where = wrong.length ? locate(path, c, good, ref.c) : "", lengths = readList(wrong);
    if (wrong.length) hints.push(`Enden ved del ${c.id} (${c.component} ${c.size_dn_nps}) stemmer ikke med koordinatene i retning ${wrong.map(([, n]) => n.join("–")).join(" og ")}. ${where ? `Feilen ligger trolig ${where}, for endene før det stemmer. ` : ""}Se på alle mål i den retningen fram til enden.${lengths ? ` Lest på strekket: ${lengths}. Er det flere tall langs det samme røret, også små, eller står et av dem på feil side av et hjørne?` : ""}`);
    return wrong.length && first === at ? [`Enden ved ${c.component} ${c.size_dn_nps}${more ? ` og ${more === 1 ? "en ende" : `${more} ender`} til` : ""} skal ligge ${wrong.map(([v, n]) => `${Math.abs(v)} mm lenger ${v > 0 ? n[0] : n[1]}`).join(" og ")} ifølge koordinatene på tegningen. Et mål eller et fall mangler, eller er lest feil.${where ? ` Se på målene ${where}.` : ""}${lengths ? ` Lest på strekket: ${lengths}.` : ""}`] : [];
  });
  return { checked: rest.length, notes, hints, residual };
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

  // [FASE 6-FIKS] 6u: to startpunkter er to løp uten kjent avstand. AI får spørsmålet, koden kobler dem ikke.
  const roots = components.filter((c) => !isMark(c) && !byId.has(String(resolveParent(c.connects_from, byId) ?? "")));
  if (roots.length > 1) hints.push(`Ruten har ${roots.length} starter: ${roots.map(name).join(", ")}. Bare én del kan ha "connects_from": "START". Følg tegningen og finn hvilken del de andre henger på.`);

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
export function provenPipes(components, endpoints) {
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
  const open = (r) => !r.pipes.every((p) => proven.has(String(p.id)));
  return { ...found, bad: found.bad.filter((r) => !r.allowance || open(r)), extra: found.extra.filter(open) };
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
  // [FASE 6-FIKS] 6t, 6y: det som er satt etter standard, og det kapplengdene ikke kunne bekrefte.
  const standard = components.filter((c) => c._fromStandard), over = cuts.trusted ? cuts.over : [], extra = cuts.trusted ? cuts.extra : [];
  const list = (runs) => [...new Set(runs.map((r) => `DN${r.dn} ${Math.round(r.cut)} mm`))].join(", ");
  const info = [
    ...(standard.length ? [`${standard.length} ${standard.length === 1 ? "flens har" : "flenser har"} lengde fra standarden (ASME B16.5), fordi målet ikke er lest: ${[...new Set(standard.map((c) => `${c.size_dn_nps} CL${c._standard.cls} ${c.length_mm} mm`))].join(", ")}. Totalmålet påvirkes ikke.`] : []),
    ...(ends.residual > 5 && ends.residual < SMALL_MM ? [`Største avvik mot koordinatene på tegningen er ${ends.residual} mm. Grensen for varsel er ${TOLERANCE_MM} mm.`] : []),
    ...(cuts.weak ? [`Bare ${cuts.matched} av ${cuts.total} rette strekk passer med kapplengdene i materiallisten. Listen kunne derfor ikke brukes til å kontrollere målene.`] : []),
  ];
  const blank = count((c) => c.component === "Pipe" && !(Number(c.length_mm) > 0));
  return { components, info, notes: [
    ...ends.notes,
    ...(ends.residual >= SMALL_MM ? [`En ende ligger ${ends.residual} mm unna koordinatene på tegningen. Det kan være pakninger og sveiseåpninger, men også et feillest siffer.`] : []), // [FASE 8-FIKS] 8b
    ...(over.length ? [`Modellen har flere like rør enn materiallisten: ${over.length} strekk deler på for få kapplengder (${list(over)}). Et rør kan være lest to ganger.`] : []),
    ...(extra.length ? [`${extra.length} rette strekk passer bare med kapplengdene når det legges til 50–200 mm (${list(extra)}). Det er vanlig ved feltsveis, men kan også være et feillest mål.`] : []),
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

const shift = (c, by, keys) => ({ ...c, ...Object.fromEntries(keys.flatMap((k) => AXES.map((a, i) => [`${k}_${a}`, Math.round((Number(c[`${k}_${a}`]) + by[i]) * 1000) / 1000]))) });
export const move = (c, by) => {
  const point = (p) => (Array.isArray(p) ? p.map((v, i) => v + by[i]) : p && Number.isFinite(p.x) ? { ...p, x: p.x + by[0], y: p.y + by[1], z: p.z + by[2] } : p);
  return { ...shift(c, by, ["start", "end"]), ...(c.centre ? { centre: point(c.centre) } : {}), ...(c.branch_points ? { branch_points: c.branch_points.map(point) } : {}) };
};

const numberIn = (v) => Number(String(v ?? "").replace(/\s/g, "").replace(",", ".") || NaN);
const spanOf = (c) => AXES.map((a) => Number(c[`end_${a}`]) - Number(c[`start_${a}`]));
const at = (c, k) => AXES.map((a) => Number(c[`${k}_${a}`]));
const apart = (p, q) => Math.hypot(...p.map((v, i) => v - q[i]));
const setPoint = (c, k, p) => ({ ...c, ...Object.fromEntries(AXES.map((a, i) => [`${k}_${a}`, Math.round(p[i] * 1000) / 1000])) });
const measuredByHand = (c, mm) => {
  const { _estimatedLength: _e, _missingLeg: _m, _needsLengthReview: _n, _suspiciousLength: _s, _unwritten: _w, _onDrawing: _o, _missingLength: _g, _fromStandard: _f, ...rest } = c;
  const reasons = (c._reviewReasons || []).filter((r) => !/lengde|mål/i.test(r));
  return { ...rest, length_mm: mm, dimension_text: null, _lengthSource: "manual", _reviewReasons: reasons, _needsReview: reasons.length > 0 };
};

/** [FASE 6-FIKS] 6s: En rad mennesket har lagt til får plass fra lengden, retningen og delen den henger på. */
function placeNewRow(row, all) {
  const a = at(row, "start"), span = Math.hypot(...spanOf(row)), to = numberIn(row.length_mm), { _isNew: _w, ...own } = row;
  if (!a.every(Number.isFinite)) return own;
  const touching = all.find((c) => c !== row && Number.isFinite(Number(c.end_x)) && apart(at(c, "end"), a) <= 1);
  const linked = all.find((c) => c !== row && String(c.id) === String(own.connects_from));
  const c = touching && !(linked && apart(at(linked, "end"), a) <= 1) ? { ...own, connects_from: String(touching.id) } : own;
  if (NO_LENGTH.has(c.component)) return { ...setPoint(c, "end", a), length_mm: null };
  if (span > 0.5) return to > 0 && Math.abs(to - span) > 1 ? flag({ ...c, length_mm: Math.round(span * 10) / 10 }, `Lengden ${to} mm og koordinatene i raden stemmer ikke`) : measuredByHand(c, Math.round(span * 10) / 10);
  const vec = getVector(c.direction);
  if (to > 0 && vec) return setPoint(measuredByHand(c, to), "end", a.map((v, i) => v + vec[i] * to));
  return { ...c, ...(to > 0 ? flag(c, "Retningen mangler, så delen er ikke plassert") : {}), _needsLengthReview: true };
}

/** [FASE 5-FIKS] Mennesket rettet tabellen: enden av delen og alt etter den flyttes like mye. [FASE 6-FIKS] 6s */
export function applyLengthEdits(before, after) {
  const old = new Map(before.map((c) => [String(c.id), c]));
  const same = (row, was, k) => AXES.every((a) => Number(row[`${k}_${a}`]) === Number(was[`${k}_${a}`]));
  const typedRows = new Map(after.map((c) => [String(c.id), c]));
  let out = after, moved = false;
  const change = (id, fn) => { out = out.map((c) => (String(c.id) === String(id) ? fn(c) : c)); };
  after.filter((r) => r._isNew).forEach((r) => { change(r.id, (c) => placeNewRow(c, out)); });
  after.forEach((row) => {
    const was = old.get(String(row.id));
    if (!was || row.id === undefined) return;
    const from = Number(was.length_mm) || 0, to = numberIn(row.length_mm);
    const resized = to > 0 && to !== from, run = spanOf(was), size = Math.hypot(...run);
    if (NO_LENGTH.has(row.component) || (row.component === "Tee" && !(size > 0))) {
      if (!same(row, was, "start") && !(size > 0)) change(row.id, (c) => setPoint(c, "end", at(c, "start")));
      if (resized) change(row.id, (c) => flag({ ...c, length_mm: was.length_mm ?? null }, `Lengden ${to} mm ble ikke brukt. ${c.component} er et punkt i modellen, så rett røret ved siden av`));
      return;
    }
    if (!same(row, was, "start") || !same(row, was, "end")) {
      // Koordinatene er skrevet inn. De gjelder, og lengden følger dem.
      const span = Math.round(Math.hypot(...spanOf(row)) * 10) / 10;
      if (Number.isFinite(span)) change(row.id, (c) => (resized && Math.abs(to - span) > 1 ? flag({ ...c, length_mm: span }, `Lengden ${to} mm og koordinatene i raden stemmer ikke`) : { ...measuredByHand(c, span || null) }));
      moved = true;
      if (!Number.isFinite(span) || (resized && Math.abs(to - span) > 1)) return; // motstridende tall flytter ikke resten
      // Det som henger på enden, følger med. Rader mennesket selv har gitt koordinater, blir stående.
      const by = at(row, "end").map((v, i) => v - at(was, "end")[i]), byId = new Map(out.map((c) => [String(c.id), c]));
      const typed = (c) => { const x = old.get(String(c.id)), y = typedRows.get(String(c.id)); return !x || (y && (!same(y, x, "start") || !same(y, x, "end"))); };
      const later = new Set();
      for (let grown = by.some((v) => Math.abs(v) > 0.001); grown;) {
        grown = false;
        out.forEach((c) => {
          const id = String(c.id), p = String(resolveParent(c.connects_from, byId) ?? "");
          if (id === String(row.id) || later.has(id) || typed(c) || !(later.has(p) || (p === String(row.id) && apart(at(c, "start"), at(was, "end")) <= 1))) return;
          later.add(id); grown = true;
        });
      }
      out = out.map((c) => (later.has(String(c.id)) ? move(c, by) : c));
      return;
    }
    const turned = normalizeDirKey(row.direction) !== normalizeDirKey(was.direction) && getVector(row.direction);
    if (!resized && !turned) return;
    const vec = turned || (size > 0 ? run.map((v) => v / size) : getVector(row.direction));
    if (!vec) { change(row.id, (c) => flag(c, "Retningen mangler, så delen er ikke plassert")); return; }
    const by = vec.map((v, i) => v * (size + (resized ? to - from : 0)) - run[i]);
    const byId = new Map(out.map((c) => [String(c.id), c]));
    const parentId = (c) => String(resolveParent(c.connects_from, byId) ?? "");
    moved = true;

    // Flensen ligger inne i målet til naboen. Da flyttes bare skillet mellom dem.
    const host = resized && !turned ? byId.get(String(was._flangeHost ?? "")) : null;
    if (host) {
      const chain = (a, b) => { const list = []; for (let c = byId.get(parentId(a)); c && list.length < out.length; c = byId.get(parentId(c))) { if (c === b) return list; list.push(c); } return null; };
      const self = byId.get(String(row.id)), up = chain(self, host), down = up ? null : chain(host, self);
      if ((up || down) && Math.hypot(...spanOf(host)) - (to - from) >= 1) {
        const between = new Set((up || down).map((c) => String(c.id))), back = by.map((v) => -v);
        out = out.map((c) => {
          const id = String(c.id);
          if (id === String(row.id)) return measuredByHand(shift(c, up ? back : by, [up ? "start" : "end"]), to);
          if (c === host) return { ...shift(c, up ? back : by, [up ? "end" : "start"]), ...(up ? { _innerFlange_mm: (Number(c._innerFlange_mm) || 0) + to - from } : {}) };
          return between.has(id) ? move(c, up ? back : by) : c;
        });
        return;
      }
    }

    // En støtte midt på røret står der den er målt. Bare det som henger på enden flyttes.
    const inside = (c) => isMark(c) && size > 1 && apart(at(c, "start"), at(was, "end")) > 1 && apart(at(c, "start"), at(was, "start")) <= size;
    const later = new Set([String(row.id)]);
    for (let grown = true; grown;) {
      grown = false;
      out.forEach((c) => { const id = String(c.id), p = parentId(c); if (!later.has(id) && later.has(p) && !(p === String(row.id) && inside(c))) { later.add(id); grown = true; } });
    }
    out = out.map((c) => {
      if (String(c.id) !== String(row.id)) {
        if (later.has(String(c.id))) return move(c, by);
        return parentId(c) === String(row.id) && inside(c) && !c._placedFrom ? flag(c, "Røret er rettet. Kontroller plassen på dette punktet") : c;
      }
      const next = shift(c, by, ["end"]);
      return resized ? measuredByHand(next, to) : { ...next, _reviewReasons: (c._reviewReasons || []).filter((r) => !/^Retningen/.test(r)), _needsReview: (c._reviewReasons || []).some((r) => !/^Retningen/.test(r)) };
    });
  });
  // Merker som er plassert for hånd, beholder målet sitt fra den enden de ble målt fra.
  if (moved) out.filter((c) => c._placedFrom).forEach(({ id, _placedFrom: { mm, from } }) => {
    out = placeMark(out, id, mm, from) || out.map((c) => (c.id === id ? { ...flag(c, `Målet ${mm} mm får ikke plass på røret lenger`), _unplaced: true } : c));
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
