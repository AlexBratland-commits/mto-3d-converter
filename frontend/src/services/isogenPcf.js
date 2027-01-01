import { normalizeSizeToDN, PIPE_STANDARDS } from "./parseUtils.js";

/* ================================================================
   [FASE 3e] F8: ekte ISOGEN-PCF (PIPE / END-POINT / CENTRE-POINT).
   100 % deterministisk. Hva som henger sammen avgjøres av sammenfallende
   punkter, aldri av rekkefølgen i filen.
   ================================================================ */

const JOIN_MM = 1; // punkter nærmere enn dette er samme punkt

const TYPES = [
  [/^PIPE(-FIXED|-BLOCK.*)?$/, "Pipe"],
  [/^(ELBOW|BEND)/, "Bend"],
  [/^(TEE|CROSS)/, "Tee"],
  [/^OLET/, "Weldlet"],
  [/^(FLANGE|LAPJOINT)/, "Flange"],
  [/^REDUCER/, "Reducer"],
  [/^VALVE/, "Valve"],
  [/^INSTRUMENT/, "Instrument"],
  [/^SUPPORT/, "Support"],
  [/^CAP/, "Cap"],
  [/^(COUPLING|UNION|FILTER|TRAP|MISC-COMPONENT|CLAMP|PLUG)/, null], // beholder navnet fra filen
];
// Ikke egne deler i modellen. Endepunktene brukes likevel til å koble det som sitter på hver side.
const PASS_THROUGH = /^(GASKET|WELD|BOLT)/;

const SCALE = { MM: 1, "MM-HUNDREDTHS": 0.01, INCH: 25.4 };

export const isIsogenPcf = (text) => /^\s*(END-POINT|CENTRE-POINT|CO-ORDS)\s/m.test(text) && !/^\s*\/(PI|PIPELINE)\b/m.test(text);

const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);
const dist = (a, b) => len(sub(a, b));
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

/** Deler filen i poster: nøkkelord i kolonne 0, attributter innrykket. */
function readRecords(text) {
  const records = [];
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    const [, indent, key, value] = line.match(/^(\s*)(\S+)\s*(.*?)\s*$/);
    if (!indent) records.push({ key: key.toUpperCase(), value, attrs: [] });
    else records[records.length - 1]?.attrs.push([key.toUpperCase(), value]);
  });
  return records;
}

function boreToSize(raw, unit) {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n) || n <= 0) return null;
  if (unit === "INCH" || unit === "INCH-SIXTEENTH") {
    const dn = normalizeSizeToDN(`${unit === "INCH" ? n : n / 16}"`);
    return /^DN\d+$/.test(dn) ? dn : null;
  }
  if (unit !== "MM") return null;
  // Noen systemer skriver nominell DN, andre ytterdiameter. Bare eksakte treff godtas.
  const hit = PIPE_STANDARDS.find((p) => Number(p.dn) === n) || PIPE_STANDARDS.find((p) => Math.abs(p.od_mm - n) < 0.5);
  return hit ? `DN${hit.dn}` : null;
}

// Himmelretning når delen er innen 5° fra en akse. Ellers null – retningen ligger uansett i koordinatene.
export function axisDirection(a, b) {
  const d = sub(b, a), l = len(d);
  if (l < JOIN_MM) return null;
  const i = [0, 1, 2].find((k) => Math.abs(d[k]) / l > Math.cos((5 * Math.PI) / 180));
  return i === undefined ? null : [["E", "W"], ["N", "S"], ["UP", "DOWN"]][i][d[i] > 0 ? 0 : 1];
}

const describe = (description) => ({
  rating: (description.match(/\bCL(?:ASS)?\.?\s?\d{3,4}\b|\b\d{3,4}\s?(?:LBS?\b|#)/i) || [""])[0],
  material: (description.match(/\bA\d{3}\b(?:\s+(?:GR\.?\s*)?[A-Z]{0,3}\d*[A-Z]?\b)?/i) || [""])[0].trim(),
  schedule: (description.match(/\bSCH\.?\s?\d{2,3}S?\b|\bS-?\d{2,3}S?\b/i) || [""])[0],
});

function buildPart(record, ctx) {
  const { key, attrs } = record;
  const get = (...names) => attrs.find(([k, v]) => names.includes(k) && v)?.[1] ?? null;
  const point = (value) => {
    const n = value.split(/\s+/);
    const p = n.slice(0, 3).map((v) => (v === undefined || v === "" ? NaN : Number(v) * ctx.scale));
    if (p.length < 3 || !p.every(Number.isFinite)) return null;
    return { p, bore: n[3] ? boreToSize(n[3], ctx.boreUnit) : null, rawBore: n[3] || null };
  };
  const all = (re) => attrs.filter(([k]) => re.test(k)).map(([, v]) => point(v)).filter(Boolean);
  const ends = all(/^END-POINT$/), branches = all(/^BRANCH\d-POINT$/), centre = all(/^CENTRE-POINT$/)[0] || null, at = all(/^CO-ORDS$/)[0] || null;
  if (PASS_THROUGH.test(key)) return { skip: true, key: key.match(PASS_THROUGH)[1], points: ends.map((e) => e.p) };

  const rule = TYPES.find(([re]) => re.test(key));
  if (!rule) return null;
  const component = rule[1] || key.charAt(0) + key.slice(1).toLowerCase().replace(/-/g, " ");
  const label = `${key}${get("ITEM-CODE") ? ` ${get("ITEM-CODE")}` : ""}`;
  const review = [];

  let a, b, extra = [];
  if (component === "Weldlet") { a = centre; b = branches[0] || ends[0] || null; }
  else if (component === "Support") { a = at || centre || ends[0]; b = a; }
  else { [a, b] = ends; b = b || (centre && a && dist(centre.p, a.p) >= JOIN_MM ? centre : a); extra = [...ends.slice(2), ...branches]; }
  if (!a || !b) { ctx.warnings.push(`${label}: mangler gyldige koordinater og er utelatt.`); return null; }

  const bores = [a, b, ...extra].filter((x) => x.rawBore);
  const sizes = [...new Set(bores.map((x) => x.bore).filter(Boolean))];
  if (bores.some((x) => !x.bore)) review.push(`Ukjent rørstørrelse i filen: ${bores.find((x) => !x.bore).rawBore}`);
  if (!sizes.length && component !== "Support") review.push("Størrelse mangler i filen");
  const order = (s) => Number(s.slice(2));
  const size = component === "Tee" || component === "Reducer" ? sizes.sort((x, y) => order(y) - order(x)).slice(0, 2).join("x") : sizes[0] || "";

  const itemCode = get("ITEM-CODE");
  const description = get("ITEM-DESCRIPTION", "DESCRIPTION") || ctx.materials.get(itemCode) || "";
  const part = {
    component, size_dn_nps: size, sub_type: get("SKEY") || undefined, item_code: itemCode, description,
    tag: get("TAG", "NAME") || null, ...describe(description), _lengthSource: "pcf", _centre: centre?.p || null, _extra: extra.map((x) => x.p),
    // [FASE 6-FIKS] 6z: det som trengs for å skrive samme del ut igjen.
    pcf_type: key, _pcfComponent: component, _ends: [a, b].map((x) => Number(x.bore?.slice(2)) || null), _branches: extra.map((x) => Number(x.bore?.slice(2)) || null),
    a: a.p, b: b.p, line_no: ctx.line, _review: review,
  };

  const span = dist(a.p, b.p);
  if (component === "Bend") {
    part._lengthSource = "bend_zero_length";
    part.length_mm = null;
    const rawAngle = Number(get("ANGLE"));
    // ISOGEN skriver hundredels grader (9000 = 90°).
    const stated = Number.isFinite(rawAngle) && rawAngle > 0 ? (rawAngle > 360 ? rawAngle / 100 : rawAngle) : null;
    let angle = null;
    if (centre && span >= JOIN_MM) {
      const u = sub(centre.p, a.p), v = sub(b.p, centre.p);
      if (len(u) > 0 && len(v) > 0) angle = (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / len(u) / len(v)))) * 180) / Math.PI;
    }
    if (angle !== null && stated !== null && Math.abs(angle - stated) > 1) review.push(`Bendvinkel: ${angle.toFixed(1)}° i koordinatene, ${stated}° i filen`);
    if (angle === null) review.push("Bend uten senterpunkt. Buen kan ikke beregnes");
    part.bend_angle_deg = angle !== null ? Math.round(angle * 100) / 100 : stated;
  } else {
    part.length_mm = component === "Support" || span < JOIN_MM ? null : Math.round(span * 100) / 100;
    if (part.length_mm === null) part._lengthSource = "marker";
  }
  return part;
}

/** Punktindeks med toleranse, slik at store filer ikke gir n²-søk. */
function createNodes() {
  const cells = new Map(), nodes = [], parent = [];
  const cell = (v) => Math.floor(v / JOIN_MM);
  const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
  const node = (p) => {
    const c = p.map(cell);
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      const hit = (cells.get(`${c[0] + x},${c[1] + y},${c[2] + z}`) || []).find((i) => dist(nodes[i], p) <= JOIN_MM);
      if (hit !== undefined) return hit;
    }
    const id = nodes.push(p) - 1;
    parent.push(id);
    const k = c.join(",");
    cells.set(k, [...(cells.get(k) || []), id]);
    return id;
  };
  return { node, find, join: (i, j) => { parent[find(i)] = find(j); } };
}

const onSegment = (p, a, b) => {
  const ab = sub(b, a), l2 = dot(ab, ab);
  if (!l2) return false;
  const t = dot(sub(p, a), ab) / l2;
  return t >= 0 && t <= 1 && dist(p, a.map((v, i) => v + ab[i] * t)) <= JOIN_MM;
};

/** Går gjennom ruten fra en fri ende og setter connects_from + flytretning. */
export function connect(parts, joints) {
  const nodes = createNodes();
  parts.forEach((p) => { p._nodes = [p.component === "Weldlet" || p.component === "Support" ? null : nodes.node(p.a), p.component === "Support" ? null : nodes.node(p.b), ...p._extra.map(nodes.node)]; });
  joints.forEach((pts) => { const ids = pts.map(nodes.node); ids.slice(1).forEach((i) => nodes.join(ids[0], i)); });
  parts.forEach((p) => { p._nodes = p._nodes.map((n) => (n === null ? null : nodes.find(n))); });

  const at = new Map();
  parts.forEach((p, i) => p._nodes.forEach((n, slot) => { if (n !== null) at.set(n, [...(at.get(n) || []), { i, slot }]); }));
  // Olets og støtter sitter PÅ et rør, ofte midt på, og deler da ikke endepunkt med det.
  const hosted = new Map();
  parts.forEach((p, i) => {
    if (p.component !== "Weldlet" && p.component !== "Support") return;
    const host = parts.findIndex((q, j) => j !== i && q.component !== "Weldlet" && q.component !== "Support" && onSegment(p.a, q.a, q.b));
    if (host === -1) return;
    hosted.set(i, [...(hosted.get(i) || []), { i: host, slot: -1 }]);
    hosted.set(host, [...(hosted.get(host) || []), { i, slot: -1 }]);
  });

  const free = parts.findIndex((p) => p._nodes.some((n) => n !== null && at.get(n).length === 1) && p.component !== "Weldlet" && p.component !== "Support");
  const seeds = [...new Set([...(free === -1 ? [] : [free]), ...parts.keys()])];
  const seen = new Set(), ordered = [];
  seeds.forEach((seed) => {
    if (seen.has(seed)) return;
    const p = parts[seed];
    const startSlot = p._nodes.findIndex((n) => n !== null && at.get(n).length === 1);
    const stack = [{ i: seed, slot: startSlot, from: ordered.length ? "ORPHAN" : "START" }];
    while (stack.length) {
      const { i, slot, from } = stack.pop();
      if (seen.has(i)) continue;
      seen.add(i);
      const part = parts[i];
      // Snu delen når ruten kommer inn i den andre enden. Olets går alltid fra rør til gren.
      if (slot === 1 && part.component !== "Weldlet") { [part.a, part.b] = [part.b, part.a]; part._ends?.reverse(); }
      part.id = String(ordered.push(part));
      part.connects_from = from;
      const next = [...part._nodes.flatMap((n) => (n === null ? [] : at.get(n))), ...(hosted.get(i) || [])].filter((x) => !seen.has(x.i));
      // Hovedløpet sist på stakken, så det følges først.
      const entry = slot >= 0 ? part._nodes[slot] : null;
      const main = part._nodes[slot === 1 ? 0 : 1];
      const rank = (x) => { const n = x.slot < 0 ? null : parts[x.i]._nodes[x.slot]; return n !== null && n === main && n !== entry ? 1 : 0; };
      next.sort((x, y) => rank(x) - rank(y)).forEach((x) => stack.push({ ...x, from: part.id }));
    }
  });
  return ordered;
}

const NOT_ROUTED = /^(ISOGEN-FILES|UNITS-|PIPELINE-REFERENCE|MATERIALS|ITEM-CODE|START-CO-ORDS|END-CONNECTION|END-POSITION|MESSAGE|ITERATION|INSULATION-|TRACING|SPOOL|ADDITIONAL-ITEM|PIPING-SPEC|ATTRIBUTE)/;

export function parseIsogenPcf(text) {
  const records = readRecords(text);
  const unit = (name) => records.find((r) => r.key === name)?.value.toUpperCase() || null;
  const coordUnit = unit("UNITS-CO-ORDS");
  const scale = SCALE[coordUnit];
  if (!scale) throw new Error(coordUnit ? `Koordinatenheten ${coordUnit} i PCF-filen støttes ikke.` : "PCF-filen oppgir ikke koordinatenhet (UNITS-CO-ORDS). Eksporter den på nytt med enheter.");

  const warnings = [], ignored = new Set();
  const materials = new Map();
  records.filter((r) => r.key === "ITEM-CODE").forEach((r) => materials.set(r.value, r.attrs.find(([k]) => k === "DESCRIPTION")?.[1] || ""));
  // Noen skriver materiallisten innrykket under MATERIALS.
  records.filter((r) => r.key === "MATERIALS").forEach((r) => {
    let code = null;
    r.attrs.forEach(([k, v]) => { if (k === "ITEM-CODE") code = v; else if (k === "DESCRIPTION" && code) materials.set(code, v); });
  });

  const ctx = { scale, boreUnit: unit("UNITS-BORE"), warnings, materials, line: null };
  const pipelines = [], parts = [], joints = [], gaps = [];
  records.forEach((r) => {
    if (r.key === "PIPELINE-REFERENCE") {
      ctx.line = r.value || null;
      pipelines.push({ line_no: ctx.line, attrs: Object.fromEntries(r.attrs) });
    }
    if (NOT_ROUTED.test(r.key)) return;
    const known = PASS_THROUGH.test(r.key) || TYPES.some(([re]) => re.test(r.key));
    if (!known) { if (r.attrs.some(([k]) => k === "END-POINT")) ignored.add(r.key); return; }
    const part = buildPart(r, ctx);
    if (part?.skip) { if (part.points.length > 1) { joints.push(part.points); gaps.push({ key: part.key, points: part.points }); } }
    else if (part) parts.push(part);
  });
  if (ignored.size) warnings.push(`Ukjente komponenttyper er utelatt: ${[...ignored].join(", ")}.`);
  if (!ctx.boreUnit) warnings.push("PCF-filen oppgir ikke enhet for rørstørrelse (UNITS-BORE). Størrelser er satt til ukjent.");

  // [FASE 6-FIKS] 6z: en sveis eller pakning med åpning huskes på delen etter den, så den kan skrives ut igjen.
  const ordered = connect(parts, joints), byId = new Map(ordered.map((c) => [c.id, c]));
  const corners = (c) => [c.a, c.b, ...c._extra], at = (p, c) => corners(c).some((q) => dist(p, q) <= JOIN_MM);
  gaps.filter(({ points: [p, q] }) => dist(p, q) >= JOIN_MM).forEach(({ key, points: [p, q] }) => {
    const after = ordered.find((c) => { const from = byId.get(c.connects_from); return from && ((at(p, c) && at(q, from)) || (at(q, c) && at(p, from))); });
    if (after) after._joint = key; else warnings.push(`${key} på ${Math.round(dist(p, q) * 10) / 10} mm henger ikke på en del på begge sider, og er ikke med videre.`);
  });
  const components = ordered.map(({ a, b, _nodes, _extra, _review, _centre, _ends, _branches, ...c }) => ({
    ...c, ...(c.component === "Reducer" ? { end_dns: _ends } : {}), ...(_branches.length ? { branch_dns: _branches } : {}),
    start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2],
    direction: axisDirection(a, b),
    ...(_centre ? { centre: _centre } : {}), ...(_extra.length ? { branch_points: _extra } : {}),
    ...(c.connects_from !== "START" && c.connects_from !== "ORPHAN" ? { _connectionVerified: true } : {}),
    ...(_review.length ? { _needsReview: true, _reviewReasons: _review } : {}),
  }));
  return { components, pipelineInfo: pipelines, warnings };
}

/** MTO-rader og prosessdata fra PCF. Rør summeres per linje, størrelse og varekode. Resten får én rad per del. */
export function pcfToMto(components, pipelines, fileName) {
  const pages = (pipelines.length ? pipelines : [{ line_no: null, attrs: {} }]).map(({ line_no, attrs }, i) => ({
    key: `${fileName}#${i + 1}`, fileName, pageNum: i + 1, label: line_no ? `${fileName}, ${line_no}` : fileName,
    kind: "PCF", hasTextLayer: true, annotations: [], dimensions: [], coordinates: [],
    process: {
      line_no, piping_class: attrs["PIPING-SPEC"] || null, revision: attrs.REVISION || null, insulation_spec: attrs["INSULATION-SPEC"] || null,
      paint_system: attrs["PAINTING-SPEC"] || null, heat_trace: attrs["TRACING-SPEC"] ? true : null, area: attrs.AREA || null,
    },
  }));
  const pageOf = new Map(pages.map((p) => [p.process.line_no, p]));
  const rows = [], pipes = new Map();
  components.forEach((c) => {
    const page = pageOf.get(c.line_no) || pages[0];
    const key = `${page.key}|${c.size_dn_nps}|${c.item_code || c.description}`;
    if (c.component === "Pipe" && pipes.has(key)) { const row = pipes.get(key); row.length_mm = Math.round((row.length_mm + (c.length_mm || 0)) * 10) / 10; return; }
    const row = {
      item_no: "", quantity: 1, component: c.component, size_dn_nps: c.size_dn_nps, schedule: c.schedule, material: c.material, rating: c.rating,
      length_mm: c.component === "Pipe" ? c.length_mm : null, tag: c.tag, description: c.description, _source: "PCF",
      source_page: page.key, source_page_label: page.label, ...(c._reviewReasons ? { _needsReview: true, _reviewReasons: c._reviewReasons } : {}),
    };
    rows.push(row);
    if (c.component === "Pipe") pipes.set(key, row);
  });
  rows.forEach((r, i) => { r.item_no = String(i + 1); });
  return { rows, pages };
}
