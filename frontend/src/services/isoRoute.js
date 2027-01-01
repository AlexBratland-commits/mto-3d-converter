import { getPipeDimensions, normalizeSizeToDN, parsePrimaryDN, valveBranchDN } from "./parseUtils.js";
import { ASME_BEND_RADIUS_LR, ASME_LENGTHS, normalizeComponentName } from "./geometryEngine.js";
import { axisDirection, connect } from "./isogenPcf.js";

/* ================================================================
   [FASE 4] Rørrute fra ISOGEN-streker, uten AI.
   Tegningen er ikke i skala. Streklengder brukes derfor ALDRI som mål, bare
   til å avgjøre rekkefølge og hva som peker på hva. Alle millimeter kommer fra
   måltekst, koordinater eller MTO. Det som ikke går opp, flagges.
   ================================================================ */

export class RouteError extends Error {}

const AXES = ["E", "N", "Z"];
const TOL_MM = 6;            // mål er avrundet til hele mm, og pakninger (3–5 mm) er ofte utelatt
const WITNESS_GAP = 7.5;     // hjelpelinjen stopper inntil så langt fra røraksen (PDF-punkter)
const REACH = 75;           // så langt utenfor siste rørstrek kan flenser og ventiler stå
const WITNESS_OVERSHOOT = [1, 4.5]; // og går så langt forbi mållinjen

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (a) => Math.hypot(a[0], a[1]);
const dist = (a, b) => len(sub(a, b));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const move = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const same = (a, b, tol) => dist(a, b) <= tol;
const last = (a) => a[a.length - 1];

// Skjermretninger, y nedover. Z er alltid rett opp.
const ISO = { 30: [Math.sqrt(3) / 2, -0.5], 90: [0, -1], 150: [-Math.sqrt(3) / 2, -0.5] };
/** Isometrisk akse (30, 90 eller 150) når streken følger den innen 1,5°. */
function isoAxis(a, b) {
  const u = unit(sub(b, a));
  return Object.keys(ISO).map(Number).find((k) => Math.abs(cross(u, ISO[k])) < 0.026) ?? null;
}

/* ── Nordpil ────────────────────────────────────────────────────── */

/** { E, N, Z }: skjermvektor for positiv retning. */
function readCompass(strokes, items) {
  const candidates = [];
  items.filter((t) => t.str === "N" && t.angle === 0).forEach((t) => {
    strokes.filter((s) => !s.fill && !s.curved && s.pts.length >= 7 && s.pts.length <= 10 && dist(s.pts[0], [t.x + t.w / 2, t.y]) < 35).forEach((s) => {
      const ring = s.pts.slice(0, same(s.pts[0], last(s.pts), 0.1) ? -1 : undefined);
      if (ring.length !== 7) return; // pil: spiss, to mothaker, to skuldre, to i enden
      const n = ring.length;
      // Spissen er hjørnet mellom de to punktene som ligger lengst fra hverandre på tvers.
      const tips = ring.map((p, i) => {
        const l = ring[(i + n - 1) % n], r = ring[(i + 1) % n];
        const dir = unit(sub(p, mid(l, r)));
        return { p, dir, span: Math.abs(cross(sub(l, r), dir)), lean: Math.abs(dot(unit(sub(l, r)), dir)) };
      }).filter((x) => x.lean < 0.2).sort((a, b) => b.span - a.span);
      const tip = tips[0];
      const angle = tip && [30, 150, -30, -150].find((a) => dot(tip.dir, [Math.cos((a * Math.PI) / 180), -Math.sin((a * Math.PI) / 180)]) > 0.99);
      if (angle !== undefined && angle !== null) candidates.push(angle);
    });
  });
  if (new Set(candidates).size !== 1) throw new RouteError("Fant ikke én entydig nordpil på tegningen.");
  const clockwise = [150, 30, -30, -150]; // sett ovenfra
  const vec = (a) => [Math.cos((a * Math.PI) / 180), -Math.sin((a * Math.PI) / 180)];
  const north = candidates[0];
  return { N: vec(north), E: vec(clockwise[(clockwise.indexOf(north) + 1) % 4]), Z: ISO[90] };
}

/* ── Rør: løp, hjørner og avgreininger ──────────────────────────── */

function readRuns(strokes, limitX) {
  const lines = strokes.filter((s) => !s.fill && !s.curved && !s.dash && s.pts.every((p) => p[0] < limitX));
  // Rørstreken er den tykkeste som IKKE er en lukket ramme.
  const open = lines.filter((s) => s.pts.length <= 3 && !same(s.pts[0], last(s.pts), 0.1));
  const width = Math.max(0, ...open.map((s) => s.w));
  const thin = open.map((s) => s.w).sort((a, b) => a - b)[Math.floor(open.length / 2)] || 0;
  const pipe = open.filter((s) => s.w > width * 0.95);
  if (!pipe.length || width < thin * 1.8) throw new RouteError("Røret har ikke egen strektykkelse på denne tegningen.");

  const segments = [];
  pipe.filter((s) => s.pts.length === 2).forEach(({ pts: [a, b] }) => {
    const axis = isoAxis(a, b);
    if (axis !== null) segments.push({ axis, a, b });
    else if (dist(a, b) > 10) throw new RouteError("Tegningen har skrå rør. De kan ikke beregnes sikkert fra strekene ennå.");
  });
  // Bittesmå biter fra avrundede hjørner er ikke egne løp.
  const straight = segments.filter((s) => dist(s.a, s.b) > 8);

  const runs = [];
  straight.forEach(({ axis, a, b }) => {
    const d = ISO[axis];
    const offset = cross(d, a);
    const span = [dot(a, d), dot(b, d)].sort((x, y) => x - y);
    runs.push({ axis, d, offset, pieces: [span] });
  });
  // Slå sammen biter på samme linje. Gapet mellom dem er en ventil, en flens eller en flytpil.
  for (let i = 0; i < runs.length; i++) for (let j = runs.length - 1; j > i; j--) {
    const p = runs[i], q = runs[j];
    if (p.axis !== q.axis || Math.abs(p.offset - q.offset) > 0.6) continue;
    const gap = Math.min(...p.pieces.flatMap((x) => q.pieces.map((y) => Math.max(x[0], y[0]) - Math.min(x[1], y[1]))));
    if (gap > 60) continue;
    p.pieces = [...p.pieces, ...q.pieces].sort((x, y) => x[0] - y[0]);
    runs.splice(j, 1);
    j = runs.length;
  }
  runs.forEach((r, i) => { r.i = i; r.from = r.pieces[0][0]; r.to = Math.max(...r.pieces.map((x) => x[1])); });
  runs.pipeWidth = width;
  return runs;
}

const along = (run, p) => dot(p, run.d);
const pointOn = (run, t) => { const n = [-run.d[1], run.d[0]]; return [run.d[0] * t + n[0] * run.offset, run.d[1] * t + n[1] * run.offset]; };
const offLine = (run, p) => Math.abs(cross(run.d, p) - run.offset);

function createGraph(runs) {
  if (!runs.length) throw new RouteError("Fant ingen rørstreker på tegningen.");
  const nodes = [];
  const node = (p, run, tol = 0.8) => {
    let n = nodes.filter((x) => same(x.p, p, tol)).sort((a, b) => dist(a.p, p) - dist(b.p, p))[0];
    if (!n) { n = { id: nodes.length, p, runs: new Set() }; nodes.push(n); }
    if (run) n.runs.add(run.i);
    return n;
  };
  const links = [];
  const ends = runs.flatMap((r) => [["from", r.from], ["to", r.to]].map(([side, t]) => ({ run: r, side, t, p: pointOn(r, t) })));
  const used = new Set();
  const crossing = (r, q) => {
    const k = cross(r.d, q.d);
    if (Math.abs(k) < 0.1) return null;
    const a = pointOn(r, 0), b = pointOn(q, 0);
    return move(a, r.d, cross(sub(b, a), q.d) / k);
  };
  // Hjørne: to løpsender som møtes. Den lille avrundingen er tegnet med egne strekbiter.
  ends.forEach((a, i) => ends.slice(i + 1).forEach((b) => {
    if (a.run === b.run || used.has(a) || used.has(b)) return;
    const x = crossing(a.run, b.run);
    if (!x || dist(x, a.p) > 6 || dist(x, b.p) > 6) return;
    used.add(a); used.add(b);
    const n = node(x, a.run); n.runs.add(b.run.i); n.kind = "corner";
    a.run[a.side] = along(a.run, x); b.run[b.side] = along(b.run, x);
    links.push({ kind: "corner", node: n, runs: [a.run, b.run] });
  }));
  // Avgreining: en løpsende som peker på innsiden av et annet løp.
  ends.forEach((a) => {
    if (used.has(a)) return;
    runs.forEach((q) => {
      if (used.has(a) || q === a.run) return;
      const x = crossing(a.run, q);
      if (!x || dist(x, a.p) > 22) return;
      const t = along(q, x);
      if (t < q.from + 2 || t > q.to - 2) return;
      used.add(a);
      // Rørstrekene er delt nettopp i avgreiningspunktet.
      const split = q.pieces.flat().map((v) => pointOn(q, v)).find((p) => dist(p, x) < 2) || x;
      const n = node(split, q); n.runs.add(a.run.i); n.kind = "branch";
      a.run[a.side] = along(a.run, split);
      links.push({ kind: "branch", node: n, runs: [q, a.run] });
    });
  });
  runs.forEach((r) => r.pieces.flat().forEach((t) => { if (t >= r.from - 0.1 && t <= r.to + 0.1 && !nodes.some((n) => n.kind && n.runs.has(r.i) && dist(n.p, pointOn(r, t)) < 5)) node(pointOn(r, t), r); }));
  runs.forEach((r) => [r.from, r.to].forEach((t) => node(pointOn(r, t), r)));

  const seen = new Set([runs[0].i]);
  for (let grew = true; grew;) { grew = false; links.forEach((l) => { const known = l.runs.some((r) => seen.has(r.i)); l.runs.forEach((r) => { if (known && !seen.has(r.i)) { seen.add(r.i); grew = true; } }); }); }
  if (seen.size !== runs.length) throw new RouteError("Røret består av deler som ikke henger sammen på tegningen.");
  return { nodes, node, links };
}

/* ── Tekstblokker og piler ──────────────────────────────────────── */

/** To rammer side om side kan være lest som én tekstlinje. Del den mellom rammene. */
function splitAtFrames(i, boxes) {
  const inside = (b, x) => b.upright && b.x1 - b.x0 < 250 && x > b.x0 - 1 && x < b.x1 + 1 && i.y - 3 > b.y0 && i.y - 3 < b.y1;
  const end = i.x + i.w, a = boxes.find((b) => inside(b, i.x + 2) && b.x1 < end - 3), b = a && boxes.find((x) => inside(x, end - 2) && x.x0 > a.x1 - 1);
  if (!b) return [i];
  const gap = (a.x1 + b.x0) / 2, spot = (k) => i.x + (i.w * k) / i.str.length;
  const k = [...i.str].flatMap((c, n) => (c === " " ? [n] : [])).sort((p, q) => Math.abs(spot(p) - gap) - Math.abs(spot(q) - gap))[0];
  if (k === undefined) return [i];
  return [{ ...i, str: i.str.slice(0, k), w: a.x1 - 2 - i.x }, { ...i, str: i.str.slice(k + 1), x: b.x0 + 2, w: end - b.x0 - 2 }];
}

function readBlocks(items, limitX, boxes) {
  const flat = items.filter((i) => i.angle === 0 && i.x < limitX && i.str.length > 0).flatMap((i) => splitAtFrames(i, boxes)).sort((a, b) => a.y - b.y);
  const blocks = [];
  // En egen ramme rundt en linje starter en ny etikett, også når den står rett under en annen.
  const framed = (i) => boxes.find((b) => b.upright && b.x1 - b.x0 < 250 && b.x0 <= i.x + 1 && b.x1 >= i.x + i.w - 3 && b.y0 <= i.y - 5 && b.y1 >= i.y - 1 && b.y1 - b.y0 < 60);
  flat.forEach((i) => {
    const frame = framed(i);
    // «500 MM» har sin egen pil og hører ikke til posisjonen under.
    const b = blocks.find((x) => !/ MM$/.test(last(x.lines).str) && !(frame && last(x.lines).y < frame.y0 + 2) && Math.abs(x.x - i.x) < 3 && i.y - x.bottom > 5 && i.y - x.bottom < 13);
    if (b) { b.lines.push(i); b.bottom = i.y; } else blocks.push({ x: i.x, bottom: i.y, lines: [i] });
  });
  return blocks;
}

function readLeaders(strokes, pipeWidth) {
  const thin = strokes.filter((s) => !s.fill && !s.curved && !s.dash && s.w < pipeWidth * 0.8);
  const arrows = thin.filter((s) => s.pts.length === 3 && [0, 2].every((i) => { const l = dist(s.pts[i], s.pts[1]); return l > 2.2 && l < 3.6; }) && dist(s.pts[0], s.pts[2]) < 1.6).map((s) => s.pts[1]);
  const leaders = thin.filter((s) => s.pts.length <= 4 && s.pts.length >= 2 && !same(s.pts[0], last(s.pts), 0.1) && dist(s.pts[0], last(s.pts)) > 5);
  const boxes = thin.filter((s) => s.pts.length === 5 && same(s.pts[0], s.pts[4], 0.2)).map((s) => {
    const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), upright: s.pts.slice(1).every((p, i) => Math.abs(p[0] - s.pts[i][0]) < 0.2 || Math.abs(p[1] - s.pts[i][1]) < 0.2) };
  });
  return { arrows, leaders, boxes, thin };
}

const boxDistance = (r, p) => Math.hypot(Math.max(r.x0 - p[0], 0, p[0] - r.x1), Math.max(r.y0 - p[1], 0, p[1] - r.y1));

/** Punktene en tekstblokk peker på. */
/** Pilen brytes der den krysser andre streker. Følg den videre i samme retning. */
function follow(from, to, thin, isArrow) {
  const used = new Set();
  let end = to, dir = unit(sub(to, from));
  for (let n = 0; n < 6 && !isArrow(end); n++) {
    const next = thin.filter((s) => s.pts.length <= 3 && !used.has(s) && !same(s.pts[0], last(s.pts), 0.5)).flatMap((s) => [s.pts, [...s.pts].reverse()].map((pts) => ({ s, pts, gap: dist(end, pts[0]) })))
      .filter(({ pts, gap }) => gap > 0.3 && gap < 10 && dot(unit(sub(pts[0], end)), dir) > (gap < 2 ? 0.9 : 0.97) && dot(unit(sub(pts[1], pts[0])), dir) > 0.97)
      .sort((a, b) => a.gap - b.gap)[0];
    if (!next) break;
    used.add(next.s);
    end = last(next.pts);
    dir = unit(sub(end, next.pts[next.pts.length - 2]));
  }
  return end;
}

function targetsOf(block, { arrows, leaders, boxes, thin, corners = [] }) {
  const rects = block.lines.map((l) => ({ x0: l.x, x1: l.x + l.w, y0: l.y - 7, y1: l.y }));
  // Gradtegnet er tegnet som strek og mangler i tekstbredden.
  block.lines.forEach((l, i) => { if (/^\d+\.\d+$/.test(l.str)) rects[i].x1 += 8; });
  const framed = boxes.filter((b) => b.upright && b.x1 - b.x0 < 250 && rects.some((r) => b.x0 <= r.x0 + 1 && b.x1 >= r.x1 - 1 && b.y0 <= r.y0 + 2 && b.y1 >= r.y1 - 1 && b.y1 - b.y0 < 40));
  const reach = (p) => Math.min(...framed.map((b) => boxDistance(b, p)), ...rects.map((r) => boxDistance(r, p) - 4.5));
  const isArrow = (p) => arrows.some((x) => same(x, p, 0.5));
  const collect = (tol) => leaders.flatMap((s) => {
    const a = s.pts[0], b = last(s.pts);
    const da = reach(a), db = reach(b);
    // En pil som ender nøyaktig i et hjørne er entydig, også når teksten står tett inntil røret.
    const [ca, cb] = [a, b].map((p) => corners.some((c) => same(c, p, 0.6)));
    if (ca !== cb && (ca ? db : da) <= tol) return [{ p: ca ? a : b, arrow: true, corner: true }];
    // Står begge ender nær teksten, er det pilspissen som peker.
    if (Math.max(da, db) < tol + 0.4 && Math.min(da, db) <= tol && isArrow(a) !== isArrow(b)) return [{ p: isArrow(a) ? a : b, arrow: true }];
    if (Math.min(da, db) > tol || Math.max(da, db) < tol + 0.4) return [];
    const target = da < db ? b : a;
    // Pilen kan være tegnet i to biter som møtes i knekken. Begge punktene er da kandidater.
    const next = isArrow(target) ? null : leaders.find((x) => x !== s && [x.pts[0], last(x.pts)].some((p) => same(p, target, 0.1)));
    const far = next && (same(next.pts[0], target, 0.1) ? last(next.pts) : next.pts[0]);
    if (!far && !isArrow(target)) {
      const inner = da < db ? s.pts[s.pts.length - 2] : s.pts[1];
      const end = follow(inner, target, thin, isArrow);
      if (end !== target) return [{ p: end, arrow: isArrow(end) }];
    }
    return [target, ...(far ? [far] : [])].map((p) => ({ p, arrow: isArrow(p) }));
  });
  let found = collect(0.6);
  if (!found.length) { const wide = collect(3.5).filter((f) => f.arrow); if (wide.length) found = wide; }
  const exact = found.filter((f) => f.corner);
  const pointed = exact.length ? exact : found.filter((f) => f.arrow);
  return (pointed.length ? pointed : found).map((f) => f.p);
}

/* ── Mållinjer ──────────────────────────────────────────────────── */

function readDimensionTexts(items, limitX) {
  const out = [];
  const drawing = items.filter((i) => i.x < limitX);
  // Skråstilt tekst er lagret tegn for tegn.
  const rotated = drawing.filter((i) => i.angle !== 0).map((i) => {
    const a = (i.angle * Math.PI) / 180, d = [Math.cos(a), Math.sin(a)];
    return { ...i, d, t: dot([i.x, i.y], d), o: cross(d, [i.x, i.y]) };
  }).sort((p, q) => p.angle - q.angle || p.t - q.t);
  const groups = [];
  rotated.forEach((i) => {
    const g = groups.find((x) => x.angle === i.angle && Math.abs(x.o - i.o) < 1.5 && i.t - x.lastT < 6.5 && i.str.length === 1 && x.single);
    if (g) { g.str += i.str; g.lastT = i.t; g.endT = i.t + Math.min(i.w, 6); }
    else groups.push({ ...i, lastT: i.t, endT: i.t + (i.str.length === 1 ? Math.min(i.w, 6) : i.w), single: i.str.length === 1 });
  });
  groups.filter((g) => /^\d{2,5}$/.test(g.str)).forEach((g) => {
    const n = [-g.d[1], g.d[0]];
    out.push({ mm: Number(g.str), p: move([g.x, g.y], g.d, (g.endT - g.t) / 2).map((v, k) => v - n[k] * 2.5), rotated: true });
  });
  drawing.filter((i) => i.angle === 0 && /^\d{2,5}$/.test(i.str)).forEach((i) => out.push({ mm: Number(i.str), item: i, p: [i.x + i.w / 2, i.y - 3.5], rotated: false }));
  return out;
}

function readDimensions(info, texts, graph, runs) {
  const { thin, arrows } = info;
  const lines = thin.filter((s) => s.pts.length === 2).map((s) => ({ a: s.pts[0], b: s.pts[1], axis: isoAxis(s.pts[0], s.pts[1]) })).filter((l) => l.axis !== null);
  const witnesses = lines.flatMap((l) => [[l.a, l.b], [l.b, l.a]].map(([near, far]) => ({ near, far, axis: l.axis, d: unit(sub(far, near)) })));

  // Berøringspunkt: en mållinje ender 1,6 punkter innenfor enden av hjelpelinjen.
  const touches = [];
  lines.forEach((l) => [[l.a, l.b], [l.b, l.a]].forEach(([p, other]) => {
    witnesses.filter((w) => w.axis !== l.axis && dist(p, w.far) > WITNESS_OVERSHOOT[0] && dist(p, w.far) < WITNESS_OVERSHOOT[1] && Math.abs(cross(w.d, sub(p, w.far))) < 0.4 && dot(sub(p, w.far), w.d) < 0).forEach((w) => touches.push({ p, axis: l.axis, w, other }));
  }));

  // Hjelpelinjen forlenges til røraksen. Punktet kan ligge på røret, eller i forlengelsen
  // der det står en flens eller en ventil.
  const nodeFor = (w) => {
    const hits = runs.filter((r) => r.axis !== w.axis).map((r) => {
      const k = cross(w.d, r.d);
      const g = (cross(r.d, w.near) - r.offset) / cross(r.d, w.d);
      const p = Math.abs(k) < 0.1 ? null : move(w.near, w.d, -g);
      const t = p && along(r, p);
      return p && g > -0.5 && g < WITNESS_GAP && t > r.from - REACH && t < r.to + REACH ? { r, p, outside: Math.max(r.from - t, 0, t - r.to), g } : null;
    }).filter(Boolean).sort((x, y) => x.outside - y.outside || x.g - y.g);
    if (!hits.length) return null;
    const { r, p } = hits[0];
    return graph.nodes.filter((n) => dist(n.p, p) < 0.9).sort((x, y) => dist(x.p, p) - dist(y.p, p))[0] || graph.node(p, r);
  };

  const groups = [];
  touches.forEach((t) => {
    const d = ISO[t.axis], o = cross(d, t.p), s = dot(t.p, d);
    let g = groups.find((x) => x.axis === t.axis && Math.abs(x.o - o) < 0.5);
    if (!g) { g = { axis: t.axis, d, o, stops: [], cover: [] }; groups.push(g); }
    const n = nodeFor(t.w);
    if (n && !g.stops.some((x) => x.n === n)) g.stops.push({ s, n });
    g.cover.push([s, dot(t.other, d)].sort((a, b) => a - b));
  });

  const spans = [];
  groups.forEach((g) => {
    g.stops.sort((a, b) => a.s - b.s);
    for (let i = 1; i < g.stops.length; i++) {
      const [a, b] = [g.stops[i - 1], g.stops[i]];
      if (b.s - a.s < 1 || !g.cover.some((c) => Math.min(c[1], b.s) - Math.max(c[0], a.s) > 0.5)) continue;
      spans.push({ g, a, b });
    }
  });

  const dims = [], usedTexts = new Set();
  const assign = (span, t) => { if (span.mm !== undefined) return; usedTexts.add(t); span.mm = t.mm; dims.push({ a: span.a.n, b: span.b.n, mm: t.mm, d: span.g.d }); };
  // 1) Tekst som bryter mållinjen eller ligger like ved den.
  const inline = [];
  texts.filter((t) => t.rotated).forEach((t) => spans.forEach((sp) => {
    const s = dot(t.p, sp.g.d), off = Math.abs(cross(sp.g.d, t.p) - sp.g.o);
    const outside = Math.max(sp.a.s - s, 0, s - sp.b.s);
    if (off < 7 && outside < 14) inline.push({ t, sp, cost: off + outside * 2 });
  }));
  inline.sort((a, b) => a.cost - b.cost).forEach(({ t, sp }) => { if (!usedTexts.has(t)) assign(sp, t); });
  // 2) Vannrett tekst med pil til en kort mållinje.
  texts.filter((t) => !t.rotated && !usedTexts.has(t)).forEach((t) => {
    targetsOf({ lines: [t.item] }, info).forEach((p) => {
      const hits = spans.filter((sp) => sp.mm === undefined && Math.abs(cross(sp.g.d, p) - sp.g.o) < 0.5 && dot(p, sp.g.d) > sp.a.s + 0.3 && dot(p, sp.g.d) < sp.b.s - 0.3);
      if (hits.length === 1) assign(hits[0], t);
    });
  });
  return { dims, arrows };
}

/* ── Løser: ett likningssett per akse ───────────────────────────── */

function propagate(known, edges) {
  const v = new Map(known);
  for (let grew = true; grew;) {
    grew = false;
    edges.forEach((e) => {
      if (v.has(e.a) && !v.has(e.b)) { v.set(e.b, v.get(e.a) + e.mm); grew = true; }
      else if (v.has(e.b) && !v.has(e.a)) { v.set(e.a, v.get(e.b) - e.mm); grew = true; }
    });
  }
  const residual = (e) => (v.has(e.a) && v.has(e.b) ? Math.abs(v.get(e.b) - v.get(e.a) - e.mm) : 0);
  return { v, worst: Math.max(0, ...edges.map(residual)), residual };
}

function solveAxis(anchors, edges, label, issues) {
  // Et mål kan bare være feil hvis det inngår i en motstrid. Ankerne er koordinater fra tegningen.
  let s = propagate(anchors, edges);
  if (s.worst <= TOL_MM) return s.v;
  const fixes = edges.map((e) => ({ e, s: propagate(anchors, edges.filter((x) => x !== e)) })).filter((x) => x.s.worst <= TOL_MM);
  if (fixes.length === 1) {
    const { e, s: solved } = fixes[0];
    issues.push(`Målet ${e.text} mm (${label}) stemmer ikke med de andre målene. Avvik ${Math.round(solved.residual(e))} mm. Det er ikke brukt.`);
    return solved.v;
  }
  issues.push(`Målene langs ${label} motsier hverandre, og det går ikke fram hvilket som er feil.`);
  // Bare det som er direkte forankret er sikkert.
  return new Map(anchors);
}

/* ── Hovedfunksjon ──────────────────────────────────────────────── */

function solve({ strokes, items, width }, mto = []) {
  const header = items.find((i) => /^Pt\.?\s*No\.?$/i.test(i.str) && i.angle === 0);
  const limitX = header ? header.x - 10 : width;
  const compass = readCompass(strokes, items);
  const runs = readRuns(strokes, limitX);
  const graph = createGraph(runs);
  const info = readLeaders(strokes, runs.pipeWidth);
  info.corners = graph.links.filter((l) => l.kind === "corner").map((l) => l.node.p);
  const issues = [];

  const worldAxis = (d) => AXES.find((a) => Math.abs(dot(compass[a], d)) > 0.99);
  const blocks = readBlocks(items, limitX, info.boxes).map((b) => ({ ...b, targets: targetsOf(b, info), text: b.lines.map((l) => l.str) }));
  const positions = blocks.flatMap((b) => readPositions(b, mto, info.boxes).map((x) => ({ ...x, targets: b.targets })));
  addSymbolBranches({ blocks, positions, runs, graph });
  runs.forEach((r) => { r.world = worldAxis(r.d); });

  // Sveisepunkter gir grensene mellom deler som står tett.
  strokes.filter((s) => s.fill && s.pts.length >= 6 && s.pts.length <= 7).forEach((s) => {
    const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    if (w > 5 || h > 5 || w < 1 || h < 1) return;
    const c = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
    const run = runs.find((r) => offLine(r, c) < 1.3 && along(r, c) > r.from - REACH && along(r, c) < r.to + REACH);
    if (!run) return;
    const p = pointOn(run, along(run, c));
    (graph.nodes.filter((n) => dist(n.p, p) < 2).sort((x, y) => dist(x.p, p) - dist(y.p, p))[0] || graph.node(p, run)).weld = true;
  });

  const texts = readDimensionTexts(items, limitX);
  const { dims } = readDimensions(info, texts, graph, runs);
  const { nodes } = graph;

  // Tekstblokker med koordinat, høyde, posisjon eller støttetag.
  const num = (s) => Number(s.replace(/^(?:EL|[ENWS])\s*/, "").replace(/[+\s]/g, ""));
  const nearest = (p, tol) => nodes.filter((n) => dist(n.p, p) < tol).sort((a, b) => dist(a.p, p) - dist(b.p, p))[0];
  const labels = [];
  blocks.forEach((b) => {
    const e = b.text.find((t) => /^[EW] \d{3,}$/.test(t)), n = b.text.find((t) => /^[NS] \d{3,}$/.test(t)), z = b.text.find((t) => /^EL [+-]?\d{3,}$/.test(t));
    if (!z) return;
    const el = (/^EL -/.test(z) ? -1 : 1) * num(z.replace("-", ""));
    const angle = b.text.map((t) => t.match(/^(\d{1,3}\.\d{1,2})/)).find(Boolean);
    labels.push({ E: e ? (e[0] === "W" ? -1 : 1) * num(e) : null, N: n ? (n[0] === "S" ? -1 : 1) * num(n) : null, Z: el, angle: angle ? Number(angle[1]) : null, targets: b.targets, coi: b.text.some((t) => /^C\.\s?O\.\s?I/.test(t)), nr: b.text.find((t) => /^\d{1,3}$/.test(t)) || null });
  });

  // Ankere: etiketter som peker rett på et punkt på røret.
  const anchors = { E: new Map(), N: new Map(), Z: new Map() };
  const free = [];
  labels.forEach((l) => {
    const n = l.targets.map((p) => nearest(p, 3)).find(Boolean);
    if (!n && l.E !== null && l.N !== null) {
      // Koordinaten kan stå på enden av en flens eller plugg, i forlengelsen av røret.
      const hit = l.targets.flatMap((p) => runs.filter((r) => offLine(r, p) < 0.6 && along(r, p) > r.from - REACH && along(r, p) < r.to + REACH).map((r) => graph.node(p, r)))[0];
      if (hit) { AXES.forEach((a) => anchors[a].set(hit.id, l[a])); return; }
    }
    if (!n) { if (l.E !== null && l.N !== null) free.push(l); return; }
    AXES.forEach((a) => { if (l[a] !== null) anchors[a].set(n.id, l[a]); });
    if (l.coi) n.coi = true;
  });
  const start = [...anchors.E.keys()].filter((id) => anchors.N.has(id) && anchors.Z.has(id)).map((id) => nodes[id]).sort((x, y) => !!y.coi - !!x.coi)[0] || null;
  if (!start) throw new RouteError("Fant ingen koordinat som peker på røret. Uten den kan ikke målene kontrolleres.");

  // Mål med tekst «500 MM» og pil til et symbol: fra senter til enden pilen står i.
  const loose = blocks.flatMap((b) => b.lines.map((l) => ({ l, m: l.str.match(/^(\d{2,5}) MM$/) })).filter((x) => x.m).map((x) => ({ mm: Number(x.m[1]), targets: targetsOf({ lines: [x.l] }, info) })));
  const looseValues = [...loose.map((x) => x.mm), ...texts.map((t) => t.mm)];

  /* Symboler: strekninger på et løp uten rørstrek. */
  const onRun = (r) => nodes.filter((n) => n.runs.has(r.i)).sort((a, b) => along(r, a.p) - along(r, b.p));
  // Flytpilen er tegnet som én sikksakk-strek i et hull i røret. Røret går rett gjennom.
  const flow = strokes.filter((s) => !s.fill && s.pts.length >= 12);
  const isFlow = (a, b) => flow.some((s) => (same(s.pts[0], a, 0.6) && same(last(s.pts), b, 0.6)) || (same(s.pts[0], b, 0.6) && same(last(s.pts), a, 0.6)));
  const covered = (r, t) => r.pieces.some((p) => t > p[0] - 0.2 && t < p[1] + 0.2) || r.pieces.some((p, i) => i && t > r.pieces[i - 1][1] - 0.2 && t < p[0] + 0.2 && isFlow(pointOn(r, r.pieces[i - 1][1]), pointOn(r, p[0])));

  const regions = [];
  runs.forEach((r) => {
    const list = onRun(r);
    let open = null;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], t0 = along(r, a.p), t1 = along(r, b.p);
      const bare = t1 - t0 > 0.5 && !covered(r, (t0 + t1) / 2) && !(a.kind === "corner" && t1 - t0 < 6) && !(b.kind === "corner" && t1 - t0 < 6);
      if (bare) { if (!open) { open = { run: r, nodes: [a] }; regions.push(open); } open.nodes.push(b); } else open = null;
    }
  });
  regions.forEach((g) => {
    const t0 = along(g.run, g.nodes[0].p), t1 = along(g.run, last(g.nodes).p);
    g.items = positions.filter((x) => !x.support && x.type !== "Bend" && x.type !== "Tee" && x.type !== "Plug").flatMap((x) => {
      const hit = x.targets.filter((p) => offLine(g.run, p) < 8 && along(g.run, p) > t0 - 3 && along(g.run, p) < t1 + 16).map((p) => along(g.run, p))[0];
      return hit === undefined ? [] : [{ ...x, t: hit }];
    }).sort((a, b) => a.t - b.t);
  });

  /* Kanter per akse. Alle punkter på et løp deler de to andre koordinatene. */
  const edges = { E: [], N: [], Z: [] };
  const signed = (axis, a, b, mm, text) => { const s = Math.sign(dot(sub(b.p, a.p), compass[axis])) || 1; edges[axis].push({ a: a.id, b: b.id, mm: mm * s, text }); };
  runs.forEach((r) => {
    const list = onRun(r);
    AXES.filter((a) => a !== r.world && a !== "Z").forEach((axis) => list.slice(1).forEach((n) => edges[axis].push({ a: list[0].id, b: n.id, mm: 0, text: 0, rigid: true })));
  });
  dims.forEach((d) => {
    const axis = worldAxis(d.d);
    // Fortegnet avgjøres av rekkefølgen langs mållinjen, som følger aksen på tegningen.
    const s = Math.sign(dot(d.d, compass[axis]));
    edges[axis].push({ a: d.a.id, b: d.b.id, mm: d.mm * s, text: d.mm });
  });

  /* Ventilsenter: en fri koordinat (ratt eller avtapping) der begge vannrette avstander står som mål. */
  const solveAll = (collect) => {
    const xy = Object.fromEntries(["E", "N"].map((a) => [a, solveAxis(anchors[a], edges[a], a === "E" ? "øst–vest" : "nord–sør", collect)]));
    return { ...xy, Z: solveAxis(anchors.Z, edges.Z, "høyden", collect) };
  };
  let pos = solveAll([]);
  const used = new Set();
  const isValue = (mm) => mm < 2 || looseValues.some((v) => Math.abs(v - mm) <= 2);
  regions.filter((g) => g.run.world === "Z").forEach((g) => {
    const valve = g.items.find((x) => x.type === "Valve");
    if (!valve || g.nodes.length < 2) return;
    const base = g.nodes[0].id;
    const label = free.find((l) => {
      const dE = Math.abs(l.E - pos.E.get(base)), dN = Math.abs(l.N - pos.N.get(base));
      const t = l.targets.map((p) => along(g.run, p))[0];
      return dE + dN > 5 && isValue(dE) && isValue(dN) && t > along(g.run, g.nodes[0].p) - 15 && t < along(g.run, last(g.nodes).p) + 15 && l.targets.some((p) => offLine(g.run, p) < 15) && !(g.nodes.includes(last(onRun(g.run))));
    });
    if (!label) return;
    used.add(label);
    const lo = g.nodes[0], hi = last(g.nodes);
    // Senteret er et eget punkt midt i ventilen. Bruk et punkt mållinjene alt har funnet, ellers lag ett.
    const symbol = symbolCentre(info.thin, g.run, along(g.run, lo.p), along(g.run, hi.p));
    if (!symbol) return;
    const { touch } = symbol;
    const c = graph.node(pointOn(g.run, touch), g.run, 1);
    if (!g.nodes.includes(c)) { g.nodes.push(c); g.nodes.sort((x, y) => along(g.run, x.p) - along(g.run, y.p)); }
    c.centre = true;
    g.centre = c; valve.centreNode = c;
    anchors.Z.set(c.id, label.Z);
    loose.forEach((x) => x.targets.forEach((p) => {
      if (offLine(g.run, p) > 4 || along(g.run, p) < along(g.run, lo.p) || along(g.run, p) > along(g.run, hi.p)) return;
      // «MM» går fra senter til enden av selve ventilen, ikke til flensen utenfor.
      const end = graph.node(pointOn(g.run, along(g.run, p) < touch ? symbol.from : symbol.to), g.run);
      if (!g.nodes.includes(end)) { g.nodes.push(end); g.nodes.sort((x, y) => along(g.run, x.p) - along(g.run, y.p)); }
      signed("Z", c, end, x.mm, x.mm);
    }));
  });

  pos = solveAll(issues);
  /* Vannrette løp med fall: høyden er lineær mellom to kjente punkter. */
  const fallMarks = items.filter((i) => i.str === "F" && i.angle !== 0 && i.x < limitX);
  for (let grew = true; grew;) {
    grew = false;
    runs.filter((r) => r.world !== "Z").forEach((r) => {
      const list = onRun(r), known = list.filter((n) => pos.Z.has(n.id) && pos[r.world].has(n.id));
      if (!known.length) return;
      const a = known[0], b = last(known), da = pos[r.world].get(b.id) - pos[r.world].get(a.id);
      const slope = Math.abs(da) > 1 ? (pos.Z.get(b.id) - pos.Z.get(a.id)) / da : 0;
      if (known.length === 1 && !r.level && fallMarks.some((i) => offLine(r, [i.x, i.y]) < 40 && Math.abs(cross(r.d, [Math.cos((i.angle * Math.PI) / 180), Math.sin((i.angle * Math.PI) / 180)])) < 0.1 && along(r, [i.x, i.y]) > r.from && along(r, [i.x, i.y]) < r.to)) {
        r.level = true;
        issues.push("Et løp er merket med fall, men har bare høyde i den ene enden. Det er tegnet vannrett.");
      }
      list.filter((n) => !pos.Z.has(n.id)).forEach((n) => {
        const w = pos[r.world].get(n.id);
        if (w === undefined) return;
        pos.Z.set(n.id, pos.Z.get(a.id) + slope * (w - pos[r.world].get(a.id)));
        grew = true;
      });
    });
    if (grew) pos.Z = propagate(pos.Z, edges.Z.filter((e) => !issues.some((t) => t.includes(`Målet ${e.text} mm (høyden)`)))).v;
  }
  // [FASE 6-FIKS] 6z: et vannrett løp med ulik høyde skal være merket med fall. Er det ikke det, kan et mål være feillest.
  const marked = (r) => fallMarks.some((i) => offLine(r, [i.x, i.y]) < 40 && along(r, [i.x, i.y]) > r.from && along(r, [i.x, i.y]) < r.to);
  runs.filter((r) => r.world !== "Z").forEach((r) => {
    const heights = onRun(r).map((n) => pos.Z.get(n.id)).filter((v) => v !== undefined), drop = Math.round(Math.max(...heights) - Math.min(...heights));
    if (heights.length > 1 && drop > 3 && !marked(r)) issues.push(`Et vannrett løp har ${drop} mm forskjell i høyde, men er ikke merket med fall på tegningen. Kontroller høydemålene.`);
  });
  const at = (n) => { const p = AXES.map((a) => pos[a].get(n.id)); return p.every((v) => v !== undefined) ? p : null; };

  graph.links.forEach((l) => { if (!l.symbolsOnly && !at(l.node)) throw new RouteError("Et hjørne mangler mål på tegningen, så ruten kan ikke beregnes."); });

  return { compass, runs, graph, regions, positions, dims, labels, free: free.filter((l) => !used.has(l)), loose, pos, at, onRun, issues, start, covered, info, items, limitX, mto };
}

/**
 * [FASE 4-FIKS] Små avgreininger tegnes uten rørstrek: olet, ventiler og flens rett på hverandre.
 * Linjen går fra hovedrøret til punktet koordinaten peker på, og oleten må ligge på den.
 */
function addSymbolBranches({ blocks, positions, runs, graph }) {
  const olets = positions.filter((x) => x.type === "Weldlet");
  const ends = blocks.filter((b) => [/^[EW] \d{3,}$/, /^[NS] \d{3,}$/, /^EL [+-]?\d{3,}$/].every((x) => b.text.some((t) => x.test(t)))).flatMap((b) => b.targets);
  const own = [...runs];
  olets.forEach((o) => {
    const found = ends.filter((p) => own.every((r) => offLine(r, p) > 3)).flatMap((p) => own.flatMap((h) => Object.entries(ISO).filter(([axis]) => Number(axis) !== h.axis).flatMap(([axis, d]) => {
      const k = cross(d, h.d);
      const start = pointOn(h, 0), x = move(p, d, cross(sub(start, p), h.d) / k);
      const t = along(h, x), length = dist(x, p);
      const olet = o.targets.some((q) => Math.abs(cross(d, sub(q, x))) < 2 && Math.abs(dot(d, sub(q, x))) < 14 && dot(sub(q, x), sub(p, x)) >= -1);
      return length > 15 && length < REACH && t > h.from + 2 && t < h.to - 2 && olet ? [{ p, h, x, axis: Number(axis), d }] : [];
    })));
    if (found.length !== 1) return;
    const [{ p, h, x, axis, d }] = found;
    const n = graph.nodes.filter((m) => m.runs.has(h.i) && !m.kind && dist(m.p, x) < 2).sort((a, b) => dist(a.p, x) - dist(b.p, x))[0] || graph.node(x, h);
    if (n.kind) return;
    const run = { axis, d, offset: cross(d, n.p), pieces: [], i: runs.length };
    [run.from, run.to] = [along(run, n.p), along(run, p)].sort((a, b) => a - b);
    runs.push(run);
    n.runs.add(run.i); n.kind = "branch";
    graph.node(p, run);
    graph.links.push({ kind: "branch", node: n, runs: [h, run], symbolsOnly: true });
  });
}

/** Ventilsymbolet er to halvdeler som møtes i senter. null når det ikke er ett slikt punkt. */
function symbolCentre(thin, run, t0, t1) {
  const parts = thin.filter((s) => s.pts.length >= 4 && s.pts.length <= 7 && same(s.pts[0], last(s.pts), 0.2)).map((s) => {
    const on = [...s.pts, ...s.pts.slice(1).map((p, i) => mid(p, s.pts[i]))].filter((p) => offLine(run, p) < 0.4).map((p) => along(run, p));
    return on.length ? [Math.min(...on), Math.max(...on)] : null;
  }).filter((x) => x && x[1] - x[0] > 4 && x[0] > t0 - 1 && x[1] < t1 + 1);
  const hits = [];
  parts.forEach((a) => parts.forEach((b) => { if (a !== b && Math.abs(a[1] - b[0]) < 0.7) hits.push({ touch: (a[1] + b[0]) / 2, from: a[0], to: b[1] }); }));
  const at = hits.map((h) => h.touch);
  return hits.length && Math.max(...at) - Math.min(...at) < 1 ? hits[0] : null;
}

/** Posisjoner i en tekstblokk: «4/9», «F5 G6 B7», «10», eller støttetag. */
function readPositions(block, mto, boxes) {
  const line = block.lines[0], first = line.str;
  // Posisjoner står i ramme. Tall i sirkel er sveisnumre.
  if (!boxes.some((b) => b.upright && b.x0 <= line.x + 1 && b.x1 >= line.x + line.w - 3 && b.y0 <= line.y - 5 && b.y1 >= line.y - 1 && b.x1 - b.x0 < 250 && b.y1 - b.y0 < 60)) return [];
  const row = (nr) => mto.find((r) => String(r.item_no).split(/[\s,]+/).includes(nr));
  const support = first.match(/^S(\d+)(?:\/\d+)*$/);
  const m = first.match(/^F(\d+)(?: [GB]\d+(?:\/\d+)*)*$/) || first.match(/^(\d{1,3})(?:\/\d+)*$/) || support;
  if (!m) return [];
  const r = row(m[1]);
  if (!r) return [];
  const type = normalizeComponentName(r.component);
  // [FASE 5-FIKS] «1x3/4"ND» i etiketten gir størrelsen når raden i listen mangler den.
  const nd = block.lines.slice(1).map((l) => l.str.match(/^([\d./ ]+)"?x([\d./ ]+)"ND\b/)).find(Boolean);
  const size = !r.size_dn_nps && nd ? normalizeSizeToDN(`${nd[1]}"x${nd[2]}"`) : "";
  if (size) return [{ nr: m[1], row: { ...r, size_dn_nps: size }, type }];
  if (support) return type === "Support" ? [{ nr: m[1], row: r, type, support: true }] : [];
  return ["Valve", "Flange", "Reducer", "Weldlet", "Tee", "Bend", "Plug", "Cap", "Spectacle Blind"].includes(type) ? [{ nr: m[1], row: r, type }] : [];
}


/* ── Deler: fra punkter til komponenter ─────────────────────────── */

// Bygglengde etter ASME B16.9 for konsentrisk overgang, største ende.
const REDUCER_B169 = { 50: 76, 80: 89, 100: 102, 150: 140, 200: 152, 250: 178, 300: 203, 350: 330, 400: 356, 450: 381, 500: 508, 600: 508 };
const LR_SMALL = { 15: 38, 20: 38, 25: 38, 40: 57 }; // samme standard, størrelser som mangler i ASME_BEND_RADIUS_LR
// Senter til ende for T-rør etter ASME B16.9: gjennomløp, og gren per grenstørrelse.
const TEE_B169 = {
  50: { run: 64, 50: 64, 40: 60, 25: 51, 20: 44 }, 80: { run: 86, 80: 86, 50: 76, 40: 73 }, 100: { run: 105, 100: 105, 80: 98, 50: 89, 40: 86 },
  150: { run: 143, 150: 143, 100: 130, 80: 124 }, 200: { run: 178, 200: 178, 150: 168, 100: 156 },
};
const CUT_TOL_MM = 8; // rotåpninger på to sveiser

/** Rørposisjoner er små tall i ramme langs røret, dreid som røret. */
function readPieceLabels({ items, limitX, mto, info, runs }) {
  const frames = info.thin.filter((s) => s.pts.length === 5 && same(s.pts[0], s.pts[4], 0.2) && s.pts.slice(1).every((p, i) => dist(p, s.pts[i]) < 14))
    .map((s) => s.pts.slice(1).reduce((c, p) => [c[0] + p[0] / 4, c[1] + p[1] / 4], [0, 0]));
  return items.filter((i) => i.x < limitX && /^\d$/.test(i.str)).flatMap((i) => {
    const a = (i.angle * Math.PI) / 180;
    const c = [i.x + Math.cos(a) * 2.5 + Math.sin(a) * 3.5, i.y + Math.sin(a) * 2.5 - Math.cos(a) * 3.5];
    if (!frames.some((f) => dist(f, c) < 3)) return [];
    const row = mto.find((r) => String(r.item_no) === i.str && normalizeComponentName(r.component) === "Pipe");
    if (!row) return [];
    const near = runs.map((r) => ({ run: r, t: along(r, c), off: offLine(r, c) })).filter((x) => x.off < 32 && x.t > x.run.from && x.t < x.run.to).sort((x, y) => x.off - y.off)[0];
    return near ? [{ ...near, row }] : [];
  });
}

export function solveIsoRoute(content, mto = []) {
  const ctx = solve(content, mto);
  const { compass, runs, graph, regions, positions, labels, pos, onRun, issues, start, loose } = ctx;
  const dnOf = (row) => normalizeSizeToDN(row?.size_dn_nps || "") || null;
  const placed = new Set(), checks = [];
  const flags = new Map(); // intervall → grunner

  /* 3D-punkter. Skrånende løp har høyde lineært mellom kjente punkter. */
  const origin = AXES.map((a) => pos[a].get(start.id));
  const locate = (r, s) => {
    const list = onRun(r), at = {};
    AXES.forEach((a) => {
      if (a === r.world) { at[a] = s; return; }
      const known = list.filter((n) => pos[a].has(n.id) && pos[r.world].has(n.id));
      const p = known[0] || list.find((n) => pos[a].has(n.id)), q = last(known);
      const run = p && q && pos[r.world].has(p.id) ? pos[r.world].get(q.id) - pos[r.world].get(p.id) : 0;
      at[a] = p ? pos[a].get(p.id) + (Math.abs(run) > 1 ? ((pos[a].get(q.id) - pos[a].get(p.id)) * (s - pos[r.world].get(p.id))) / run : 0) : undefined;
    });
    return AXES.map((a, i) => at[a] - origin[i]);
  };
  const point = (n) => AXES.map((a, i) => pos[a].get(n.id) - origin[i]);

  /* Bend: posisjon ved hjørnet gir størrelse og radius. */
  const bends = new Map();
  graph.links.filter((l) => l.kind === "corner").forEach(({ node: n }) => {
    const nr = positions.find((x) => x.type === "Bend" && x.targets.some((p) => dist(p, n.p) < 6))?.nr
      || labels.find((l) => l.nr && l.targets.some((p) => dist(p, n.p) < 3))?.nr;
    const row = nr && mto.find((r) => String(r.item_no).split(/[\s,]+/).includes(nr) && normalizeComponentName(r.component) === "Bend");
    const dn = row ? parsePrimaryDN(row.size_dn_nps) : null;
    bends.set(n, { nr: row ? nr : "", row: row || null, radius: row && /\bLR\b/.test(row.description || "") ? ASME_BEND_RADIUS_LR[dn] ?? LR_SMALL[dn] ?? null : null });
    if (row) placed.add(nr);
  });

  // Retning ut fra hjørnet langs hvert av de to løpene, og avstanden til bendsveisen. Et bend som
  // er kappet til 89,43° er kortere enn radien.
  graph.links.filter((l) => l.kind === "corner").forEach(({ node: n, runs: pair }) => {
    const c = point(n), bend = bends.get(n);
    bend.dirs = pair.map((r) => {
      const list = onRun(r), way = (list[0] === n ? 1 : -1) * Math.sign(dot(r.d, compass[r.world]));
      const v = locate(r, pos[r.world].get(n.id) + way * 100).map((w, i) => w - c[i]), l = Math.hypot(...v);
      return v.map((w) => w / l);
    });
    bend.turn = Math.PI - Math.acos(bend.dirs[0].reduce((t, v, i) => t + v * bend.dirs[1][i], 0));
    bend.reach = bend.radius && bend.radius * Math.tan(bend.turn / 2);
  });

  /* Stasjoner per løp, med koordinat langs løpets akse. */
  const labelsOnPipe = readPieceLabels(ctx);
  // Sveisen på en avgreining sitter på siden av røret og deler det ikke.
  const onSide = (n) => n.kind === "branch" || positions.some((x) => x.type === "Weldlet" && x.targets.some((p) => dist(p, n.p) < 8));
  const inRegion = (r, a, b) => regions.find((g) => g.run === r && g.nodes.includes(a) && g.nodes.includes(b));
  runs.forEach((r) => {
    r.sign = Math.sign(dot(r.d, compass[r.world]));
    const list = onRun(r);
    const hard = list.filter((n, i) => i === 0 || i === list.length - 1 || (n.weld && !onSide(n)) || (n.kind === "corner") || (regions.some((g) => g.run === r && g.nodes.includes(n)) && !n.centre));
    r.stations = hard.map((n) => ({ n, s: pos[r.world].get(n.id) }));
    const st = r.stations;
    // Første sveis etter et hjørne er enden av bendet.
    [[0, 1], [st.length - 1, st.length - 2]].forEach(([c, w]) => {
      const bend = bends.get(st[c]?.n);
      if (!bend || !st[w] || !st[w].n.weld || dist(st[c].n.p, st[w].n.p) > 35) return;
      (st[w].tangentOf ||= new Set()).add(st[c].n);
      if (!bend.reach || st[c].s === undefined) return;
      const end = st[c].s + (w > c ? 1 : -1) * r.sign * bend.reach;
      // Standardmålet på bendet er sikkert. Et avvikende mål til samme sveis kan ikke stemme.
      if (st[w].s !== undefined && Math.abs(st[w].s - end) > CUT_TOL_MM) issues.push(`Bend pos. ${bend.nr}: tegningen viser ${Math.round(Math.abs(st[w].s - st[c].s))} mm fra hjørnet til et punkt ved bendsveisen, men bendet er ${Math.round(bend.reach)} mm. Standardmålet er brukt.`);
      st[w].s = end;
    });
    r.parts = st.slice(1).map((b, i) => {
      const a = st[i];
      if (a.tangentOf?.has(b.n) || b.tangentOf?.has(a.n)) return { a, b, kind: "bend" };
      return { a, b, kind: inRegion(r, a.n, b.n) ? "symbol" : "pipe", t0: along(r, a.n.p), t1: along(r, b.n.p) };
    });
    r.parts.filter((x) => x.kind === "pipe").forEach((x) => {
      const hits = labelsOnPipe.filter((l) => l.run === r && l.t > x.t0 && l.t < x.t1);
      if (hits.length === 1) { x.row = hits[0].row; x.nr = String(x.row.item_no); placed.add(x.nr); }
    });
  });
  const tees = [];
  graph.links.filter((l) => l.kind === "branch").forEach(({ node: n, runs: [header, branch] }) => {
    const label = positions.find((x) => x.type === "Tee" && x.targets.some((p) => dist(p, n.p) < 8));
    const t = along(header, n.p);
    const main = label && header.parts.find((x) => x.t0 < t && x.t1 > t), side = label && branch.parts.find((x) => x.a.n === n || x.b.n === n);
    if (!main || !side || main.row || main.t1 - main.t0 > 70) return;
    [main, side].forEach((x) => { x.kind = "tee"; x.row = label.row; x.nr = label.nr; x.type = "Tee"; });
    placed.add(label.nr);
    tees.push({ n, header, main, side });
  });
  regions.forEach((g) => {
    const own = g.run.parts.filter((x) => x.kind === "symbol" && g.nodes.includes(x.a.n) && g.nodes.includes(x.b.n));
    const cost = (x, i) => Math.max(x.t0 - i.t, 0, i.t - x.t1) - (x.t1 - x.t0) * 0.001;
    // Hver del tar symbolet pilen står i eller nærmest.
    g.items.flatMap((i) => own.map((x) => ({ i, x, c: cost(x, i) }))).sort((p, q) => p.c - q.c).forEach(({ i, x, c }) => {
      if (x.row || placed.has(i.nr) || c > 6) return;
      x.row = i.row; x.type = i.type; x.nr = i.nr; placed.add(i.nr);
    });
  });

  /* Kjente lengder brukes videre, i fallende sikkerhet. Alt som ikke er målt, flagges. */
  const parts = runs.flatMap((r) => r.parts.map((x) => { x.run = r; return x; }));
  const lengthOf = (x) => (x.a.s === undefined || x.b.s === undefined ? null : Math.abs(x.b.s - x.a.s));
  const note = (x, text) => flags.set(x, [...(flags.get(x) || []), text]);
  const setLength = (x, mm, why) => {
    if ((x.a.s === undefined) === (x.b.s === undefined)) return false;
    const [to, from, way] = x.a.s === undefined ? [x.a, x.b, -1] : [x.b, x.a, 1];
    to.s = from.s + way * x.run.sign * mm;
    to.estimated = !!why || !!from.estimated;
    x.source = why ? "ASME_estimate" : null;
    if (why) note(x, why);
    return true;
  };
  const known = (st) => st.s !== undefined;
  // T-rør: de to gjennomløpsendene ligger like langt fra senter.
  const setTee = ({ n, header, main }, half) => {
    const c = pos[header.world].get(n.id);
    if (c === undefined || (known(main.a) && known(main.b))) return false;
    const from = [main.a, main.b].find(known);
    const mm = from ? Math.abs(from.s - c) : half;
    if (!mm) return false;
    [[main.a, -1], [main.b, 1]].forEach(([st, way]) => { if (!known(st)) { st.s = c + way * header.sign * mm; st.estimated = from ? !!from.estimated : true; } });
    if (!from) { note(main, "Bygglengde etter ASME B16.9. Den er ikke målsatt på tegningen"); main.source = "ASME_estimate"; }
    return true;
  };
  const teeSize = (t) => { const [run, branch] = String(t.main.row.size_dn_nps).split("x").map(parsePrimaryDN); return TEE_B169[run] ? { run: TEE_B169[run].run, branch: TEE_B169[run][branch ?? run] } : {}; };
  const isGap = (x) => x.kind === "symbol" && !x.row && x.t1 - x.t0 < 4;
  const B169 = "Bygglengde etter ASME B16.9. Den er ikke målsatt på tegningen";
  const passes = [
    // Mål mellom to punkter på samme løp gjelder også når det ene punktet først ble kjent nå.
    () => ctx.dims.some((d) => runs.some((r) => {
      const [p, q] = [d.a, d.b].map((n) => r.stations.find((st) => st.n === n));
      if (!p || !q || known(p) === known(q)) return false;
      const [a, b] = along(r, p.n.p) < along(r, q.n.p) ? [p, q] : [q, p];
      return setLength({ a, b, run: r }, d.mm);
    })),
    () => tees.some((t) => (known(t.main.a) || known(t.main.b)) && setTee(t)),
    () => parts.some((x) => x.kind === "pipe" && x.row?.length_mm > 0 && Number(x.row.quantity ?? 1) <= 1 && setLength(x, x.row.length_mm)),
    // Samme rad i materiallisten er samme del, altså samme lengde.
    () => parts.some((x) => x.kind === "symbol" && x.row && x.type !== "Weldlet" && parts.some((y) => y !== x && y.row === x.row && !flags.has(y) && lengthOf(y) && setLength(x, lengthOf(y)))),
    () => {
      const seen = parts.filter((x) => isGap(x) && lengthOf(x) > 0 && lengthOf(x) <= 10).map(lengthOf).sort((a, b) => a - b);
      return seen.length > 0 && parts.some((x) => isGap(x) && setLength(x, seen[Math.floor(seen.length / 2)], "Pakningsåpning som ellers på tegningen"));
    },
    () => tees.some((t) => setTee(t, teeSize(t).run)),
    () => tees.some((t) => teeSize(t).branch && setLength(t.side, teeSize(t).branch, B169)),
    () => parts.some((x) => x.type === "Reducer" && /B16\.9/.test(x.row.description || "") && REDUCER_B169[parsePrimaryDN(x.row.size_dn_nps)] && setLength(x, REDUCER_B169[parsePrimaryDN(x.row.size_dn_nps)], B169)),
    () => parts.some((x) => {
      if (x.type !== "Weldlet") return false;
      const host = runs.find((r) => r !== x.run && [x.a.n, x.b.n].some((n) => n.runs.has(r.i)));
      const od = host && getPipeDimensions(runSize(host))?.od_mm;
      const h = ASME_LENGTHS.Weldlet[parsePrimaryDN(String(x.row.size_dn_nps).split("x")[1] || "")];
      return od && h ? setLength(x, od / 2 + h, "Høyden på avgreiningen er et anslag") : false;
    }),
  ];
  const runSize = (r) => dnOf(r.parts.find((x) => x.kind === "pipe" && x.row)?.row) || dnOf(onRun(r).map((n) => bends.get(n)?.row).find(Boolean)) || null;
  while (passes.some((p) => p())) { /* én ny lengde om gangen, sikreste kilde først */ }

  parts.filter((x) => !x.source && !(x.row?.length_mm > 0) && lengthOf(x) > 10 && !!x.a.estimated !== !!x.b.estimated).forEach((x) => note(x, "Lengden er det som er igjen etter en nabodel med anslått lengde"));

  // Ett rør uten nummer på tegningen og én rad til overs: de hører sammen bare når lengden stemmer.
  const pipeRows = mto.filter((m) => normalizeComponentName(m.component) === "Pipe");
  parts.filter((x) => x.kind === "pipe" && !x.row && lengthOf(x) > 0).forEach((x) => {
    const fits = pipeRows.filter((m) => !placed.has(String(m.item_no)) && dnOf(m) === runSize(x.run) && Math.abs(m.length_mm - lengthOf(x)) <= CUT_TOL_MM);
    if (fits.length === 1) { x.row = fits[0]; x.nr = String(fits[0].item_no); placed.add(x.nr); }
  });

  // Feil fortegn eller null lengde betyr at noe er lest feil.
  const bad = parts.filter((x) => lengthOf(x) !== null && Math.sign(x.b.s - x.a.s) !== x.run.sign && lengthOf(x) > 1);
  if (bad.length) throw new RouteError("Målene gir en rekkefølge som strider mot tegningen, så ruten kan ikke beregnes.");
  parts.filter((x) => x.kind === "pipe" && x.row?.length_mm > 0 && lengthOf(x) !== null).forEach((x) => {
    const diff = Math.abs(lengthOf(x) - x.row.length_mm);
    if (diff > 0.01) checks.push({ label: `Rør pos. ${x.nr}`, expected: x.row.length_mm, actual: Math.round(lengthOf(x)), ok: diff <= CUT_TOL_MM });
    if (diff > CUT_TOL_MM) note(x, `Lengden er ${Math.round(lengthOf(x))} mm etter målene, men ${x.row.length_mm} mm i materiallisten`);
  });

  new Set(pipeRows.map(dnOf).filter(Boolean)).forEach((dn) => {
    const expected = pipeRows.filter((m) => dnOf(m) === dn).reduce((t, m) => t + (m.length_mm || 0), 0);
    const own = parts.filter((x) => x.kind === "pipe" && (dnOf(x.row) || runSize(x.run)) === dn);
    if (!expected || own.some((x) => lengthOf(x) === null)) return;
    const actual = Math.round(own.reduce((t, x) => t + lengthOf(x), 0));
    checks.push({ label: `Sum rør ${dn}`, expected, actual, ok: Math.abs(actual - expected) <= Math.max(expected * 0.005, own.length * 4) });
  });

  const out = [], joints = [];
  const emit = (component, row, a, b, extra = {}, review = []) => out.push({
    component, item_no: extra.nr || "", size_dn_nps: "", schedule: row?.schedule || "", material: row?.material || "", rating: row?.rating || "",
    tag: row?.tag || null, description: row?.description || "", a, b, _extra: [], _lengthSource: "drawing", ...extra, _review: review,
  });
  runs.forEach((r) => {
    const size = runSize(r);
    const reducers = r.parts.filter((x) => x.type === "Reducer");
    r.parts.forEach((x) => {
      const len_mm = lengthOf(x);
      if (x.kind === "bend" || (x.kind === "tee" && tees.some((t) => t.side === x))) return;
      const where = x.nr ? `pos. ${x.nr}` : "en del uten posisjon";
      if (len_mm === null) { issues.push(`${x.kind === "pipe" ? "Rør" : x.row ? normalizeComponentName(x.row.component) : "Del"} (${where}) mangler mål og er ikke tegnet.`); return; }
      const a = locate(r, x.a.s), b = locate(r, x.b.s);
      if (![...a, ...b].every(Number.isFinite)) { issues.push(`Plasseringen av ${where} kunne ikke beregnes. Delen er ikke tegnet.`); return; }
      if (len_mm < 0.5) return;
      if (x.kind === "symbol" && !x.row) {
        if (len_mm <= 10) joints.push([a, b]); // pakning
        else issues.push(`Et symbol på ${Math.round(len_mm)} mm kunne ikke knyttes til materiallisten. Det er ikke tegnet.`);
        return;
      }
      const type = x.kind === "pipe" ? "Pipe" : x.type;
      const review = [...(flags.get(x) || [])];
      let own = x.row ? x.row.size_dn_nps : size;
      // Uten egen rad er størrelsen ukjent når løpet har en overgang.
      if (type === "Pipe" && !x.row && reducers.length) own = null;
      if (!own) review.push("Størrelsen går ikke fram av tegningen");
      const tee = tees.find((t) => t.main === x);
      if (tee) {
        const end = tee.side.a.n === tee.n ? tee.side.b : tee.side.a;
        const branch = known(end) ? locate(tee.side.run, end.s) : null;
        if (!branch) review.push("Lengden på grenen er ukjent og er ikke tegnet");
        emit("Tee", x.row, a, b, { nr: x.nr, size_dn_nps: own, length_mm: Math.round(len_mm * 10) / 10, _lengthSource: x.source || "drawing", centre: point(tee.n), _extra: branch ? [branch] : [] }, [...review, ...(flags.get(tee.side) || [])]);
        return;
      }
      let [p, q] = [a, b];
      if (type === "Weldlet" && graph.links.some((l) => l.kind === "branch" && l.node === x.b.n)) [p, q] = [b, a];
      emit(type, x.row, p, q, { nr: x.nr, size_dn_nps: own || "", length_mm: Math.round(len_mm * 10) / 10, _lengthSource: x.source || "drawing" }, review);
    });
  });
  bends.forEach(({ row, radius, nr, dirs, turn, reach }, n) => {
    const link = graph.links.find((l) => l.node === n && l.kind === "corner");
    const c = point(n);
    const ends = dirs.map((d, k) => {
      const r = link.runs[k], e = r.stations[0].n === n ? r.stations[1] : r.stations[r.stations.length - 2];
      const end = radius ? c.map((v, i) => v + d[i] * reach) : c;
      // To bend sveist rett sammen møtes i samme sveis, selv om målene avviker noen millimeter.
      if (e.tangentOf?.has(n) && e.s !== undefined) joints.push([end, locate(r, e.s)]);
      return end;
    });
    emit("Bend", row, ends[0], ends[1], {
      nr,
      size_dn_nps: row?.size_dn_nps || runSize(link.runs[0]) || "", length_mm: null, _lengthSource: "bend_zero_length",
      bend_angle_deg: Math.round((turn * 18000) / Math.PI) / 100, ...(radius ? { centre: c } : {}),
    }, radius ? [] : ["Bendradius går ikke fram av materiallisten. Bendet er tegnet som et punkt"]);
  });

  /* Sikkerhetsventil på enden: brukes bare når «MM»-målene og koordinaten på utløpet stemmer. */
  ctx.free.forEach((l) => {
    const target = [l.E, l.N, l.Z].map((v, i) => v - origin[i]);
    const row = mto.find((m) => /relief|safety/i.test(m.description || "") && normalizeComponentName(m.component) === "Valve");
    const nr = row && String(row.item_no).split(/[\s,]+/)[0];
    const end = runs.flatMap((r) => [r.stations[0], last(r.stations)].map((s) => ({ r, s }))).find(({ r, s }) => s.s !== undefined && !s.n.kind && loose.some((x) => x.targets.some((p) => dist(p, s.n.p) < 25)) && (() => {
      const e = locate(r, s.s), d = target.map((v, i) => v - e[i]), k = AXES.indexOf(r.world);
      const side = Math.hypot(...d.filter((_, i) => i !== k));
      const near = loose.filter((x) => x.targets.some((p) => dist(p, s.n.p) < 25)).map((x) => x.mm);
      return near.some((m) => Math.abs(m - Math.abs(d[k])) <= 6) && near.some((m) => Math.abs(m - side) <= 2);
    })());
    if (!end || !row || placed.has(nr)) return;
    const e = locate(end.r, end.s.s), k = AXES.indexOf(end.r.world);
    const up = loose.map((x) => x.mm).sort((p, q) => Math.abs(p - Math.abs(target[k] - e[k])) - Math.abs(q - Math.abs(target[k] - e[k])))[0];
    checks.push({ label: "Koordinat på utløpet", expected: 0, actual: Math.round(Math.abs(Math.abs(target[k] - e[k]) - up)), ok: true });
    placed.add(nr);
    emit("Valve", row, e, target, { nr, size_dn_nps: row.size_dn_nps, length_mm: Math.round(Math.abs(target[k] - e[k])), centre: e.map((v, i) => (i === k ? target[k] : v)) });
    l.used = true;
  });

  /* Støtter står på et målsatt punkt. */
  positions.filter((x) => x.support).forEach((x) => {
    if (placed.has(x.nr)) return;
    const n = x.targets.flatMap((p) => graph.nodes.filter((m) => dist(m.p, p) < 4)).find((m) => AXES.every((a) => pos[a].has(m.id)));
    if (!n) { issues.push(`Støtte pos. ${x.nr} mangler mål og er ikke tegnet.`); return; }
    placed.add(x.nr);
    const p = point(n);
    emit("Support", x.row, p, p, { nr: x.nr, size_dn_nps: x.row.size_dn_nps || "", length_mm: null, _lengthSource: "marker" });
  });

  /* [FASE 5-FIKS] Plugg i den frie enden av en gren. Plassen er kjent, lengden er det ikke. */
  positions.filter((x) => x.type === "Plug" && !placed.has(x.nr)).forEach((x) => {
    const ends = runs.flatMap((r) => [[r.parts[0], "a", -1], [last(r.parts), "b", 1]].map(([part, side, way]) => ({ r, part, st: part?.[side], way })))
      .filter(({ r, part, st, way }) => part?.type === "Flange" && !st.n.kind && known(st) && lengthOf(part) !== null
        && x.targets.some((p) => { const out = (along(r, p) - along(r, st.n.p)) * way; return offLine(r, p) < 8 && out > -3 && out < 16; }));
    if (ends.length !== 1) return;
    const [{ r, st }] = ends, p = locate(r, st.s);
    if (!p.every(Number.isFinite)) return;
    placed.add(x.nr);
    emit("Plug", x.row, p, p, { nr: x.nr, size_dn_nps: x.row.size_dn_nps || "", length_mm: null, _lengthSource: "marker" }, ["Lengden er ikke oppgitt på tegningen"]);
  });

  // Deler i listen som hører til i en rørmodell, men som ikke ble plassert.
  const missing = mto.filter((r) => ["Pipe", "Bend", "Valve", "Flange", "Reducer", "Weldlet", "Tee"].includes(normalizeComponentName(r.component)))
    .flatMap((r) => String(r.item_no).split(/[\s,]+/).filter((nr) => nr && !placed.has(nr)).map((nr) => ({ nr, row: r })));

  addHiddenGaskets(out, joints, mto);
  // [FASE 5-FIKS] Avgreiningen på ventilen står på en annen linje og er ikke tegnet her.
  out.filter((c) => c.component === "Valve" && !c.centre).forEach((c) => {
    const dn = valveBranchDN(c);
    if (dn) c._review.push(`Ventilen har en avgreining på DN${dn} som ikke vises i 3D`);
  });

  // Startdelen først, så går ruten fra koordinaten på tegningen.
  const s0 = point(start);
  out.sort((x, y) => Math.min(...[y.a, y.b].map((p) => (Math.hypot(...p.map((v, i) => v - s0[i])) < 1 ? -1 : 0))) * -1 - Math.min(...[x.a, x.b].map((p) => (Math.hypot(...p.map((v, i) => v - s0[i])) < 1 ? -1 : 0))) * -1);
  const components = connect(out, joints).map(({ a, b, _nodes, _extra, _review, nr, ...c }) => ({
    ...c, item_no: nr || "",
    start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2], direction: axisDirection(a, b),
    ...(_extra.length ? { branch_points: _extra } : {}),
    ...(c.connects_from !== "START" && c.connects_from !== "ORPHAN" ? { _connectionVerified: true } : {}),
    ...(_review.length ? { _needsReview: true, _reviewReasons: _review } : {}),
  }));
  return { components, warnings: issues, checks, missing, origin: { x: origin[0], y: origin[1], z: origin[2] } };
}

/**
 * [FASE 5-FIKS] Målet går noen ganger til flensen i stedet for til ventilen, så den ene pakningen
 * havner i ventillengden. Rettes bare når materiallisten har to like pakninger og flensene er like lange.
 */
export function addHiddenGaskets(out, joints, mto) {
  const apart = (p, q) => Math.hypot(...p.map((v, i) => v - q[i]));
  const flanges = out.filter((c) => c.component === "Flange" && c.length_mm > 0 && !c._review.length);
  out.filter((c) => c.component === "Valve" && !c.centre && c.length_mm > 0).forEach((valve) => {
    const dn = parsePrimaryDN(valve.size_dn_nps);
    if (!dn || !mto.some((r) => /^gasket/i.test(r.component || "") && parsePrimaryDN(r.size_dn_nps) === dn && Number(r.quantity) >= 2)) return;
    const sides = ["a", "b"].map((end) => flanges.filter((f) => parsePrimaryDN(f.size_dn_nps) === dn)
      .map((flange) => ({ end, flange, gap: Math.min(apart(valve[end], flange.a), apart(valve[end], flange.b)) }))
      .sort((x, y) => x.gap - y.gap)[0]).filter((x) => x && x.gap <= 10);
    if (sides.length !== 2 || sides[0].flange === sides[1].flange) return;
    const [shut, open] = sides.sort((x, y) => x.gap - y.gap);
    if (shut.gap > 0.5 || open.gap < 1 || Math.abs(shut.flange.length_mm - open.flange.length_mm) > 1.5) return;
    const from = valve[shut.end], to = valve[open.end], l = apart(from, to);
    const moved = from.map((v, i) => v + ((to[i] - v) * open.gap) / l);
    joints.push([from, moved]);
    valve[shut.end] = moved;
    valve.length_mm = Math.round((l - open.gap) * 10) / 10;
    valve._review.push(`Pakningen på ${Math.round(open.gap)} mm er trukket fra lengden, fordi materiallisten har to like pakninger`);
  });
}
