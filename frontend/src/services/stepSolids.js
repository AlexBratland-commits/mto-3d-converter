import { arcPoints, branchSize, orient, toSegments } from "./cadSegments.js";
import { pointOf } from "./fittings.js";
import { getVector } from "./geometryEngine.js";
import { flangeClass, flangeSize } from "./flangeStandard.js";
import { parsePrimaryDN, PIPE_STANDARDS } from "./parseUtils.js";
import { insertGaskets, resolveParts } from "./pcfExport.js";

/* ================================================================
   [FASE 6-FIKS] STEP med ekte former: bend som bue, overgang som kjegle
   og flenser med skive og hals etter ASME B16.5.
   ================================================================ */

const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (v) => Math.hypot(...v);
const unit = (v) => { const n = size(v); return v.map((x) => x / n); };
const across = (d) => unit(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
const real = (v) => { const n = Math.round(v * 1e7) / 1e7 + 0, s = String(n); return /e/i.test(s) ? "0." : s.includes(".") ? s : `${s}.`; };
const text = (v) => String(v ?? "").normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/['\\]/g, "");
const NAMES = { Pipe: "Ror", Bend: "Bend", Tee: "T-stykke", Flange: "Flens", Valve: "Ventil", Reducer: "Overgang", Nipple: "Nippel", Gasket: "Pakning", Weld: "Sveis", "Spectacle Blind": "Spectacle blind" };

/** Skriver legemer med eksakte flater. Hver flate deler kanter med naboen, så legemet er lukket. */
function writer() {
  const lines = [];
  const e = (body) => { lines.push(`#${lines.length + 1}=${body};`); return `#${lines.length}`; };
  const point = (p) => e(`CARTESIAN_POINT('',(${p.map(real).join(",")}))`);
  const direction = (d) => e(`DIRECTION('',(${d.map(real).join(",")}))`);
  const place = (p, axis, ref) => e(`AXIS2_PLACEMENT_3D('',${point(p)},${direction(axis)},${direction(ref)})`);
  const ring = (p, axis, ref, r) => { const v = e(`VERTEX_POINT('',${point(add(p, ref, r))})`); return { v, r, edge: e(`EDGE_CURVE('',${v},${v},${e(`CIRCLE('',${place(p, axis, ref)},${real(r)})`)},.T.)`) }; };
  const way = (edge, same) => e(`ORIENTED_EDGE('',*,*,${edge},${same ? ".T." : ".F."})`);
  const loop = (...edges) => e(`EDGE_LOOP('',(${edges.join(",")}))`);
  const face = (surface, same, outer, inner = null) => e(`ADVANCED_FACE('',(${[e(`FACE_OUTER_BOUND('',${outer},.T.)`), ...(inner ? [e(`FACE_BOUND('',${inner},.T.)`)] : [])].join(",")}),${surface},${same ? ".T." : ".F."})`);
  const solid = (name, faces) => e(`MANIFOLD_SOLID_BREP('${text(name)}',${e(`CLOSED_SHELL('',(${faces.join(",")}))`)})`);
  const side = (surface, a, b, seam) => face(surface, true, loop(way(a.edge, true), way(seam, true), way(b.edge, false), way(seam, false)));
  const cap = (p, axis, ref, a, outwards) => face(e(`PLANE('',${place(p, axis, ref)})`), outwards, loop(way(a.edge, outwards)));

  /** Rotasjonslegeme langs en akse. `profile` er [avstand, radius] fra start til slutt. */
  const revolve = (name, start, dir, steps) => {
    const profile = steps.filter(([t, r], i) => !i || t !== steps[i - 1][0] || r !== steps[i - 1][1]); // [FASE 6-FIKS] 6z: et trinn uten høyde gir en flate uten areal
    const ref = across(dir), at = (t) => add(start, dir, t);
    const rings = profile.map(([t, r]) => ring(at(t), dir, ref, r));
    const faces = [cap(start, dir, ref, rings[0], false)];
    for (let i = 1; i < profile.length; i++) {
      const [t0, r0] = profile[i - 1], [t1, r1] = profile[i], a = rings[i - 1], b = rings[i];
      if (t0 === t1) { // trinn: ring mellom to radier
        const grows = r1 > r0, big = grows ? b : a, little = grows ? a : b;
        faces.push(face(e(`PLANE('',${place(at(t0), dir, ref)})`), !grows, loop(way(big.edge, !grows)), loop(way(little.edge, grows))));
        continue;
      }
      const along = unit(sub(add(at(t1), ref, r1), add(at(t0), ref, r0)));
      const seam = e(`EDGE_CURVE('',${a.v},${b.v},${e(`LINE('',${point(add(at(t0), ref, r0))},${e(`VECTOR('',${direction(along)},1.)`)})`)},.T.)`);
      const low = r1 > r0;
      const surface = r0 === r1 ? e(`CYLINDRICAL_SURFACE('',${place(at(t0), dir, ref)},${real(r0)})`)
        : e(`CONICAL_SURFACE('',${place(at(low ? t0 : t1), low ? dir : dir.map((v) => -v), ref)},${real(Math.min(r0, r1))},${real(Math.atan(Math.abs(r1 - r0) / (t1 - t0)))})`);
      faces.push(side(surface, a, b, seam));
    }
    faces.push(cap(at(profile.at(-1)[0]), dir, ref, rings.at(-1), true));
    return solid(name, faces);
  };

  /** Bend: en del av en torus fra a til b, med tangentene møttes i hjørnet. */
  const bend = (name, a, corner, b, r) => {
    const arc = arcPoints(a, corner, b);
    if (!arc || arc.radius <= r) return null;
    const u = unit(sub(corner, a)), w = unit(sub(b, corner)), normal = unit(cross(u, w));
    const inwards = unit(cross(normal, u)), centre = add(a, inwards, arc.radius);
    const x0 = unit(sub(a, centre)), x1 = unit(sub(b, centre));
    const first = ring(a, u, x0, r), last = ring(b, w, x1, r);
    const seam = e(`EDGE_CURVE('',${first.v},${last.v},${e(`CIRCLE('',${place(centre, normal, x0)},${real(arc.radius + r)})`)},.T.)`);
    const surface = e(`TOROIDAL_SURFACE('',${place(centre, normal, x0)},${real(arc.radius)},${real(r)})`);
    return solid(name, [cap(a, u, x0, first, false), side(surface, first, last, seam), cap(b, w, x1, last, true)]);
  };
  return { e, revolve, bend, lines };
}

const MARKS = new Set(["Support", "DeckPenetration", "Weldlet", "Instrument"]);
const odOf = (dn) => PIPE_STANDARDS.find((s) => Number(s.dn) === dn)?.od_mm || null;

export function toStep(source = [], { fileName = "MTO_Export.stp", now = new Date() } = {}) {
  const components = insertGaskets(source || []), notes = new Map();
  const note = (kind, c) => notes.set(kind, [...(notes.get(kind) || []), c.id]);
  const extra = []; // [FASE 6-FIKS] 6t: alt PCF-en varsler om, gjelder også her
  const turned = new Map(components.map((c) => [c.id, orient(c, components)]));
  const parts = resolveParts(components, (c, what) => { if (/overlapper/.test(what)) note("overlap", c); else if (!/Utelatt|er utelatt/.test(what)) extra.push(`${NAMES[c.component] || c.component} nr. ${c.id}: ${what}`); else if (/mangler plassering/.test(what)) note("place", c); });
  const w = writer(), solids = [], keep = (ref) => { if (ref) solids.push(ref); };

  const product = w.e("APPLICATION_CONTEXT('configuration controlled 3D design of mechanical parts and assemblies')");
  w.e(`APPLICATION_PROTOCOL_DEFINITION('international standard','config_control_design',1994,${product})`);
  const definition = w.e(`PRODUCT_DEFINITION('design','',${w.e(`PRODUCT_DEFINITION_FORMATION('','',${w.e(`PRODUCT('MTO 3D Export','MTO 3D Export','',(${w.e(`PRODUCT_CONTEXT('',${product},'mechanical')`)}))`)})`)},${w.e(`PRODUCT_DEFINITION_CONTEXT('',${product},'design')`)})`);
  const shape = w.e(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);
  const mm = w.e("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))"), rad = w.e("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))"), sr = w.e("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())");
  const exact = w.e(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-3),${mm},'distance_accuracy_value','confusion accuracy')`);
  const context = w.e(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${exact}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr}))REPRESENTATION_CONTEXT('','3D'))`);

  const straight = (name, a, b, r, r2 = r) => { const d = sub(b, a), l = size(d); if (l > 0.5) keep(w.revolve(name, a, unit(d), [[0, r], [l, r2]])); };
  const radius = (c, dn) => { const od = odOf(dn); if (!od) note("size", c); return od ? od / 2 : null; };

  parts.forEach((p) => {
    const { c } = p, name = `${NAMES[p.component] || p.component} ${c.size_dn_nps || ""} nr ${c.id}`;
    if (p.gone || (MARKS.has(p.component) && !p.dir)) return;
    if (!p.dir && !p.ends) { if (["Bend", "Tee"].includes(p.component)) note("corner", c); return; }
    const r = radius(c, p.dn || p.ends?.[0].dn);
    if (!r) return;
    if (p.ends) {
      if (p.component === "Bend") {
        // [FASE 6-FIKS] 6t: er den ene enden kortet, går buen til den korteste og resten er rett. Bendet skal aldri bli borte uten beskjed.
        const [a, b] = p.ends.map((x) => x.p), [la, lb] = [a, b].map((x) => size(sub(x, p.centre))), reach = Math.min(la, lb);
        const on = (x, l) => (l - reach > 0.5 ? add(p.centre, unit(sub(x, p.centre)), reach) : x), [a1, b1] = [on(a, la), on(b, lb)];
        const made = reach > 0.5 ? w.bend(name, a1, p.centre, b1, r) : null;
        if (!made) { note("arc", c); return; }
        keep(made);
        if (a1 !== a) straight(`${name} ende`, a, a1, r);
        if (b1 !== b) straight(`${name} ende`, b1, b, r);
        return;
      }
      straight(name, p.ends[0].p, p.ends[1].p, r);
      p.branches.forEach((b) => straight(`${name} gren`, p.centre, b.p, (odOf(b.dn) || 2 * r) / 2));
      return;
    }
    if (Array.isArray(c.centre)) { // målte deler fra PCF og CAD
      const made = p.component === "Bend" ? w.bend(name, p.a, c.centre, p.b, r) : null;
      if (made) { keep(made); return; }
      toSegments([c]).forEach((s) => straight(name, pointOf(s, "start"), pointOf(s, "end"), (odOf(parsePrimaryDN(branchSize(s)?.size_dn_nps)) || 2 * r) / 2));
      return;
    }
    if (p.component === "Reducer" && p.sizes[1] && odOf(p.sizes[1])) {
      const r2 = odOf(p.sizes[1]) / 2, flip = turned.get(c.id)?._smallAtStart;
      straight(name, p.a, p.b, flip ? r2 : r, flip ? r : r2);
      return;
    }
    if (p.component === "Weldlet" && odOf(p.sizes[1])) { straight(name, p.a, p.b, odOf(p.sizes[1]) / 2); return; }
    if (p.component === "Valve") { // flensene på ventilen følger flensen den er skrudd til
      const faceAt = (at) => { const f = parts.find((q) => q.component === "Flange" && !q.gone && q.dir && q.dn === p.dn && [q.a, q.b].some((x) => size(sub(x, at)) <= 7)); return f && flangeSize(f.dn, flangeClass(f.c.rating, f.c.description)); };
      // Omhylling etter databladet: huset rundt røret, og spindel med ratt eller aktuator ut til oppgitt høyde.
      const own = c._valve || {}, body = Math.max(r, (Number(own.body) || 0) / 2), top = Number(own.height) || 0;
      if (top > 0) {
        const to = getVector(own.direction), middle = add(p.a, p.dir, p.len / 2);
        if (to && Math.abs(to.reduce((n, v, i) => n + v * p.dir[i], 0)) < 0.01) straight(`${name} spindel`, middle, add(middle, to, top), (Number(own.wheel) || 2 * r) / 2);
        else note("spindle", c);
      }
      const [a, b] = [faceAt(p.a), faceAt(p.b)], [ta, tb] = [a?.thick || 0, b?.thick || 0];
      // [FASE 6-FIKS] 6z: på en kort ventil er det ikke plass til flenser og hus. Huset fra databladet tegnes da alene.
      if (body > r && (!(ta + tb) || ta + tb >= 0.8 * p.len)) { straight(name, p.a, p.b, body); return; }
      if (ta + tb > 0 && ta + tb < 0.8 * p.len) {
        keep(w.revolve(name, p.a, p.dir, [...(a ? [[0, a.od / 2], [ta, a.od / 2]] : []), [ta, body], [p.len - tb, body], ...(b ? [[p.len - tb, b.od / 2], [p.len, b.od / 2]] : [])]));
        return;
      }
    }
    const flange = p.component === "Flange" ? flangeSize(p.dn, flangeClass(c.rating, c.description)) : null;
    if (p.component === "Flange" && !flange) note("class", c);
    if (!flange) { straight(name, p.a, p.b, r); return; }
    // Skiven står mot skjøten. Halsen går ned til rørets diameter.
    const total = p.len, blind = /BLIND|\bBLD\b/i.test(c.description || ""), front = turned.get(c.id)?._face;
    const disc = blind ? total : Math.min(total, flange.thick), cone = Math.min(total, Math.max(flange.long, disc));
    // Tykkelsen på en ytterste blindflens står ikke på tegningen, men følger av størrelse og trykklasse.
    if (blind && /ytterste flensen/.test((c._reviewReasons || []).join())) { straight(name, p.a, add(p.a, p.dir, flange.thick), flange.od / 2); return; }
    if (total - disc < 1) { straight(name, p.a, p.b, flange.od / 2); return; }
    if (!front) { note("face", c); straight(name, p.a, p.b, r); return; }
    const profile = [[0, flange.od / 2], [disc, flange.od / 2], [disc, flange.hub / 2], [cone, r], ...(total - cone > 1 ? [[total, r]] : [])];
    if (total - cone <= 1) profile[3][0] = total;
    const [from, dir] = front === "start" ? [p.a, p.dir] : [p.b, p.dir.map((v) => -v)];
    keep(w.revolve(name, from, dir, profile));
  });

  const say = { arc: (n) => `${n} bend fikk ikke plass til buen og er ikke tegnet.`, place: (n) => `${n} ${n === 1 ? "del" : "deler"} mangler plassering og er ikke med.`, spindle: (n) => `${n} ${n === 1 ? "ventil" : "ventiler"} har høyde, men mangler gyldig retning. Spindelen er ikke tegnet.`, class: (n) => `${n} ${n === 1 ? "flens" : "flenser"} har rørets diameter, fordi trykklassen ikke er kjent.`, face: (n) => `${n} ${n === 1 ? "flens" : "flenser"} har rørets diameter, fordi det er ukjent hvilken vei skiven står.`, size: (n) => `${n} ${n === 1 ? "del" : "deler"} mangler rørstørrelse og er ikke med.`, corner: (n) => `${n} bend eller T-stykker mangler standardmål. Rørene møtes i hjørnet.`, overlap: (n) => `${n} ${n === 1 ? "del" : "deler"} har for lite plass og overlapper naboen.` };
  const warnings = [...[...notes].map(([kind, ids]) => say[kind](new Set(ids).size)), ...new Set(extra)];
  if (!solids.length) return { text: null, warnings };
  w.e(`SHAPE_DEFINITION_REPRESENTATION(${shape},${w.e(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${solids.join(",")}),${context})`)})`);
  const head = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('STEP solid pipe export from MTO.flow'),'2;1');\nFILE_NAME('${text(fileName)}','${now.toISOString()}',(''),(''),'MTO.flow','','');\nFILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));\nENDSEC;\nDATA;\n`;
  return { text: `${head}${w.lines.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`, warnings };
}
