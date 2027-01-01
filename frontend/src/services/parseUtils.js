/* [FASE 6-FIKS] 6z: Leser JSON fra AI også når det står tekst rundt, eller når svaret er kuttet midt i. */

/** Går gjennom teksten fra `from`. Gir slutten på verdien, eller siste hele del når teksten stopper før. */
function scanValue(text, from) {
  const stack = [];
  let quoted = false, safe = null;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === "\\") i++; else if (ch === '"') quoted = false; continue; }
    if (ch === '"') quoted = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return { end: null, safe };
      if (!stack.length) return { end: i + 1, safe };
      // Et helt element i en liste er trygt å beholde. Et felt inne i en halv del er det ikke.
      if (stack.at(-1) === "]") safe = { at: i + 1, close: [...stack].reverse().join("") };
    }
  }
  return { end: null, safe };
}

const withCommas = (text) => text.replace(/}(\s*){/g, "},$1{");
const tryParse = (text) => {
  for (const t of [text, withCommas(text)]) { try { const v = JSON.parse(t); if (v && typeof v === "object") return v; } catch { /* prøv neste */ } }
  return null;
};

/** { json, cut }. `cut` er sant når svaret stoppet før det var ferdig, så deler kan mangle. */
export function parseAnswer(str) {
  const text = String(str ?? "").replace(/^\uFEFF/, "").trim();
  if (!text) return { json: null, cut: false };
  const body = text.replace(/^[\s\S]*?```(?:json)?\s*/i, (m) => (m.includes("{") || m.includes("[") ? m : "")).replace(/```\s*$/, "").trim();
  const whole = tryParse(body);
  if (whole) return { json: whole, cut: false };
  const found = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "{" && body[i] !== "[") continue;
    const { end, safe } = scanValue(body, i);
    const value = end ? tryParse(body.slice(i, end)) : null;
    if (value) { found.push({ value, size: end - i }); i = end - 1; continue; }
    const rest = !end && safe ? tryParse(body.slice(i, safe.at) + safe.close) : null;
    if (rest) { found.push({ value: rest, size: safe.at - i, cut: true }); break; }
  }
  if (!found.length) return { json: null, cut: false };
  // Flere løse objekter etter hverandre er rader uten liste rundt.
  const rows = found.filter((f) => !Array.isArray(f.value));
  if (rows.length > 1 && rows.length === found.length && !rows.some((f) => Object.values(f.value).some(Array.isArray))) return { json: rows.map((f) => f.value), cut: rows.some((f) => f.cut) };
  const best = found.reduce((a, f) => (f.size > a.size ? f : a));
  return { json: best.value, cut: !!best.cut };
}

/** Trygt svar: objekt, liste eller null. */
export const safeParseJSON = (str) => parseAnswer(str).json;

const knownDN = (dn) => PIPE_STANDARDS.some((p) => Number(p.dn) === dn);
/** [FASE 6-FIKS] 6u: Størrelser som ikke finnes beholdes som lest og flagges. Koden retter dem aldri selv. */
export function sanitizeMTOData(items) {
  if (!items) return items;
  const isArray = Array.isArray(items);
  const list = (isArray ? items : [items]).map((item) => {
    if (!item || typeof item !== "object") return item;
    const key = (names, fallback) => Object.keys(item).find((k) => names.includes(k.toLowerCase())) || fallback;
    const sizeKey = key(["size", "size_dn_nps"], "size"), schedKey = key(["schedule", "sch"], "schedule");
    const size = String(item[sizeKey] || ""), schedule = String(item[schedKey] || "");
    const odd = [...size.matchAll(/DN\s?(\d+)/gi)].map((m) => Number(m[1])).filter((dn) => !knownDN(dn));
    const reasons = [...odd.map((dn) => `DN${dn} finnes ikke i rørstandarden. Trolig lest feil`), ...(/\bBOS\b/i.test(schedule) ? [`Schedule er lest som «${schedule}». Det kan være 80S`] : [])];
    return { ...item, [sizeKey]: size, [schedKey]: schedule, ...(reasons.length ? { _needsReview: true, _reviewReasons: [...(item._reviewReasons || []), ...reasons] } : {}) };
  });
  return isArray ? list : list[0];
}

/* ================================================================
   NYTT: Rørdata og oppslagslogikk (ASME B36.10)
   ================================================================ */

export const PIPE_STANDARDS = [
  { nps: '1/8"', dn: '6', od_mm: 10.3, od_inch: 0.405, wall_t_mm: 1.73, wall_t_inch: 0.068, id_mm: 6.84, id_inch: 0.269, vekt_kg_m: 0.37 },
  { nps: '1/4"', dn: '8', od_mm: 13.7, od_inch: 0.540, wall_t_mm: 2.24, wall_t_inch: 0.088, id_mm: 9.22, id_inch: 0.363, vekt_kg_m: 0.63 },
  { nps: '3/8"', dn: '10', od_mm: 17.1, od_inch: 0.675, wall_t_mm: 2.31, wall_t_inch: 0.091, id_mm: 12.48, id_inch: 0.491, vekt_kg_m: 0.84 },
  { nps: '1/2"', dn: '15', od_mm: 21.3, od_inch: 0.840, wall_t_mm: 2.77, wall_t_inch: 0.109, id_mm: 15.76, id_inch: 0.620, vekt_kg_m: 1.27 },
  { nps: '3/4"', dn: '20', od_mm: 26.7, od_inch: 1.050, wall_t_mm: 2.87, wall_t_inch: 0.113, id_mm: 20.96, id_inch: 0.825, vekt_kg_m: 1.69 },
  { nps: '1"', dn: '25', od_mm: 33.4, od_inch: 1.315, wall_t_mm: 3.38, wall_t_inch: 0.133, id_mm: 26.64, id_inch: 1.049, vekt_kg_m: 2.50 },
  { nps: '1-1/4"', dn: '32', od_mm: 42.2, od_inch: 1.660, wall_t_mm: 3.56, wall_t_inch: 0.140, id_mm: 35.08, id_inch: 1.381, vekt_kg_m: 3.39 },
  { nps: '1-1/2"', dn: '40', od_mm: 48.3, od_inch: 1.900, wall_t_mm: 3.68, wall_t_inch: 0.145, id_mm: 40.94, id_inch: 1.612, vekt_kg_m: 4.05 },
  { nps: '2"', dn: '50', od_mm: 60.3, od_inch: 2.375, wall_t_mm: 3.91, wall_t_inch: 0.154, id_mm: 52.48, id_inch: 2.066, vekt_kg_m: 5.44 },
  { nps: '2-1/2"', dn: '65', od_mm: 73.0, od_inch: 2.875, wall_t_mm: 5.16, wall_t_inch: 0.203, id_mm: 62.68, id_inch: 2.468, vekt_kg_m: 8.63 },
  { nps: '3"', dn: '80', od_mm: 88.9, od_inch: 3.500, wall_t_mm: 5.49, wall_t_inch: 0.216, id_mm: 77.92, id_inch: 3.068, vekt_kg_m: 11.29 },
  { nps: '3-1/2"', dn: '90', od_mm: 101.6, od_inch: 4.000, wall_t_mm: 5.74, wall_t_inch: 0.226, id_mm: 90.12, id_inch: 3.548, vekt_kg_m: 13.57 },
  { nps: '4"', dn: '100', od_mm: 114.3, od_inch: 4.500, wall_t_mm: 6.02, wall_t_inch: 0.237, id_mm: 102.26, id_inch: 4.026, vekt_kg_m: 16.07 },
  { nps: '5"', dn: '125', od_mm: 141.3, od_inch: 5.563, wall_t_mm: 6.55, wall_t_inch: 0.258, id_mm: 128.20, id_inch: 5.047, vekt_kg_m: 21.77 },
  { nps: '6"', dn: '150', od_mm: 168.3, od_inch: 6.625, wall_t_mm: 7.11, wall_t_inch: 0.280, id_mm: 154.08, id_inch: 6.066, vekt_kg_m: 28.26 },
  { nps: '8"', dn: '200', od_mm: 219.1, od_inch: 8.625, wall_t_mm: 8.18, wall_t_inch: 0.322, id_mm: 202.74, id_inch: 7.982, vekt_kg_m: 42.55 },
  { nps: '10"', dn: '250', od_mm: 273.0, od_inch: 10.750, wall_t_mm: 9.27, wall_t_inch: 0.365, id_mm: 254.46, id_inch: 10.018, vekt_kg_m: 60.29 },
  { nps: '12"', dn: '300', od_mm: 323.8, od_inch: 12.750, wall_t_mm: 10.31, wall_t_inch: 0.406, id_mm: 303.18, id_inch: 11.936, vekt_kg_m: 79.70 },
  { nps: '14"', dn: '350', od_mm: 355.6, od_inch: 14.000, wall_t_mm: 11.13, wall_t_inch: 0.438, id_mm: 333.34, id_inch: 13.124, vekt_kg_m: 94.55 },
  { nps: '16"', dn: '400', od_mm: 406.4, od_inch: 16.000, wall_t_mm: 12.70, wall_t_inch: 0.500, id_mm: 381.00, id_inch: 15.000, vekt_kg_m: 123.30 },
  { nps: '18"', dn: '450', od_mm: 457.2, od_inch: 18.000, wall_t_mm: 14.27, wall_t_inch: 0.562, id_mm: 428.66, id_inch: 16.876, vekt_kg_m: 155.87 },
  { nps: '20"', dn: '500', od_mm: 508.0, od_inch: 20.000, wall_t_mm: 15.09, wall_t_inch: 0.594, id_mm: 477.82, id_inch: 18.812, vekt_kg_m: 183.42 },
  { nps: '22"', dn: '550', od_mm: 559.0, od_inch: 22.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 539.94, id_inch: 21.257, vekt_kg_m: 129.13 },
  { nps: '24"', dn: '600', od_mm: 610.0, od_inch: 24.000, wall_t_mm: 17.48, wall_t_inch: 0.688, id_mm: 575.04, id_inch: 22.639, vekt_kg_m: 255.41 },
  { nps: '26"', dn: '650', od_mm: 660.0, od_inch: 26.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 640.94, id_inch: 25.234, vekt_kg_m: 152.87 },
  { nps: '28"', dn: '700', od_mm: 711.0, od_inch: 28.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 691.94, id_inch: 27.242, vekt_kg_m: 164.85 },
  { nps: '30"', dn: '750', od_mm: 762.0, od_inch: 30.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 742.94, id_inch: 29.250, vekt_kg_m: 176.84 },
  { nps: '32"', dn: '800', od_mm: 813.0, od_inch: 32.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 793.94, id_inch: 31.257, vekt_kg_m: 188.82 },
  { nps: '34"', dn: '850', od_mm: 864.0, od_inch: 34.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 844.94, id_inch: 33.265, vekt_kg_m: 200.81 },
  { nps: '36"', dn: '900', od_mm: 914.0, od_inch: 36.000, wall_t_mm: 19.05, wall_t_inch: 0.750, id_mm: 875.90, id_inch: 34.484, vekt_kg_m: 420.42 },
  { nps: '40"', dn: '1000', od_mm: 1016.0, od_inch: 40.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 996.94, id_inch: 39.250, vekt_kg_m: 236.53 },
  { nps: '42"', dn: '1050', od_mm: 1067.0, od_inch: 42.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 1047.94, id_inch: 41.257, vekt_kg_m: 248.52 },
  { nps: '44"', dn: '1100', od_mm: 1118.0, od_inch: 44.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 1098.94, id_inch: 43.265, vekt_kg_m: 260.50 },
  { nps: '48"', dn: '1200', od_mm: 1219.0, od_inch: 48.000, wall_t_mm: 9.53, wall_t_inch: 0.375, id_mm: 1199.94, id_inch: 47.242, vekt_kg_m: 284.24 }
];

/* ================================================================
   [FASE 3-FIKS] F5: tommer → DN. '8"' ble tidligere tolket som DN 8.
   ================================================================ */
function parseInches(token) {
  const t = String(token).replace(/"/g, '').trim().replace(/[\s.-]+(?=\d+\/\d+$)/, ' ');
  const m = t.match(/^(?:(\d+) )?(\d+)\/(\d+)$/);
  if (m) return Number(m[1] || 0) + Number(m[2]) / Number(m[3]);
  return /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : null;
}

/** Nominell tommeverdi → DN-tall. Ukjent størrelse → null (aldri nærmeste). */
export function npsToDN(inches) {
  const hit = PIPE_STANDARDS.find((p) => Math.abs(parseInches(p.nps) - inches) < 1e-6);
  return hit ? Number(hit.dn) : null;
}

/**
 * '8"x4"ND' → 'DN200xDN100'. Strenger uten tommetegn, eller med en størrelse som ikke
 * finnes i standardtabellen, returneres UENDRET (f.eks. 'M33x280', 'DN250xDN80').
 */
export function normalizeSizeToDN(sizeStr) {
  const raw = String(sizeStr ?? '').trim();
  if (!raw || /DN/i.test(raw) || !raw.includes('"')) return raw;
  const parts = raw.replace(/\s*(ND|NS|NB|NPS)\b/gi, '').split(/\s*x\s*/i);
  const dns = parts.map((p) => { const v = parseInches(p); return v === null ? null : npsToDN(v); });
  return dns.some((d) => d === null) ? raw : dns.map((d) => `DN${d}`).join('x');
}

/**
 * Finner rørdata basert på en størrelsesstreng (f.eks. "DN150" eller '6"')
 */
export function getPipeDimensions(sizeStr) {
  if (!sizeStr) return null;
  // [FASE 3-FIKS] F5
  const str = normalizeSizeToDN(sizeStr).toUpperCase().trim();

  // Prøv å matche DN (f.eks. "DN150" eller "150")
  const dnMatch = str.match(/DN\s*(\d+)/);
  if (dnMatch) {
    const match = PIPE_STANDARDS.find(p => p.dn === dnMatch[1]);
    if (match) return match;
  }

  // Prøv å matche NPS (f.eks. '6"', '6"', '1-1/2"')
  const npsMatch = str.match(/(\d+(?:-\d+)?\/\d+)"/);
  if (npsMatch) {
    const match = PIPE_STANDARDS.find(p => p.nps === npsMatch[1] + '"');
    if (match) return match;
  }

  // Fallback: Sjekk om bare tallet er der (antar DN)
  const numMatch = str.match(/^(\d+)$/);
  if (numMatch) {
    const match = PIPE_STANDARDS.find(p => p.dn === numMatch[1]);
    if (match) return match;
  }

  return null;
}

/* ================================================================
   [FASE 2a-FIKS] B1: Canonical størrelsesnøkkel for matching på tvers
   av multi-size-formater (MTO "WELDLET DN250" vs AI "DN250XDN80" er
   samme fysiske del, men ulik rå streng).
   ================================================================ */

// [FASE 2a-FIKS] B1: normaliserer en størrelsesstreng til en sammenligningsnøkkel.
// Bruker KUN første DN/tallgruppe – admin-koder (uten DN/ND/tommer-tegn og som
// ikke starter på et siffer) beholdes uendret siden de ikke er rørstørrelser.
// [FASE 3-FIKS] F5: tommestørrelser ('1.1/2"') mappes nå til DN via normalizeSizeToDN.
export function canonicalSizeKey(sizeStr) {
  const norm = normalizeSizeToDN(sizeStr).toUpperCase().replace(/\s/g, '');
  if (!norm) return '';

  const hasSizeMarker = /DN|ND|"/.test(norm);
  const startsWithDigit = /^\d/.test(norm);
  if (!hasSizeMarker && !startsWithDigit) return norm; // admin-koder, f.eks. "M33X1.0MM", "TC"

  const dnMatch = norm.match(/DN(\d+)/);
  if (dnMatch) return `DN${dnMatch[1]}`;

  const leadingNumberMatch = norm.match(/^(\d+(?:[./]\d+)*)/);
  if (leadingNumberMatch) return leadingNumberMatch[1];

  return norm;
}

// [FASE 2b-FIKS] 1d: delt DN-parser for lengde-/radius-oppslag (estimateComponentLength
// m.fl.). Erstatter replace(/[^0-9]/g,'')-mønsteret som på multi-size-strenger som
// "DN250xDN80" slo sammen sifrene til tallet 25080 – et ugyldig DN som deretter ga en
// fabrikkert lengde (22618mm i stedet for korrekt 216mm) via estimateComponentLength sin
// nærmeste-DN-interpolasjon. Returnerer alltid et Number eller null – ALDRI en streng.
export function parsePrimaryDN(sizeStr) {
  const str = normalizeSizeToDN(sizeStr).toUpperCase(); // [FASE 3-FIKS] F5
  if (!str) return null;

  // [FASE 2b.1-FIKS] 4: samme admin-vakt som canonicalSizeKey – en streng uten DN/ND-
  // markør som heller ikke starter på et siffer er en admin-/delenummerkode (f.eks.
  // "M33X1.0MM", "TC"), ikke en rørstørrelse. Uten denne ville f.eks. "M16x121" gitt
  // det meningsløse DN-tallet 16 i stedet for null.
  const hasSizeMarker = /DN|ND/.test(str);
  const startsWithDigit = /^\d/.test(str);
  if (!hasSizeMarker && !startsWithDigit) return null;

  const dnMatch = str.match(/DN\s*(\d+)/);
  if (dnMatch) return Number(dnMatch[1]);

  const leadingMatch = str.match(/(\d+)/);
  if (leadingMatch) return Number(leadingMatch[1]);

  return null;
}

// [FASE 2a-FIKS] B3: per-rad anomali-predikat delt av BÅDE advarsel
// (validateMTOPlausibility) og scoring (scoreEngine.lengthScore) – ingen duplisert
// logikk. Kun for rader der rå component inneholder «PIPE» (uavhengig av
// normalizeComponentName – parseUtils skal ikke avhenge av geometryEngine).
// Returnerer KUN første treff (prioritert i denne rekkefølgen); muterer ingen data.
export function getPipeLengthAnomalies(item) {
  const rawComponent = String(item?.component || '').toUpperCase();
  if (!rawComponent.includes('PIPE')) return null;

  const verdi = Number(item?.length_mm);
  if (item?.length_mm === null || item?.length_mm === undefined || item?.length_mm === '' || Number.isNaN(verdi)) return null;

  if (verdi > 25000) return { reason: '>25 m – usannsynlig, mulig feillesing' };
  // [FASE 10-FIKS] 10b: to like lesninger, eller OCR, har bekreftet desimalene.
  const bekreftet = verdi >= 50 && (item._ocrKey || (item._doubleRead && !(item._reviewReasons || []).some((r) => /uenige om lengde/.test(r))));
  if (!Number.isInteger(verdi) && !bekreftet) return { reason: 'desimal på mm-lengde – mistenkelig' };
  if (verdi > 0 && verdi < 50) return { reason: '<50 mm – mulig antall lest som lengde' };
  return null;
}

// [FASE 2a-FIKS] B3: MTO-lesing kan produsere fysisk umulige lengder (desimaltall
// på mm, eller urealistisk lange enkeltrader). Denne funksjonen MUTERER INGEN DATA –
// den returnerer kun advarsler. Om flaggede rader skal ekskluderes fra scoring er
// en senere policy-beslutning, ikke noe denne funksjonen avgjør.
export function validateMTOPlausibility(items) {
  if (!Array.isArray(items)) return [];
  const warnings = [];

  items.forEach((item, index) => {
    const anomaly = getPipeLengthAnomalies(item);
    if (!anomaly) return;
    warnings.push({ index, item_no: item.item_no, felt: 'length_mm', verdi: Number(item.length_mm), årsak: anomaly.reason });
  });

  return warnings;
}

// [FASE 2a-FIKS] B2: MTO-lesing kan loope (samme rad gjentas av modellen). Mer enn
// `minRun` PÅFØLGENDE rader med identisk component+size_dn_nps+quantity (som
// trimmede strenger) er aldri gyldig MTO-innhold. Muterer ingen data – returnerer
// kun funn.
export function detectDuplicateRuns(items, minRun = 4) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const keyOf = (item) => [
    String(item?.component ?? '').trim(),
    String(item?.size_dn_nps ?? item?.size ?? '').trim(),
    String(item?.quantity ?? '').trim(),
  ].join('|');

  const runs = [];
  let runStart = 0;

  for (let i = 1; i <= items.length; i++) {
    const continuesRun = i < items.length && keyOf(items[i]) === keyOf(items[runStart]);
    if (!continuesRun) {
      const runLength = i - runStart;
      if (runLength >= minRun) {
        const item = items[runStart];
        runs.push({
          component: item?.component,
          size_dn_nps: item?.size_dn_nps ?? item?.size,
          quantity: item?.quantity,
          runLength,
        });
      }
      runStart = i;
    }
  }

  return runs;
}

/** [FASE 5-FIKS] DN på avgreiningen til en ventil med to størrelser, ellers null. Sikkerhetsventiler har innløp x utløp. */
export function valveBranchDN({ size_dn_nps, description, tag } = {}) {
  const [main, branch] = String(size_dn_nps || "").split("x").map(parsePrimaryDN);
  if (!main || !branch || branch * 2 > main) return null;
  return /relief|safety/i.test(description || "") || /SV\d/i.test(tag || "") ? null : branch;
}
