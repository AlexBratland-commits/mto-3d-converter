import { getVector, normalizeComponentName, resolveParent } from "./geometryEngine.js";

/* [FASE 6-FIKS] Fase 6j: støtter og gjennomføringer uten mål, og rader mennesket har kontrollert. */
export const isMark = (c) => ["Support", "DeckPenetration"].includes(c?.component);
const AXES = ["x", "y", "z"];
const typeOf = (c) => normalizeComponentName(c?.component);
const bare = (ref) => String(ref ?? "").replace("BRANCH:", "");
const positive = (v) => { const n = Number(String(v ?? "").replace(/\s|mm$/gi, "").replace(",", ".")); return n > 0 ? n : null; }; // «1200 mm» er et tall

/** [FASE 10-FIKS] 10f: følger et mål fra starten av et rør videre langs samme rette linje. Null når veien ikke er sikker. */
export function carryAlong(components, pipe, mm) {
  const isPipe = (c) => typeOf(c) === "Pipe", lengthOf = (c) => Number(c.length_mm) || 0, seen = new Set();
  const through = (c) => isMark({ component: typeOf(c) }) || (["Tee", "Weldlet"].includes(typeOf(c)) && (!lengthOf(c) || c._lengthSource === "ASME_estimate"));
  for (let at = pipe, rest = mm; at && !seen.has(at);) {
    if (!(lengthOf(at) > 0) || at.skew || at._skew) return null;
    if (rest <= lengthOf(at)) return { pipe: at, mm: rest };
    seen.add(at); rest -= lengthOf(at);
    const queue = [at], next = [];
    for (let i = 0; i < queue.length && i <= components.length; i++) components.filter((c) => String(c.connects_from) === String(queue[i].id)).forEach((c) => { if (isPipe(c)) { if (c.direction === at.direction) next.push(c); } else if (through(c)) queue.push(c); });
    if (next.length !== 1) return null;
    [at] = next;
  }
  return null;
}

export const getMarksPrompt = (components, ids) => `Dette er en isometrisk rørtegning. Rørruten er allerede lest:
${JSON.stringify(components.map((c) => ({ id: c.id, connects_from: c.connects_from, component: c.component, size: c.size_dn_nps, direction: c.direction, length_mm: c.length_mm })))}

For disse støttene og gjennomføringene mangler avstanden: ${ids.join(", ")}.
Se BARE etter dem. En støtte har et merke i ramme (S og et nummer, eller PS-…) og ofte en liten tverrstrek på røret. En gjennomføring er et skravert felt på tvers av røret.
Avstanden står på en egen dimensjonslinje, parallelt med røret og ofte innenfor det lange målet. Følg hjelpelinjene i begge ender for å se hva målet går mellom.

For hver av dem:
- "on_pipe": id-en til røret den står på.
- "mm": tallet på målelinjen som ender ved den.
- "from": id-en til delen i den ANDRE enden av den målelinjen. Det kan være bendet, T-stykket eller flensen i enden av røret, eller en annen støtte eller gjennomføring. Går linjen til der ruten starter, skriv "START".
- "at_bend": står støtten rett på et bend, id-en til bendet, ellers null.
Skriv også "order": id-ene til alle støttene og gjennomføringene på hvert rør, i rekkefølgen du møter dem fra starten av røret (enden mot "connects_from") til slutten.
Skriv tallene nøyaktig som de står. ALDRI legg sammen eller regn ut. Ser du ikke målet, sett null. ALDRI gjett.

Returner KUN JSON: {"marks": [{"id": "…", "on_pipe": null, "mm": null, "from": null, "at_bend": null}], "order": [{"on_pipe": "…", "ids": []}]}`;

const STUB_MM = 5; // sveiseåpning, regnes som en del av enden

/** [FASE 6-FIKS] 6q: AI sier hvilken del målet går til. Her avgjøres hvilken ende av røret det er. Uten ett sikkert svar blir merket stående uten mål. */
export function resolveMarks(components, marks, order = []) {
  const list = Array.isArray(marks) ? marks : [];
  if (!list.some((m) => m?.mm !== undefined)) return list;
  const find = (id) => components.find((c) => String(c.id) === bare(id)), length = (p) => Number(p?.length_mm) || 0;
  const passes = (c) => isMark({ component: typeOf(c) }) || (typeOf(c) === "Pipe" && length(c) > 0 && length(c) <= STUB_MM);
  const parent = (c) => (c ? find(c.connects_from) : null), kids = (c) => components.filter((x) => String(x.connects_from) === String(c.id));
  // Alt som ligger i hver ende av røret: korte stykker og merker, og første del etter dem.
  const before = (pipe) => { const out = []; let p = parent(pipe); while (p && !out.includes(p)) { out.push(p); if (!passes(p)) break; p = parent(p); } return { parts: out, root: !p }; };
  const after = (pipe) => { const out = [], queue = kids(pipe); while (queue.length) { const c = queue.shift(); if (out.includes(c)) continue; out.push(c); if (passes(c)) queue.push(...kids(c)); } return out; };
  const pipes = components.filter((c) => typeOf(c) === "Pipe" && length(c) > STUB_MM);
  const sideOf = (pipe, ref) => {
    const b = before(pipe), part = find(ref);
    if (/^(start|c\.?o\.?i\.?)$/i.test(String(ref).trim())) return b.root ? "start" : null;
    if (!part || isMark({ component: typeOf(part) })) return null;
    const first = b.parts.includes(part), last = after(pipe).includes(part);
    return first === last ? null : first ? "start" : "end";
  };
  const placed = new Map();
  for (let round = 0; round <= list.length; round++) list.forEach((m) => {
    const c = find(m?.id), mm = positive(m?.mm);
    if (!c || !mm || !m.from || placed.has(String(c.id))) return;
    const other = find(m.from);
    if (other && isMark({ component: typeOf(other) })) {
      const base = placed.get(String(other.id)), told = find(m.on_pipe);
      if (!base || other === c) return;
      const at = base.mm + mm; // målekjeden fortsetter bort fra enden
      // [FASE 10-FIKS] 10f: fra starten av røret kan målet gå videre forbi et T-stykke.
      const to = at < length(base.pipe) ? { pipe: base.pipe, mm: at } : base.side === "start" ? carryAlong(components, base.pipe, at) : null;
      // [FASE 6-FIKS] 6z: sier AI at merket står på et annet rør enn der målet slutter, er svaret motstridende.
      if (!to || !(to.mm < length(to.pipe)) || (told && pipes.includes(told) && told !== to.pipe)) return;
      placed.set(String(c.id), { ...to, side: base.side });
      return;
    }
    const own = find(m.on_pipe), fits = (own && pipes.includes(own) ? [own] : pipes).filter((p) => length(p) > mm && sideOf(p, m.from));
    // Er røret ikke oppgitt, eller er et kort nabostykke oppgitt, må ett rør være det eneste mulige.
    const near = fits.length === 1 ? fits : fits.filter((p) => own && (before(p).parts.includes(own) || after(p).includes(own)));
    if (near.length === 1) placed.set(String(c.id), { pipe: near[0], side: sideOf(near[0], m.from), mm });
  });
  // Rekkefølgen AI så på tegningen må stemme med plassene.
  const at = (id) => { const p = placed.get(String(id)); return p ? (p.side === "start" ? p.mm : length(p.pipe) - p.mm) : null; };
  (Array.isArray(order) ? order : []).forEach((o) => {
    const ids = (Array.isArray(o?.ids) ? o.ids : []).map(String).filter((id) => placed.has(id));
    ids.filter((id) => ids.some((x) => x !== id && placed.get(x)?.pipe === placed.get(id)?.pipe && (ids.indexOf(x) < ids.indexOf(id)) !== (at(x) < at(id)))).forEach((id, _, all) => { if (all.length) placed.get(id).odd = true; });
  });
  return list.map((m) => {
    const p = placed.get(String(m?.id));
    if (!p || p.odd) return { id: m?.id, at_bend: m?.at_bend ?? null };
    return { id: m.id, at_bend: m.at_bend ?? null, on_pipe: String(p.pipe.id), offset_mm: p.side === "start" ? p.mm : null, offset_end_mm: p.side === "end" ? p.mm : null, offset_from: null };
  });
}

/** Legger svaret inn på merkene. Rør og andre deler endres aldri. */
export function withMarkAnswer(components, marks, ids) {
  if (!Array.isArray(marks)) return components;
  const wanted = new Set(ids.map(String));
  let out = components.map((c) => ({ ...c }));
  const find = (id) => out.find((c) => String(c.id) === String(id));
  marks.forEach((m) => {
    const c = find(m?.id);
    if (!c || !wanted.has(String(c.id)) || !isMark({ component: typeOf(c) })) return;
    // Det som hang på merket, henger på røret i stedet når merket flyttes.
    const release = () => { out = out.map((x) => (x !== c && bare(x.connects_from) === String(c.id) ? { ...x, connects_from: String(x.connects_from).startsWith("BRANCH:") ? `BRANCH:${bare(c.connects_from)}` : c.connects_from } : x)); };
    const pipeOf = () => { let p = find(bare(c.connects_from)); for (let n = 0; p && isMark({ component: typeOf(p) }) && n < out.length; n++) p = find(bare(p.connects_from)); return p; };
    const bend = m.at_bend ? find(m.at_bend) : null;
    if (typeOf(c) === "Support" && bend && typeOf(bend) === "Bend") {
      const pipe = pipeOf();
      if (!pipe || (pipe !== bend && bare(bend.connects_from) !== String(pipe.id) && bare(bend.connects_from) !== String(c.id) && bare(pipe.connects_from) !== String(bend.id))) return;
      release();
      Object.assign(find(c.id), { connects_from: String(bend.id), offset_mm: null, offset_end_mm: null, offset_from: null });
      return;
    }
    let start = positive(m.offset_mm), end = positive(m.offset_end_mm), from = m.offset_from ? find(m.offset_from) : null, pipe = m.on_pipe ? find(m.on_pipe) : null;
    if ((m.offset_from && !from) || from === c) return;
    const isPipe = (p) => p && typeOf(p) === "Pipe", passed = (ref) => { let p = find(bare(ref)); for (let n = 0; p && isMark({ component: typeOf(p) }) && n < out.length; n++) p = find(bare(p.connects_from)); return p; };
    // Et kort nabostykke er oppgitt som rør. Målet hører til det eneste lange røret på den siden det måles mot.
    const reach = start || end;
    if (isPipe(pipe) && reach && !(start && end) && Number(pipe.length_mm) > 0 && reach > Number(pipe.length_mm)) {
      const next = end ? out.filter((p) => isPipe(p) && !String(p.connects_from).startsWith("BRANCH:") && passed(p.connects_from) === pipe) : [passed(pipe.connects_from)];
      const fits = next.filter((p) => isPipe(p) && p.direction === pipe.direction && Number(p.length_mm) > reach);
      if (fits.length === 1) [pipe] = fits;
    }
    if (from && !isMark({ component: typeOf(from) })) {
      // Målt fra delen rett før eller etter røret, eller fra røret selv: det er enden av røret.
      const host = isPipe(pipe) ? pipe : pipeOf(), after = passed(from.connects_from) === host, before = passed(host?.connects_from) === from;
      if (!isPipe(host) || !(from === host || (after && end && !start) || (before && start && !end))) return;
      from = null;
    }
    // Begge mål er oppgitt og går opp i rørets lengde: da er de enige.
    if (start && end && !from && Math.abs(start + end - Number((isPipe(pipe) ? pipe : pipeOf())?.length_mm)) <= 1) end = null;
    if (!start === !end) return;
    if (pipe && typeOf(pipe) === "Pipe" && pipeOf() !== pipe) { release(); find(c.id).connects_from = String(pipe.id); }
    Object.assign(find(c.id), { offset_mm: start, offset_end_mm: end, offset_from: from ? String(from.id) : null });
  });
  return out;
}

/** Hva AI leste for merker som likevel ikke kunne plasseres, med delen den mener målet går til. */
export const readNumbers = (marks, components = []) => new Map((Array.isArray(marks) ? marks : []).flatMap((m) => {
  const mm = positive(m?.mm) || positive(m?.offset_end_mm) || positive(m?.offset_mm), ref = m?.from ?? m?.offset_from;
  const part = ref ? components.find((c) => String(c.id) === bare(ref)) : null;
  return mm ? [[String(m.id), `${mm} mm${part ? ` målt fra ${typeOf(part)} ${part.size_dn_nps || ""}`.trimEnd() : ref ? ` målt fra «${String(ref).slice(0, 20)}»` : ""}`]] : [];
}));

/** Utsnitt rundt et punkt på tegneflaten. Hele dimensjonslinjen skal med, så det er bredt. */
export function regionAround(place, area) {
  const w = Math.min(area.w * 0.6, 0.42), h = Math.min(area.h * 0.5, 0.43), /* [FASE 8-FIKS] 8a: like skarpt når flaten er utvidet */ clamp = (v, max) => Math.min(Math.max(v, 0), max);
  return { x: area.x + clamp(place.x * area.w - w / 2, area.w - w), y: area.y + clamp(place.y * area.h - h / 2, area.h - h), w, h };
}

/** «800+300» → 1100. Alt annet enn tall og pluss er ugyldig. */
export function parseSum(text) {
  const parts = String(text ?? "").replace(/\s|mm/gi, "").replace(/,/g, ".").split("+");
  return parts.every((p) => /^\d+(\.\d+)?$/.test(p)) ? parts.reduce((n, p) => n + Number(p), 0) : null;
}

/** Det rette strekket merket står på, fra hjørne til hjørne. */
export function runOf(components, mark) {
  const byId = new Map(components.map((c) => [String(c.id), c]));
  const passes = (c) => isMark(c) || c?.component === "Weldlet";
  const parentOf = (c) => byId.get(String(resolveParent(c.connects_from, byId) ?? ""));
  const pipeBehind = (c) => { let p = parentOf(c); for (let n = 0; passes(p) && n < components.length; n++) p = parentOf(p); return p?.component === "Pipe" ? p : null; };
  const first = pipeBehind(mark);
  if (!first) return null;
  const along = (c) => c?.component === "Pipe" && c.direction === first.direction && !c._skew === !first._skew;
  const pipes = [first];
  for (let p = pipeBehind(first); along(p) && !pipes.includes(p); p = pipeBehind(p)) pipes.unshift(p);
  for (let next = first; next;) { const tail = next; next = components.find((c) => along(c) && !pipes.includes(c) && !/^BRANCH:/.test(String(c.connects_from)) && pipeBehind(c) === tail); if (next) pipes.push(next); }
  const at = (c, s) => AXES.map((a) => Number(c[`${s}_${a}`])), a = at(pipes[0], "start"), b = at(pipes.at(-1), "end");
  const length = Math.hypot(...b.map((v, i) => v - a[i]));
  return length > 0 ? { pipes, a, dir: b.map((v, i) => (v - a[i]) / length), length, at } : null;
}

/** Mennesket oppgir avstanden. Bare merket flyttes. Null når målet ikke får plass på strekket. */
export function placeMark(components, id, mm, from = "start") {
  const mark = components.find((c) => String(c.id) === String(id)), run = isMark(mark) ? runOf(components, mark) : null;
  if (!run || !(mm >= 0) || mm > run.length + 0.5) return null;
  const t = from === "end" ? run.length - mm : mm, point = run.a.map((v, i) => Math.round((v + run.dir[i] * t) * 1000) / 1000);
  const pipe = run.pipes.find((p) => Math.hypot(...run.at(p, "end").map((v, i) => v - run.a[i])) >= t - 0.5) || run.pipes.at(-1);
  const { _unplaced: _u, ...rest } = mark, reasons = (mark._reviewReasons || []).filter((r) => !/er ikke lest|^AI leste|for hånd$|får ikke plass på røret lenger$|^Røret er rettet/.test(r));
  const placed = { ...rest, connects_from: String(pipe.id), _placedByHand: true, _placedFrom: { mm, from }, _reviewReasons: reasons, _needsReview: reasons.length > 0, ...Object.fromEntries(["start", "end"].flatMap((k) => AXES.map((a, i) => [`${k}_${a}`, point[i]]))) };
  return components.map((c) => (c === mark ? placed : bare(c.connects_from) === String(mark.id) ? { ...c, connects_from: String(c.connects_from).startsWith("BRANCH:") ? `BRANCH:${bare(mark.connects_from)}` : mark.connects_from } : c));
}

/** [FASE 6-FIKS] Et rundt tall som er skrevet av og passer med kapplengden, er ikke gjettet. */
export const isGuess = (r) => !!r._suspiciousLength && !((r._cutOk || r._onDrawing) && Number(r.dimension_text) === Number(r.length_mm)); // [FASE 8-FIKS] 8b: eller står i PDF-teksten
/** [FASE 8-FIKS] 8b: AI har gitt en lengde uten å skrive av tallet, og ingenting annet bekrefter den. */
export const isUnwritten = (r) => !!r._unwritten && !r._cutOk && !r._onDrawing && !isGuess(r) && !["coordinates", "ASME_estimate"].includes(r._lengthSource);

/** Hvorfor en rad må kontrolleres. Tabellen og kontrollisten bruker samme svar. */
export const reviewReasons = (r) => [
  ...(r._reviewReasons || []),
  ...(r._needsLengthReview ? ["Lengde mangler eller er usannsynlig"] : []),
  ...(isGuess(r) ? ["Rundt tall, kan være gjettet av modellen"] : []),
  ...(isUnwritten(r) ? ["Måltallet er ikke skrevet av fra tegningen, så lengden kan være gjettet"] : []),
];

/** Et mål som ikke er lest, kan ikke godkjennes. Det må skrives inn. */
export const canApprove = (c) => !c._unplaced && !c._estimatedLength && (c._lengthSource !== "ASME_estimate" || (c._reviewReasons || []).some((r) => /ytterste flensen/.test(r))) && !(c._reviewReasons || []).some((r) => /standardmål|anslag|ingen lengde|har ikke riktig plass|ikke plassert$/i.test(r)) && !c._missingLeg && !c._needsLengthReview && !(c.component === "Pipe" && !(Number(c.length_mm) > 0));
export function approve(components, id) {
  return components.map((c) => { if (String(c.id) !== String(id) || !canApprove(c)) return c; const { _suspiciousLength: _s, _unwritten: _u, ...rest } = c; return { ...rest, _needsReview: false, _reviewReasons: [], _approved: true }; });
}

export const getPlacesPrompt = (components, ids) => {
  const wanted = new Set(ids.map(String));
  return `Bildet viser hele tegneflaten på en isometrisk rørtegning. Rørruten er lest slik, i rekkefølge:
${components.map((c) => `${c.id}: ${c.component} ${c.size_dn_nps || ""} ${c.direction || ""}${Number(c.length_mm) > 0 ? ` ${Math.round(c.length_mm)} mm` : ""}, etter ${c.connects_from}`).join("\n")}

Finn hvor disse delene er på bildet: ${components.filter((c) => wanted.has(String(c.id))).map((c) => c.id).join(", ")}.
Gi midten av hver del som x og y fra 0 til 1000. x er 0 i venstre kant og 1000 i høyre kant av bildet, y er 0 øverst og 1000 nederst. Er du usikker, utelat delen.
Returner KUN JSON: {"places": [{"id": "…", "x": 0, "y": 0}]}`;
};

/** Bare kjente deler med et punkt inne i bildet. Som andeler av bildet, 0–1. */
export function readPlaces(json, ids) {
  const wanted = new Set(ids.map(String)), inside = (v) => v !== null && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1000;
  return Object.fromEntries((Array.isArray(json?.places) ? json.places : []).filter((p) => wanted.has(String(p?.id)) && inside(p.x) && inside(p.y)).map((p) => [String(p.id), { x: Number(p.x) / 1000, y: Number(p.y) / 1000 }]));
}

/** Retninger på tvers av ventilen, der spindelen kan peke. */
export const spindleDirections = (valve) => { const v = getVector(valve.direction); return ["UP", "DOWN", "N", "S", "E", "W"].filter((d) => { const s = getVector(d); return !v || Math.abs(s.reduce((n, x, i) => n + x * v[i], 0)) < 0.01; }); };
