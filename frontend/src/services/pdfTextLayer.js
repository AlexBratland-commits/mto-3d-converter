import { normalizeSizeToDN, getPipeDimensions } from "./parseUtils.js";

/* ================================================================
   [FASE 3a] Deterministisk lesing av PDF-ens tekstlag og annotasjoner.
   Null AI-kall. Alt her er rene funksjoner på {items, annotations},
   slik at de kan testes uten nettleser. Finnes ikke et felt, er svaret
   null – aldri en gjetning.

   items: [{ x, y, w, angle, str }]  – y øker nedover, i PDF-punkter.
   ================================================================ */

export async function readPageContent(page, Util) {
  const viewport = page.getViewport({ scale: 1 });
  const text = await page.getTextContent();
  const items = text.items
    .filter((i) => i.str && i.str.trim())
    .map((i) => {
      const t = Util.transform(viewport.transform, i.transform);
      return { x: t[4], y: t[5], w: i.width, angle: Math.round((Math.atan2(t[1], t[0]) * 180) / Math.PI), str: i.str.trim() };
    });
  const annotations = (await page.getAnnotations())
    .filter((a) => a.subtype === "FreeText" && a.contentsObj?.str?.trim())
    .map((a) => a.contentsObj.str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean));
  return { width: viewport.width, height: viewport.height, items, annotations };
}

/* ── Sideklassifisering ─────────────────────────────────────────── */

const MARKUP_RE = /^(?:(?:incl\.?\s+in\s+)?(?:vlv|flg|sup)-|insul)/i;

export function classifyPage({ items, annotations }) {
  if (findMtoHeader(items)) return "PIPING_ISO";
  const text = items.map((i) => i.str).join(" ").toUpperCase();
  if (/PROCESS\s*P\s*&?\s*I\s*D?\s*DIAGRAM|PIPING\s*(?:&|AND)\s*INSTRUMENT\w*\s*DIAGRAM/.test(text)) return "PID";
  // [FASE 6-FIKS] Leverandørtegninger har bare «P&ID - NAVN» som tittel. En iso viser til P&ID-en med nummer.
  if (items.some((i) => /^P&ID\s*[-–:]\s*[A-Z]{3,}(?:\s+[A-Z]+)*$/i.test(i.str.trim())) && !/ISOMETRIC/.test(text)) return "PID";
  if (/HEAT\s*TRAC\w*\s*ISOMETRIC/.test(text)) return "HEAT_TRACE_ISO";
  if (/\bTEST\s+(?:ISO|LEGEND)\b/.test(text)) return "TEST_ISO";
  if (annotations.some((lines) => MARKUP_RE.test(lines[0]))) return "PIPING_ISO";
  // [FASE 10-FIKS] 10c: tittelen sammen med en liste eller koordinater.
  const has = (re) => items.some((i) => i.angle === 0 && re.test(i.str));
  if (/\bISOMETRIC\b/.test(text) && ((has(/^(?:COMPONENT\s+)?DESCRIPTION$/i) && has(/^(?:QTY\.?|QUANTITY)$/i)) || extractCoordinates({ items }).length)) return "PIPING_ISO";
  return "UNKNOWN";
}

/* ── MTO-tabell ─────────────────────────────────────────────────── */

function findMtoHeader(items) {
  const pt = items.find((i) => /^Pt\.?\s*No\.?$/i.test(i.str) && i.angle === 0);
  if (!pt) return null;
  const onRow = (re) => items.find((i) => i.angle === 0 && Math.abs(i.y - pt.y) < 3 && re.test(i.str));
  const desc = onRow(/^Component Description$/i);
  const weight = onRow(/^Weight$/i);
  return desc && weight && onRow(/^Qty\.?$/i) ? { pt, desc, weight } : null;
}

// Rekkefølgen er vesentlig: «FLG OLET» er en olet, «VALVE SINGLE LOCK» er en lås.
const TYPE_RULES = [
  [/\bOLET\b|\bWOL\b/i, "Weldlet"],
  [/^PIPE\s*SUPPORT/i, "Support"], // [FASE 5-FIKS] må stå før rør
  [/^PIPE\s+NIPPLE/i, "Nipple"],
  [/^PIPE?\b/i, "Pipe"],
  [/^(ELB|ELBOW|BEND)\b/i, "Bend"],
  [/^RED(UCER)?\b/i, "Reducer"],
  [/^TEE\b|^T\s+(?:EQ|RED)\b|^REDUCING TEE/i, "Tee"],
  [/\bNIP(?:PLE)?\b/i, "Nipple"],
  [/^GSK\b|^GASKET|^RTJ\b|SEAL RING/i, "Gasket"],
  [/\bMEJ\b.*\bCLAMP\b/i, "Kobling"],
  [/\bBL(?:IND)?\s+HUB\b/i, "Blindnav"],
  [/\bHUB\b/i, "Hub"],
  [/^STB\b|^[*x\d\s]*STUD|^BOLT/i, "Stud Bolt"],
  [/\bLOCK\b|INTERLOCK/i, "Lock"],
  [/SPECTACLE|^SPEC\.?\s*BLIND/i, "Spectacle Blind"],
  [/^BL(?:IND)?\.?\s*(?:FLG|FLANGE)\b/i, "Blind Flange"],
  [/^FLG\b|^FLANGE|^W\.?N\.?\s*(?:FLG|FLANGE)\b|^WELD(?:ING)?\s*NECK/i, "Flange"],
  [/^VDS\b|\bVALVE\b|^V-[A-Z]{3,}/i, "Valve"],
  [/\bPLUG\b/i, "Plug"],
  [/WEAR\s*PLATE/i, "WearPlate"],
  [/REINFORC/i, "ReinforcingPad"],
  [/\bSHOE\b/i, "Shoe"],
  [/^BRACING/i, "Bracing"],
  [/^Ref\.?\s*PS-/i, "Support"],
];
/** [FASE 5-FIKS] Samme regler for AI-lest tekst som for tekst i PDF-en. */
export const classifyDescription = (text) => (TYPE_RULES.find(([re]) => re.test(String(text).trim())) || [null, null])[1];
const TAG_RE = /^\d{2}[A-Z]{2,4}\d{3,}[A-Z]?$/;
const SIZE_RE = /^(\d+(?:[ .-]\d+\/\d+|\/\d+)?(?:"?x\d+(?:[ .-]\d+\/\d+|\/\d+)?)?)"\s*/i;
const num = (s) => Number(String(s).replace(",", "."));

/** Vekt per meter fra OD og godstykkelse (stål, 7850 kg/m³). */
export const kgPerMetre = (od, wall) => (od - wall) * wall * 0.0246615;

function finishRow(row) {
  const flags = [];
  const m = row.text.match(/^(\d+(?:[.,]\d+)?)\s+(.+)$/);
  const qty = m ? num(m[1]) : null;
  let desc = m ? m[2] : row.text;

  const sizeMatch = desc.match(SIZE_RE);
  const sizeRaw = sizeMatch ? `${sizeMatch[1]}"` : "";
  if (sizeMatch) desc = desc.slice(sizeMatch[0].length);
  // Boltdimensjon («1 1/2x330 STB») eller størrelse uten tommetegn («1 FLG …»)
  const bare = !sizeMatch && desc.match(/^(\d[\d/ ]*(?:x\d+)?)\s+(?=[A-Z]{3})/);
  if (bare) desc = desc.slice(bare[0].length);

  const component = (TYPE_RULES.find(([re]) => re.test(desc)) || [null, null])[1];
  if (!component) flags.push("Ukjent komponenttype");
  const size = normalizeSizeToDN(sizeRaw);
  if (sizeRaw && !/^DN/.test(size)) flags.push(`Størrelsen ${sizeRaw} finnes ikke i standardtabellen`);
  if (bare && component !== "Stud Bolt") flags.push(`Størrelse «${bare[1]}» mangler tommetegn på tegningen`);

  const wt = desc.match(/\bWT\s*(\d+[.,]\d+)/i);
  const mat = desc.match(/\bA\d{3}\b(?:\/A\d{3}\b)?(?:\s+(?:Gr\.?\s*)?(?:F\d+|S\d{5}|DP\d+|DW\d+(?:\/DW\d+)?|LF\d|WP\w+|L\d\w*))?/i);
  const wall = wt ? num(wt[1]) : null;
  const tag = row.codes.find((c) => TAG_RE.test(c)) || null;

  const out = {
    item_no: row.parts.join(" "),
    quantity: qty,
    component: component || desc,
    size_dn_nps: size || (bare && component === "Stud Bolt" ? bare[1] : ""),
    size_raw: sizeRaw || (bare ? bare[1] : ""),
    schedule: (desc.match(/\bS-?\d{2,3}S?\b/) || [""])[0],
    wall_mm: wall,
    rating: (desc.match(/\bCL\s?\d{3,4}\b/i) || [""])[0],
    material: mat ? mat[0] : "",
    length_mm: null,
    length_ambiguous: false,
    weight_kg: row.weight,
    tag,
    description: desc,
    art_code: row.codes[0] || "",
    section: row.section,
    _source: "tekstlag",
  };

  // Rør: ISOGEN skriver kuttlengden (mm) i Qty-kolonnen. Dette KONTROLLERES mot vekten
  // i stedet for å antas: vekt / lengde skal gi kg/m for oppgitt OD og godstykkelse.
  if (component === "Pipe") {
    out.quantity = 1;
    out.length_mm = qty;
    out._lengthSource = "MTO";
    const od = getPipeDimensions(size)?.od_mm;
    if (od && wall && row.weight && qty) {
      const deviation = Math.abs(row.weight / (qty / 1000) / kgPerMetre(od, wall) - 1);
      out._weightCheck = deviation <= 0.05;
      if (!out._weightCheck) flags.push(`Lengde stemmer ikke med vekt (${Math.round(deviation * 100)} % avvik)`);
    } else {
      out._weightCheck = null;
      flags.push("Lengden kunne ikke kontrolleres mot vekt");
    }
  } else if (component === "Bracing") {
    // Bjelker føres som kuttlengde i samme kolonne, men uten vekt å kontrollere mot.
    out.quantity = row.parts.length;
    out.length_mm = qty;
    out.length_ambiguous = true;
    flags.push("Lengden kunne ikke kontrolleres mot vekt");
  } else if (component !== "Stud Bolt" && qty !== null && row.parts.length > 1 && qty !== row.parts.length) {
    flags.push(`Antall ${qty} ≠ ${row.parts.length} posisjonsnumre`);
  }
  if (flags.length) { out._needsReview = true; out._reviewReasons = flags; }
  return out;
}

export function parseMtoTable({ items }) {
  const header = findMtoHeader(items);
  if (!header) return null;
  const left = header.pt.x - 10;
  const descLimit = header.desc.x + header.desc.w / 2;
  const revHeader = items.find((i) => i.str === "REV" && i.x > left && i.y > header.pt.y);
  const bottom = revHeader ? revHeader.y - 3 : Infinity;
  const right = Math.max(...items.filter((i) => i.angle === 0 && Math.abs(i.y - header.pt.y) < 3).map((i) => i.x + i.w)) + 10;
  const cells = items
    .filter((i) => i.angle === 0 && i.x > left && i.x < right && i.y > header.pt.y + 5 && i.y < bottom)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const lines = [];
  cells.forEach((c) => {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - c.y) < 2.5) last.cells.push(c);
    else lines.push({ y: c.y, cells: [c] });
  });

  const rows = [];
  let section = null, current = null;
  lines.forEach(({ cells: line }) => {
    line.sort((a, b) => a.x - b.x);
    const heading = line.find((c) => /^-{2,}.*MATERIALS?/i.test(c.str));
    if (heading) { section = /ERECTION/i.test(heading.str) ? "ERECTION" : "PREFAB"; current = null; return; }
    if (line.every((c) => /^_+$/.test(c.str))) return;

    const part = line.find((c) => c.x < header.pt.x + 8 && /^\d+(?: \d+)*$/.test(c.str));
    const desc = line.filter((c) => c !== part && c.x < descLimit).map((c) => c.str).join(" ").replace(/\s+/g, " ");
    const tail = line.filter((c) => c !== part && c.x >= descLimit).map((c) => c.str).join(" ").split(/\s+/).filter(Boolean);

    if (part && desc) {
      const hasWeight = tail.length && /^\d+\.\d+$/.test(tail[0]);
      current = { parts: part.str.split(" "), text: desc, weight: hasWeight ? num(tail[0]) : null, codes: hasWeight ? tail.slice(1) : tail, section };
      rows.push(current);
    } else if (/PIPING SPOOL/i.test(desc)) {
      current = null; // spool-oversikt, ikke materiale
    } else if (current) {
      if (part) current.parts.push(...part.str.split(" "));
      if (desc) current.text += ` ${desc}`;
    }
  });
  return rows.map(finishRow);
}

/* ── Tittelfelt → prosessdata ───────────────────────────────────── */

const EMPTY_PROCESS = {
  line_no: null, document_no: null, revision: null, pid: null, piping_class: null, material: null,
  test_pressure_barg: null, design_pressure_barg: null, operating_pressure_barg: null,
  min_temp_c: null, max_temp_c: null, operating_temp_c: null, temperature_raw: null,
  insulation_spec: null, insulation_class: null, insulation_thickness_mm: null,
  surface_spec: null, ral: null, paint_system: null, colour: null,
  heat_trace: null, area: null, test_medium: null, ped_category: null,
};
export const PROCESS_FIELDS = Object.keys(EMPTY_PROCESS);

export function parseTitleBlock({ items }) {
  const flat = items.filter((i) => i.angle === 0);
  const label = (re) => flat.find((i) => re.test(i.str));
  // Verdiene står rett under etiketten, innenfor etikettens bredde.
  const below = (lab, maxDy = 12) => {
    if (!lab) return [];
    const hits = flat.filter((i) => i !== lab && i.y > lab.y + 3 && i.y <= lab.y + maxDy && i.x >= lab.x - 6 && i.x <= lab.x + lab.w + 2 && !/:$/.test(i.str));
    if (!hits.length) return [];
    const y = Math.min(...hits.map((h) => h.y));
    return hits.filter((h) => h.y - y < 3).sort((a, b) => a.x - b.x);
  };
  const value = (re, maxDy) => below(label(re), maxDy)[0]?.str ?? null;
  // Etiketter som «Spec / RAL / Paint» deler én celle; verdien hører til kolonnen den står i.
  const split = (re, bounds) => {
    const lab = label(re);
    const out = bounds.map(() => null);
    below(lab).forEach((h) => {
      const f = (h.x - lab.x) / lab.w;
      const idx = bounds.findIndex((b) => f < b);
      if (idx !== -1 && out[idx] === null) out[idx] = h.str;
    });
    return out;
  };
  const numbers = (str, count) => {
    const parts = String(str ?? "").split("/").map((s) => s.trim());
    return parts.length === count ? parts.map((s) => (/^[+-]?\d+(?:[.,]\d+)?$/.test(s) ? num(s) : null)) : Array(count).fill(null);
  };

  // [FASE 6-FIKS] Linjenummeret står under etiketten eller rett til høyre for den. «REV.» under er en ny etikett.
  const lineLabel = label(/^Line N(?:umber|o\.?):?$/i);
  const under = below(lineLabel, 20)[0]?.str ?? null;
  const beside = lineLabel && flat.filter((i) => Math.abs(i.y - lineLabel.y) <= 4 && i.x >= lineLabel.x + lineLabel.w - 2).sort((a, b) => a.x - b.x)[0]?.str;
  const isBeside = !/\d/.test(under || "") && /\d.*-|-.*\d/.test(beside || "");
  const lineNo = isBeside ? beside : /\d/.test(under || "") ? under : null;
  if (!lineNo) return null;
  const [testP, desP, operP] = numbers(value(/^Test$/i), 3);
  // Tredje tall i «Min / Max / Des / Oper» er tvetydig: det kan leses som designtemperatur
  // ELLER som laveste driftstemperatur. Det tolkes derfor ikke – råteksten følger med.
  const tempRaw = value(/^Min\s*\/\s*Max/i);
  const [minT, maxT, , operT] = numbers(tempRaw, 4);
  const [insSpec, insClass, insThk] = split(/^Insulation Spec/i, [0.3, 0.72, 1.1]);
  const [surface, ral, paint] = split(/^Surface Tr/i, [0.28, 0.62, 1.1]);
  const heat = value(/^HeatTr/i);
  return {
    ...EMPTY_PROCESS,
    line_no: lineNo,
    document_no: value(/^Document Number:?$/i, 20),
    revision: value(/^Revision$/i, 16),
    pid: value(/^P&ID$/i),
    // I dette tittelfeltet er siste ledd isolasjonsklassen, ikke rørklassen.
    piping_class: !isBeside && lineNo.includes("-") ? lineNo.split("-").pop() : null,
    material: value(/^Material$/i),
    test_pressure_barg: testP, design_pressure_barg: desP, operating_pressure_barg: operP,
    min_temp_c: minT, max_temp_c: maxT, operating_temp_c: operT, temperature_raw: tempRaw,
    insulation_spec: insSpec, insulation_class: insClass,
    insulation_thickness_mm: insThk && /^\d+$/.test(insThk) ? Number(insThk) : null,
    surface_spec: surface, ral, paint_system: paint,
    colour: value(/^Colour Code/i),
    heat_trace: heat === null ? null : /^y/i.test(heat),
    area: value(/^Area$/i), test_medium: value(/^Test Medium$/i), ped_category: value(/^PED CAT$/i),
  };
}

/* ── Måltall og koordinater fra tegneflaten ─────────────────────── */

// Skråstilt tekst lagres ofte ett tegn om gangen. Sett sammen tegn med samme
// vinkel som ligger tett etter hverandre langs skriveretningen.
export function mergeRotatedText(items) {
  const groups = [];
  items.filter((i) => i.angle !== 0).forEach((i) => {
    const a = (i.angle * Math.PI) / 180;
    const along = i.x * Math.cos(a) + i.y * Math.sin(a);
    const across = -i.x * Math.sin(a) + i.y * Math.cos(a);
    groups.push({ angle: i.angle, along, across, end: along + i.w, str: i.str });
  });
  groups.sort((p, q) => p.angle - q.angle || p.along - q.along);
  const out = [];
  groups.forEach((g) => {
    const host = out.find((o) => o.angle === g.angle && Math.abs(o.across - g.across) < 1.5 && g.along - o.last < 6.5 && g.str.length === 1 && o.single);
    if (host) { host.str += g.str; host.last = g.along; }
    else out.push({ ...g, last: g.along, single: g.str.length === 1 });
  });
  return out.map((o) => o.str);
}

export function extractDimensions({ items, width }) {
  const header = findMtoHeader(items);
  const limit = header ? header.pt.x - 10 : width;
  const drawing = items.filter((i) => i.x < limit), slanted = mergeRotatedText(drawing).filter((s) => /^\d{2,5}$/.test(s));
  // [FASE 8-FIKS] 8b: uten kjent liste må tegningen selv vise at målene er tekst.
  if (!header && slanted.length < 3) return [];
  const decimals = mergeRotatedText(drawing).filter((s) => /^(?:\d{2,5}[.,]\d{1,2}|\d{4,5}[.,]\d{3})$/.test(s)).map((s) => Number(s.replace(",", "."))); // [FASE 10-FIKS] 10b
  const candidates = [
    ...slanted,
    ...drawing.filter((i) => i.angle === 0 && /^\d{3,5}(?:\s*MM)?$/i.test(i.str)).map((i) => i.str),
  ];
  return [...new Set([...candidates.map((s) => parseInt(s, 10)), ...decimals])].filter((n) => n >= 10).sort((a, b) => a - b);
}

export function extractCoordinates({ items }) {
  const flat = items.filter((i) => i.angle === 0);
  const read = (i) => num(i.str.replace(/^(?:EL|[ENWS])\s*/, "").replace(/\s/g, ""));
  const under = (base, re) => flat.find((i) => re.test(i.str) && Math.abs(i.x - base.x) < 4 && i.y > base.y && i.y - base.y < 14);
  const points = [];
  flat.filter((i) => /^[EW] \d{3,}$/.test(i.str)).forEach((e) => {
    const n = under(e, /^[NS] \d{3,}$/);
    const el = n && under(n, /^EL [+-]?\d{3,}$/);
    if (!n || !el) return;
    points.push({ east: (e.str[0] === "W" ? -1 : 1) * read(e), north: (n.str[0] === "S" ? -1 : 1) * read(n), el: read(el) });
  });
  return points;
}

/** Leser alt som finnes deterministisk på én side. */
export function readPageDeterministic(content) {
  const mto = parseMtoTable(content);
  return {
    kind: classifyPage(content),
    hasTextLayer: !!(mto && mto.length),
    mto,
    process: parseTitleBlock(content),
    dimensions: extractDimensions(content), // [FASE 8-FIKS] 8b
    coordinates: extractCoordinates(content),
    annotations: content.annotations,
  };
}
