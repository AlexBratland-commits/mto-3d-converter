import { footSizes } from "./cutCheck.js";
import { closeRoute, withFlangeFromEnds, withInchSizes } from "./closure.js";
import { canonicalSizeKey, normalizeSizeToDN, parsePrimaryDN } from "./parseUtils.js";
import { calculateAbsoluteCoordinatesLinear, buildRouteFromGraph, validateTopologyRules, validateContinuityLinear, normalizeComponentName, normalizeRouteItem, sanitizeRouteGeometry, validateDimensionText } from "./geometryEngine.js";
import { getSystemPrompt, getUserPrompt, getTargetedRescanPrompt, getReviewPrompt } from "./aiPrompts.js";
import { callVision, extractList } from "./aiClient.js";
import { dropFlangeBeforePlug, moveFlangesOffWeldedValves, nameFromList, nippoFromBranch, withBranchFlangeSize, withFlangeLengths } from "./flanges.js";
import { addGaskets } from "./gaskets.js";
import { getMarksPrompt, getPlacesPrompt, readNumbers, readPlaces, resolveMarks, withMarkAnswer } from "./marks.js";
import { placeRoute, checkEndpoints, checkStructure, routeNotes, withoutJoints, cutFindings, cutHints } from "./routePlacement.js";

/* ================================================================
   [FASE 3b] Analysekjeden, flyttet ut av DrawingUploader.jsx slik at UI og
   logikk er adskilt. mergeAndCalculate er flyttet UENDRET.
   ================================================================ */

const correctionMap = {
  'SPECTACLE BLIND': 'FLANGE',
  'BLIND FLANGE': 'FLANGE',
  'BLIND': 'FLANGE',
  'WELDLET': 'NIPPLE',
  'SOCKOLET': 'NIPPLE',
  'THREDOLET': 'NIPPLE'
};

// [FASE 2a-FIKS] B1: canonicalSizeKey i stedet for rå størrelsesstreng, slik at
// MTO "WELDLET DN250" og AI "DN250XDN80" matcher som samme fysiske del i stedet
// for å vises som samtidig "mangler" og "ekstra" i avviksrapporten.
export const mergeAndCalculate = (lomItems, routeItems, originPoint) => {
  const lomNormalized = lomItems
    .map(i => ({ ...i, normalizedType: normalizeComponentName(i.component), normalizedSize: canonicalSizeKey(i.size_dn_nps || i.size) }))
    .filter(i => i.normalizedType !== 'Fastener');

  const lomMap = {};
  lomNormalized.forEach(i => { 
    const k = `${i.normalizedType}_${i.normalizedSize}`; 
    if (!lomMap[k]) lomMap[k] = { expected: 0, found: 0, component: i.normalizedType, size: i.normalizedSize }; 
    lomMap[k].expected += Number(i.quantity) || 1; 
  });

  const routeNormalized = routeItems.map(i => ({ ...i, normalizedType: normalizeComponentName(i.component || ''), normalizedSize: canonicalSizeKey(i.size_dn_nps || i.size) }));

  let lomIssues = [];
  let extraIssues = [];

  const routeMap = {};
  routeNormalized.forEach(i => { 
    const k = `${i.normalizedType}_${i.normalizedSize}`;
    if (!routeMap[k]) routeMap[k] = { found: 0, component: i.normalizedType, size: i.normalizedSize };
    routeMap[k].found++;
  });

  Object.keys(lomMap).forEach(k => {
    if (routeMap[k]) lomMap[k].found = routeMap[k].found;
  });

  Object.entries(lomMap).forEach(([k, v]) => {
    if (v.component === 'Pipe') return;
    if (v.found < v.expected) lomIssues.push({ key: k, component: v.component, size: v.size, expected: v.expected, found: v.found, missing: v.expected - v.found });
  });

  Object.entries(routeMap).forEach(([k, v]) => {
    if (v.component === 'Pipe') return;
    if (!lomMap[k]) {
      extraIssues.push({ key: k, component: v.component, size: v.size, found: v.found, extra: v.found });
    }
  });

  if (extraIssues.length > 0 && lomIssues.length > 0) {
    extraIssues.forEach((extra) => {
      const targetComponent = correctionMap[extra.component];
      if (targetComponent) {
        const missingIndex = lomIssues.findIndex(m => m.component === targetComponent && m.size === extra.size && m.missing > 0);
        if (missingIndex !== -1) {
          const missing = lomIssues[missingIndex];
          const compToFix = routeNormalized.find(c =>
            normalizeComponentName(c.component) === extra.component &&
            canonicalSizeKey(c.size_dn_nps || c.size) === extra.size
          );

          if (compToFix) {
            compToFix.component = targetComponent.charAt(0) + targetComponent.slice(1).toLowerCase();
            compToFix._autoFixed = true;
            missing.missing--;
            missing.found++;
            if (missing.missing === 0) lomIssues.splice(missingIndex, 1);
            extra.fixed = true;
          }
        }
      }
    });
    extraIssues = extraIssues.filter(e => !e.fixed);
  }

  const { components: withCoords, topologyWarnings, continuityIssues: graphContinuityIssues, usedGraphSchema } = buildRouteFromGraph(routeNormalized, originPoint);
  const ruleWarnings = validateTopologyRules(routeNormalized);
  const continuityIssues = usedGraphSchema ? graphContinuityIssues : validateContinuityLinear(withCoords);
  const reconciliationStatus = (lomIssues.length === 0 && extraIssues.length === 0 && continuityIssues.length === 0) ? 'safe' : 'deviation';

  return { components: withCoords, lomIssues, extraIssues, topologyWarnings, ruleWarnings, continuityIssues, usedGraphSchema, reconciliationStatus };
};

// Påsveiste deler og låser inngår i MTO-en, men modelleres ikke i 3D. De skal derfor ikke
// etterlyses som «mangler i tegning» eller telle i nevneren for komponentscoren.
export function modelledItems(items = []) {
  const feet = footSizes(items); // [FASE 6-FIKS] 6o: foten tas ut, men kapplengdene må vite om den
  return items.filter((i) => {
    const type = normalizeComponentName(i.component);
    return !["WearPlate", "ReinforcingPad", "Bracing", "KOBLING", "HUB", "Blindnav"].includes(type) && !/BASE ?PLATE/i.test(i.component || "") && !/\b(SHOE|LOCK)\b/i.test(i.component || "");
  }).map(withBranchFlangeSize).map((i) => (feet.has(parsePrimaryDN(i.size_dn_nps)) ? { ...i, _footSize: true } : i)); // [FASE 6-FIKS]
}

// Måltall fra tekstlaget er eksakte. En AI-lengde som ikke finnes der er feillest eller
// summert av modellen. Den beholdes som observasjon, men flagges.
export function checkAgainstDimensions(items, dimensions = []) {
  if (!dimensions.length) return { items, unmatched: 0 };
  let unmatched = 0;
  const known = new Set(dimensions);
  const checked = items.map((c) => {
    const len = Number(c.length_mm);
    if (normalizeComponentName(c.component) !== "Pipe" || !(len > 0) || known.has(len)) return c;
    unmatched++;
    return { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), `${len} mm finnes ikke som måltall på tegningen`], confidence: Math.min(c.confidence || 1, 0.3) };
  });
  return { items: checked, unmatched };
}

// F3: Pass 4 har aldri fått inn et svar. Nå som den virker, begrenses den til det antallet
// MTO-en faktisk mangler, slik at modellen ikke kan legge til mer enn det.
export function selectRescanItems(candidates, lomIssues) {
  const budget = new Map(lomIssues.map((i) => [`${normalizeComponentName(i.component)}_${canonicalSizeKey(i.size)}`, i.missing]));
  return candidates.filter((c) => {
    const key = `${normalizeComponentName(c.component)}_${canonicalSizeKey(c.size_dn_nps)}`;
    const left = budget.get(key) || 0;
    if (left > 0) budget.set(key, left - 1);
    return left > 0;
  });
}

const toRouteItem = (raw) => {
  const c = normalizeRouteItem(raw);
  return { ...c, size_dn_nps: normalizeSizeToDN(c.size_dn_nps ?? c.size) };
};

function mergeSafely(lomItems, items, origin) {
  try {
    // [FASE 6-FIKS] Deler fra PCF eller fra strekene i PDF-en har allerede sin plass. Den skal ikke regnes på nytt.
    const placed = items.length > 0 && items.every((c) => ["start_x", "start_y", "start_z", "end_x", "end_y", "end_z"].every((k) => Number.isFinite(c[k])));
    return mergeAndCalculate(lomItems, placed ? items : placeRoute(items, origin), origin); // [FASE 5-FIKS]
  } catch (err) {
    console.warn("mergeAndCalculate feilet, tvinger lineær geometri:", err);
    return {
      components: calculateAbsoluteCoordinatesLinear(items, origin), lomIssues: [], extraIssues: [],
      topologyWarnings: ["Kunne ikke bygge graf-struktur, bruker lineær plassering."],
      ruleWarnings: [], continuityIssues: [], reconciliationStatus: "unknown",
    };
  }
}

// Uten MTO finnes det ingenting å avvike fra. Da er «ikke i MTO» ikke et funn.
const splitResult = ({ components, usedGraphSchema: _u, ...diagnostics }, lom) => ({ components, diagnostics: lom.length ? diagnostics : { ...diagnostics, extraIssues: [] } });

const coordinatesOf = (run) => JSON.stringify((run.json?.endpoints || []).map((e) => [e?.east, e?.north, e?.el].map(Number).join()).sort());

/** Andre gjennomgang brukes bare når den har færre avvik, uten at koordinatene er endret eller deler er borte. */
export function isBetterRun(first, second) {
  if (second.truncated || (first.ends.checked && coordinatesOf(first) !== coordinatesOf(second))) return false;
  const issues = (r) => r.ends.notes.length + r.structure.hints.length + r.guessed.length + (r.unplaced || 0) + r.missing + r.result.continuityIssues.length;
  return second.missing <= first.missing && issues(second) < issues(first);
}

const markChanges = (before, after) => after.map((c) => {
  if (c._lengthSource === "coordinates") return c; // har sin egen forklaring
  const old = before.find((x) => String(x.id) === String(c.id) && x.component === c.component);
  if (old && (old.length_mm ?? null) === (c.length_mm ?? null)) return c;
  const what = old ? `Lengden er endret fra ${old.length_mm ?? "ukjent"} til ${c.length_mm ?? "ukjent"}` : "Delen ble lagt til";
  return { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), `${what} i ny gjennomgang. Kontroller mot tegningen`] };
});

/** AI finner topologien. Mål, plassering og avvik beregnes deterministisk. */
export async function analyzeRoute({ images, apiKey, model, orientation, customStandards, ocrTexts = [], lomItems = [], facts = {}, origin = { x: 0, y: 0, z: 0 }, onProgress = () => {}, zoomIn = null }) {
  const lom = modelledItems(lomItems);
  onProgress("Modellen følger rørtraseen. Store tegninger kan ta noen minutter");
  const prompt = getUserPrompt(orientation, customStandards, ocrTexts, lom, facts);
  const ask = (text, title) => callVision({ apiKey, model, images, system: getSystemPrompt(), prompt: text, maxTokens: 40000, timeoutMs: 300000, retry: false, title });
  const build = (answer) => {
    const observed = validateDimensionText(extractList(answer.json, ["components"])).map(toRouteItem);
    if (!observed.length) return null;
    const dims = checkAgainstDimensions(observed, facts.dimensions);
    const ordered = nippoFromBranch(dropFlangeBeforePlug(moveFlangesOffWeldedValves(nameFromList(withInchSizes(sanitizeRouteGeometry(dims.items, lom)), lom), lom), lom), lom); // [FASE 6-FIKS]
    const sized = (list) => withFlangeLengths(list, lom, placeRoute);
    const base = addGaskets(withFlangeFromEnds(sized(closeRoute(sized(ordered), answer.json?.endpoints, lom)), answer.json?.endpoints), answer.json?.endpoints, lom);
    const result = mergeSafely(lom, base, origin);
    const ends = checkEndpoints(result.components, answer.json?.endpoints);
    const guessed = result.components.filter((c) => c._estimatedLength || c._needsLengthReview || c._missingLeg || (c._lengthSource === "coordinates" && ["Flange", "Spectacle Blind"].includes(c.component)));
    const unplaced = result.components.filter((c) => c._unplaced).length;
    const checked = checkStructure(result.components, lom);
    const structure = { ...checked, hints: [...checked.hints, ...cutHints(cutFindings(result.components, answer.json?.endpoints, lom))] }; // [FASE 6-FIKS] 6o
    return { ...answer, observed, dims, base, result, ends, structure, guessed, unplaced, missing: result.lomIssues.reduce((n, i) => n + i.missing, 0) };
  };
  let run = build(await ask(prompt, "MTO 3D - Rute"));
  if (!run) throw new Error("Modellen fant ingen komponenter på tegningen. Prøv en annen modell, eller kontroller at riktig side er valgt.");

  // [FASE 5-FIKS] Går ikke tallene opp, får AI se på nytt, høyst to ganger. Koden avgjør om det ble bedre.
  const first = run;
  const pipesMissing = (r) => r.guessed.filter((c) => c.component === "Pipe");
  for (let round = 1; round <= 2; round++) {
    // Siste forsøk er bare for feil som flytter resten av modellen.
    if (run.truncated || !(run.ends.notes.length || run.structure.hints.length || (round === 1 ? run.guessed : pipesMissing(run)).length || (round === 1 && run.unplaced))) break;
    onProgress("Noe stemmer ikke. AI ser på de stedene en gang til");
    try {
      const findings = [...run.ends.hints, ...run.structure.hints, ...run.guessed.map((c) => (c._missingLeg ? `Målet fra hjørnet av bendet fram til del ${c.id} (${c.component} ${c.size_dn_nps}) mangler. Er det på tegningen, er det et eget rør etter bendet.` : `Del ${c.id} (${c.component} ${c.size_dn_nps}) mangler mål.`)), ...(run.result.components.some((c) => c._unplaced) ? [`Støttene og gjennomføringene ${run.result.components.filter((c) => c._unplaced).map((c) => `del ${c.id}`).join(", ")} mangler "offset_mm". Les målet fram til hver av dem, og bruk "offset_from" når det går fra den forrige. Går målet til enden av røret, bruk "offset_end_mm".`] : []), ...run.result.lomIssues.map((i) => `Mangler ${i.missing} × ${i.component} ${i.size}.`)];
      const next = build(await ask(prompt + getReviewPrompt(run.observed, findings), "MTO 3D - Kontroll"));
      if (!next || !isBetterRun(run, next)) break;
      run = next;
    } catch (err) {
      console.warn("Ny gjennomgang feilet, beholder forrige resultat:", err);
      break;
    }
  }
  if (run !== first) {
    run = { ...run, base: markChanges(first.base, run.base), second: true };
    run.result = mergeSafely(lom, run.base, origin);
  }
  // [FASE 6-FIKS] Støtter og gjennomføringer uten mål får et eget, kort spørsmål. Resten av modellen røres ikke.
  const read = new Map();
  const askMarks = async (pictures) => {
    const ids = run.result.components.filter((c) => c._unplaced).map((c) => String(c.id));
    const { json } = await callVision({ apiKey, model, images: pictures, prompt: getMarksPrompt(run.observed, ids), maxTokens: 8000, timeoutMs: 120000, retry: false, title: "MTO 3D - Støtter", system: "Du leser bare mål til støtter og gjennomføringer på en ISO-tegning. Returner KUN JSON." });
    readNumbers(json?.marks, run.observed).forEach((n, id) => read.set(id, n));
    const next = build({ ...run, json: { ...run.json, components: withMarkAnswer(extractList(run.json, ["components"]), resolveMarks(run.observed, json?.marks, json?.order), ids) } });
    if (!next || !isBetterRun(run, next)) return;
    const noted = new Map(run.base.map((c) => [String(c.id), (c._reviewReasons || []).filter((r) => /i ny gjennomgang/.test(r))]));
    next.base = next.base.map((c) => { const own = noted.get(String(c.id)); return own?.length ? { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), ...own] } : c; });
    run = { ...next, second: run.second, result: mergeSafely(lom, next.base, origin) };
  };
  if (run.unplaced && !run.truncated) {
    try {
      onProgress("Leter etter mål til støtter og gjennomføringer");
      await askMarks(images);
      if (run.unplaced && zoomIn) {
        // Dimensjonslinjen kan være delt mellom utsnittene. Nå får hvert merke sitt eget.
        onProgress("Zoomer inn på støtter og gjennomføringer");
        const ids = run.result.components.filter((c) => c._unplaced).map((c) => String(c.id));
        const { json } = await callVision({ apiKey, model, images: images.slice(0, 1), prompt: getPlacesPrompt(run.result.components, ids), maxTokens: 8000, timeoutMs: 120000, retry: false, title: "MTO 3D - Steder" });
        const places = Object.entries(readPlaces(json, ids)).slice(0, 4), pictures = [];
        for (const [id, place] of places) pictures.push({ label: `UTSNITT rundt del ${id}`, dataUrl: await zoomIn(place) });
        if (pictures.length) await askMarks([...images.slice(0, 1), ...pictures]);
      }
    } catch (err) {
      console.warn("Spørsmålet om støtter feilet, beholder modellen:", err);
    }
    const lost = new Set(run.result.components.filter((c) => c._unplaced && read.has(String(c.id))).map((c) => String(c.id)));
    if (lost.size) {
      run.base = run.base.map((c) => (lost.has(String(c.id)) ? { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), `AI leste ${read.get(String(c.id))}, men plassen ble ikke sikker`] } : c));
      run.result = mergeSafely(lom, run.base, origin);
    }
  }
  const { truncated, dims, base, ends } = run;
  let { result } = run;

  if (!run.second && !ends.notes.length && !run.structure.hints.length && !run.guessed.length && result.lomIssues.length > 0 && result.lomIssues.length <= 8) {
    onProgress("Leter etter komponenter som mangler mot MTO");
    try {
      const rescan = await callVision({
        apiKey, model, images, prompt: getTargetedRescanPrompt(result.lomIssues), maxTokens: 8000, timeoutMs: 45000, retry: false, title: "MTO 3D - Etterlysning",
        system: "Du er en assistent som kun leter etter spesifikke manglende komponenter på en ISO-tegning. Returner KUN JSON.",
      });
      const maxId = base.reduce((m, c) => Math.max(m, parseInt(c.id, 10) || 0), 0);
      const known = new Set(base.map((c) => String(c.id)));
      const extra = selectRescanItems(extractList(rescan.json, ["components"]).map(toRouteItem), result.lomIssues)
        // Uten kjent forgjenger vet vi ikke hvor delen sitter – da legges den ikke inn.
        .filter((c) => known.has(String(c.connects_from ?? "").replace("BRANCH:", "")))
        .map((c, i) => ({ ...c, id: String(maxId + i + 1), confidence: Math.min(c.confidence || 0.5, 0.5), _needsReview: true, _reviewReasons: ["Funnet i ekstra søk etter manglende deler"] }));
      if (extra.length) result = mergeSafely(lom, [...base, ...sanitizeRouteGeometry(extra, lom).map((c, i) => ({ ...c, connects_from: extra[i].connects_from }))], origin);
    } catch (err) {
      console.warn("Ekstra søk feilet, beholder første resultat:", err);
    }
  }

  const { diagnostics, ...split } = splitResult(result, lom);
  // [FASE 5-FIKS]
  const endpoints = run.json?.endpoints || [];
  const { components, notes } = routeNotes(split.components, endpoints, lom);
  diagnostics.extraIssues = withoutJoints(diagnostics.extraIssues, lomItems);
  diagnostics.drawingNotes = notes;
  diagnostics.endpoints = endpoints; // kontrollen gjøres på nytt når en lengde rettes i tabellen
  if (!diagnostics.lomIssues.length && !diagnostics.extraIssues.length && !diagnostics.continuityIssues.length) diagnostics.reconciliationStatus = "safe";
  if (truncated) diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, "Svaret fra modellen ble kuttet. Komponenter kan mangle."];
  if (dims.unmatched) diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, `${dims.unmatched} rørlengder finnes ikke som måltall på tegningen. Se radene merket «Kontroller».`];
  return { components, diagnostics };
}

/** PCF er målte data: aldri gjennom sanitizeRouteGeometry (se FASE 2d). */
export function analyzePcf(pcfComponents, pcfWarnings, lomItems = []) {
  const { components, diagnostics } = splitResult(mergeSafely(modelledItems(lomItems), pcfComponents, { x: 0, y: 0, z: 0 }), lomItems);
  // [FASE 3e] Grener starter på teens grenpunkt og ikke i enden av den. Koblingen er allerede
  // bekreftet av sammenfallende punkter, så avstanden til enden er ikke et brudd.
  const wasBroken = diagnostics.continuityIssues.length > 0;
  diagnostics.continuityIssues = diagnostics.continuityIssues.filter((i) => !components[i.index]?._connectionVerified);
  if (wasBroken && !diagnostics.continuityIssues.length && !diagnostics.lomIssues.length && !diagnostics.extraIssues.length) diagnostics.reconciliationStatus = "safe";
  diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, ...pcfWarnings];
  return { components, diagnostics };
}
