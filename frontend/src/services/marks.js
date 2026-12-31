import { getVector, normalizeComponentName, resolveParent } from "./geometryEngine.js";

/* [FASE 6-FIKS] Fase 6j: støtter og gjennomføringer uten mål, og rader mennesket har kontrollert. */
export const isMark = (c) => ["Support", "DeckPenetration"].includes(c?.component);
const AXES = ["x", "y", "z"];
const typeOf = (c) => normalizeComponentName(c?.component);
const bare = (ref) => String(ref ?? "").replace("BRANCH:", "");
const positive = (v) => { const n = Number(String(v ?? "").replace(/\s|mm$/gi, "").replace(",", ".")); return n > 0 ? n : null; }; // «1200 mm» er et tall

export const getMarksPrompt = (components, ids) => `Dette er en isometrisk rørtegning. Rørruten er allerede lest:
${JSON.stringify(components.map((c) => ({ id: c.id, connects_from: c.connects_from, component: c.component, size: c.size_dn_nps, direction: c.direction, length_mm: c.length_mm })))}

For disse støttene og gjennomføringene mangler avstanden: ${ids.join(", ")}.
Se BARE etter dem. En støtte har et merke i ramme (S og et nummer, eller PS-…) og ofte en liten tverrstrek på røret. En gjennomføring er et skravert felt på tvers av røret.
Avstanden står på en egen dimensjonslinje, parallelt med røret og ofte innenfor det lange målet. Følg hjelpelinjene i begge ender for å se hva målet går mellom.

For hver av dem:
- "on_pipe": id-en til røret den står på.
- "offset_mm": målet fra STARTEN av det røret, ellers null.
- "offset_end_mm": målet til ENDEN av det røret (neste hjørne), ellers null.
- "offset_from": går målet til en annen støtte eller gjennomføring, id-en til den. Ligger den andre lenger fram på røret, bruk "offset_end_mm", ellers "offset_mm". Ellers null.
- "at_bend": står støtten rett på et bend, id-en til bendet, ellers null.
Skriv tallene nøyaktig som de står. ALDRI legg sammen eller regn ut. Ser du ikke målet, sett null. ALDRI gjett.

Returner KUN JSON: {"marks": [{"id": "…", "on_pipe": null, "offset_mm": null, "offset_end_mm": null, "offset_from": null, "at_bend": null}]}`;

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

/** Tall AI leste for merker som likevel ikke kunne plasseres. */
export const readNumbers = (marks) => new Map((Array.isArray(marks) ? marks : []).map((m) => [String(m?.id), positive(m?.offset_end_mm) || positive(m?.offset_mm)]).filter(([, n]) => n));

/** Utsnitt rundt et punkt på tegneflaten. Hele dimensjonslinjen skal med, så det er bredt. */
export function regionAround(place, area) {
  const w = area.w * 0.6, h = area.h * 0.5, clamp = (v, max) => Math.min(Math.max(v, 0), max);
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
  const { _unplaced: _u, ...rest } = mark, reasons = (mark._reviewReasons || []).filter((r) => !/er ikke lest|^AI leste/.test(r));
  const placed = { ...rest, connects_from: String(pipe.id), _placedByHand: true, _reviewReasons: reasons, _needsReview: reasons.length > 0, ...Object.fromEntries(["start", "end"].flatMap((k) => AXES.map((a, i) => [`${k}_${a}`, point[i]]))) };
  return components.map((c) => (c === mark ? placed : bare(c.connects_from) === String(mark.id) ? { ...c, connects_from: String(c.connects_from).startsWith("BRANCH:") ? `BRANCH:${bare(mark.connects_from)}` : mark.connects_from } : c));
}

/** [FASE 6-FIKS] Et rundt tall som er skrevet av og passer med kapplengden, er ikke gjettet. */
export const isGuess = (r) => !!r._suspiciousLength && !(r._cutOk && Number(r.dimension_text) === Number(r.length_mm));

/** Hvorfor en rad må kontrolleres. Tabellen og kontrollisten bruker samme svar. */
export const reviewReasons = (r) => [
  ...(r._reviewReasons || []),
  ...(r._needsLengthReview ? ["Lengde mangler eller er usannsynlig"] : []),
  ...(isGuess(r) ? ["Rundt tall, kan være gjettet av modellen"] : []),
];

/** Et mål som ikke er lest, kan ikke godkjennes. Det må skrives inn. */
export const canApprove = (c) => !c._unplaced && !c._estimatedLength && (c._lengthSource !== "ASME_estimate" || (c._reviewReasons || []).some((r) => /ytterste flensen/.test(r))) && !(c._reviewReasons || []).some((r) => /standardmål/i.test(r)) && !c._missingLeg && !c._needsLengthReview && !(c.component === "Pipe" && !(Number(c.length_mm) > 0));
export function approve(components, id) {
  return components.map((c) => { if (String(c.id) !== String(id) || !canApprove(c)) return c; const { _suspiciousLength: _s, ...rest } = c; return { ...rest, _needsReview: false, _reviewReasons: [], _approved: true }; });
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
