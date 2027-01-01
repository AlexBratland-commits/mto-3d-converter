import { partFromWords } from "./dictionary.js";
import { compareParts, modelledItems, recheck } from "./modelCheck.js";
import { keepProvenPlugs, listLengthInfo, withListLengths } from "./listLengths.js"; // [FASE 10-FIKS] 10d
import { doubleMeasureInfo, withoutDoubleMeasures } from "./doubleMeasure.js"; // [FASE 10-FIKS]
import { closeRoute, withFlangeFromEnds, withInchSizes } from "./closure.js";
import { canonicalSizeKey, normalizeSizeToDN } from "./parseUtils.js";
import { calculateAbsoluteCoordinatesLinear, buildRouteFromGraph, validateTopologyRules, validateContinuityLinear, normalizeComponentName, normalizeRouteItem, sanitizeRouteGeometry, validateDimensionText } from "./geometryEngine.js";
import { getSystemPrompt, getUserPrompt, getTargetedRescanPrompt, getReviewPrompt } from "./aiPrompts.js";
import { callVision, extractList } from "./aiClient.js";
import { dropFlangeBeforePlug, moveFlangesOffWeldedValves, nameFromList, nippoFromBranch, withFlangeLengths, withListedFlanges } from "./flanges.js";
import { addGaskets } from "./gaskets.js";
import { getMarksPrompt, getPlacesPrompt, readNumbers, readPlaces, resolveMarks, withMarkAnswer } from "./marks.js";
import { placeRoute, checkEndpoints, checkStructure, routeNotes, cutFindings, cutHints } from "./routePlacement.js";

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
  // [FASE 6-FIKS] 6r: tellingen er felles med kontrollen etter rettinger, og går begge veier.
  const routeNormalized = routeItems.map(i => ({ ...i, normalizedType: normalizeComponentName(i.component || ''), normalizedSize: canonicalSizeKey(i.size_dn_nps || i.size) }));
  const counted = compareParts(routeItems, lomItems);
  let { lomIssues, extraIssues } = counted;

  if (extraIssues.length > 0 && lomIssues.length > 0) {
    extraIssues.forEach((extra) => {
      const targetComponent = correctionMap[extra.component.toUpperCase()];
      // [FASE 6-FIKS] 6u: bare når listen ikke har typen i det hele tatt, én del om gangen, og alltid synlig på raden.
      while (targetComponent && !extra.expected && extra.extra > 0) {
        const missing = lomIssues.find(m => m.component.toUpperCase() === targetComponent && m.size === extra.size && m.missing > 0);
        const at = routeNormalized.findIndex(c => c.component === extra.component && canonicalSizeKey(c.size_dn_nps || c.size) === extra.size);
        if (!missing || at === -1) break;
        const name = targetComponent.charAt(0) + targetComponent.slice(1).toLowerCase(), old = routeNormalized[at];
        routeNormalized[at] = { ...old, component: name, normalizedType: name, _autoFixed: true, _needsReview: true, _reviewReasons: [...(old._reviewReasons || []), `Lest som ${old.component}, men materiallisten har bare ${name} i denne størrelsen`] };
        missing.missing--; missing.found++;
        extra.extra--; extra.found--;
      }
    });
    lomIssues = lomIssues.filter(m => m.missing > 0);
    extraIssues = extraIssues.filter(e => e.extra > 0);
  }

  const { components: withCoords, topologyWarnings, continuityIssues: graphContinuityIssues, usedGraphSchema } = buildRouteFromGraph(routeNormalized, originPoint);
  const ruleWarnings = validateTopologyRules(routeNormalized);
  const continuityIssues = usedGraphSchema ? graphContinuityIssues : validateContinuityLinear(withCoords);
  const reconciliationStatus = (lomIssues.length === 0 && extraIssues.length === 0 && continuityIssues.length === 0) ? 'safe' : 'deviation';

  return { components: withCoords, lomIssues, extraIssues, topologyWarnings, ruleWarnings, continuityIssues, usedGraphSchema, reconciliationStatus };
};

export { modelledItems }; // [FASE 6-FIKS] 6r: flyttet til modelCheck.js

// Måltall fra tekstlaget er eksakte. En AI-lengde som ikke finnes der er feillest eller
// summert av modellen. Den beholdes som observasjon, men flagges.
export function checkAgainstDimensions(items, dimensions = []) {
  if (!dimensions.length) return { items, unmatched: 0 };
  let unmatched = 0;
  const known = new Set(dimensions);
  const smallest = 10; // [FASE 8-FIKS] 8b: listen har ikke mål under 10 mm
  const checked = items.map((c) => {
    const len = Number(c.length_mm);
    // [FASE 10-FIKS] 10b: et mål med desimaler er det samme når AI har rundet det til hel mm.
    if (len > 0 && (known.has(len) || dimensions.some((d) => !Number.isInteger(d) && Math.abs(d - len) < 1))) return { ...c, _onDrawing: true };
    if (normalizeComponentName(c.component) !== "Pipe" || !(len >= smallest)) return c;
    unmatched++;
    return { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), `${len} mm finnes ikke som måltall på tegningen`], confidence: Math.min(c.confidence || 1, 0.3) };
  });
  return { items: checked, unmatched };
}

// F3: Pass 4 har aldri fått inn et svar. Nå som den virker, begrenses den til det antallet
// MTO-en faktisk mangler, slik at modellen ikke kan legge til mer enn det.
export function selectRescanItems(candidates, lomIssues, known = null) {
  const budget = new Map(lomIssues.map((i) => [`${normalizeComponentName(i.component)}_${canonicalSizeKey(i.size)}`, i.missing]));
  // [FASE 8-FIKS] 8c: uten kjent forgjenger vet vi ikke hvor delen sitter. Den skal heller ikke ta plassen til en som kan brukes.
  return candidates.filter((c) => !known || known.has(String(c.connects_from ?? "").replace("BRANCH:", ""))).filter((c) => {
    const key = `${normalizeComponentName(c.component)}_${canonicalSizeKey(c.size_dn_nps)}`;
    const left = budget.get(key) || 0;
    if (left > 0) budget.set(key, left - 1);
    return left > 0;
  });
}

// [FASE 8-FIKS] 8b: AI sin egen tvil, og lengder uten avskrevet måltall. Ingenting rettes, det blir bare synlig.
const DOUBT = 0.5;
const withOwnDoubt = (c) => { const sure = c?.confidence ?? c?.conf; return sure !== null && sure !== undefined && sure !== "" && Number(sure) < DOUBT ? { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), "AI oppga selv at avlesningen av delen er usikker"] } : c; };
// [FASE 10-FIKS] 10g: en sveiseåpning er et kort rør i modellen.
const gapAsPipe = (c) => (normalizeComponentName(c.component) === "WeldGap" && Number(c.length_mm) > 0 && Number(c.length_mm) <= 5 ? { ...c, component: "Pipe" } : c);
const unwritten = (c) => (Number(c.length_mm) > 0 && !c.dimension_text && ["Pipe", "Valve", "Flange", "Reducer", "Nipple"].includes(normalizeComponentName(c.component)) ? { ...c, _unwritten: true } : c);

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
  const issues = (r) => r.ends.notes.length + r.structure.hints.length + r.guessed.length + (r.unplaced || 0) + r.missing + (r.extra || 0) + r.result.continuityIssues.length; // [FASE 8-FIKS] 8c: flere deler enn listen er også feil
  return second.missing <= first.missing && issues(second) < issues(first);
}

const CHANGES = { length_mm: "Lengden", direction: "Retningen", size_dn_nps: "Størrelsen", connects_from: "Koblingen", skew: "Skråmålet", fall: "Fallet", fall_direction: "Fallretningen" };
const plain = (v) => (v === null || v === undefined ? "" : typeof v === "object" ? Object.entries(v).map(([k, n]) => `${k} ${n}`).join(" ") : String(v));
/** Deler som var med i første lesning, men ikke i den nye, per type og størrelse. */
const droppedParts = (before, after) => {
  const count = (list) => list.reduce((m, c) => m.set(`${c.component} ${c.size_dn_nps || ""}`.trim(), (m.get(`${c.component} ${c.size_dn_nps || ""}`.trim()) || 0) + 1), new Map()), now = count(after);
  return [...count(before)].map(([k, n]) => [k, n - (now.get(k) || 0)]).filter(([, n]) => n > 0).map(([k, n]) => `${n} × ${k}`);
};
// [FASE 10-FIKS] 10e: en støtte på samme rør er ikke flyttet om koblingen er skrevet som gren.
const valueOf = (c, k) => (k === "connects_from" && ["Support", "DeckPenetration"].includes(c.component) ? plain(c[k]).replace(/^BRANCH:/, "") : plain(c[k]));
export const markChanges = (before, after) => after.map((c) => {
  if (c._lengthSource === "coordinates") return c; // har sin egen forklaring
  const old = before.find((x) => String(x.id) === String(c.id) && x.component === c.component);
  // [FASE 8-FIKS] 8c: alt som flytter eller endrer delen, ikke bare lengden.
  const changed = old ? Object.entries(CHANGES).filter(([k]) => valueOf(old, k) !== valueOf(c, k)).map(([k, name]) => `${name} er endret fra ${plain(old[k]) || "ukjent"} til ${plain(c[k]) || "ukjent"}`) : [];
  if (old && !changed.length) return c;
  const what = old ? changed.join(", ") : "Delen ble lagt til";
  return { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), `${what} i ny gjennomgang. Kontroller mot tegningen`] };
});

/** [FASE 10-FIKS] 10e: endringene i det AI leste, satt på delene i modellen. Rør koden selv har delt eller kortet, er ikke endret. */
const withChanges = (first, next) => {
  const noted = new Map(markChanges(first.ordered, next.ordered).map((c, i) => [String(c.id), (c._reviewReasons || []).slice((next.ordered[i]._reviewReasons || []).length)]));
  return next.base.map((c) => { const own = noted.get(String(c.id)); return own?.length && c._lengthSource !== "coordinates" ? { ...c, _needsReview: true, _reviewReasons: [...(c._reviewReasons || []), ...own] } : c; });
};

/** AI finner topologien. Mål, plassering og avvik beregnes deterministisk. */
export async function analyzeRoute({ images, apiKey, model, orientation, customStandards, ocrTexts = [], lomItems = [], facts = {}, origin = { x: 0, y: 0, z: 0 }, onProgress = () => {}, zoomIn = null, words = [] }) {
  const lom = modelledItems(lomItems);
  onProgress("Modellen følger rørtraseen. Store tegninger kan ta noen minutter");
  const prompt = getUserPrompt(orientation, customStandards, ocrTexts, lom, facts);
  const ask = (text, title) => callVision({ apiKey, model, images, system: getSystemPrompt(), prompt: text, maxTokens: 40000, timeoutMs: 300000, retry: false, title });
  const build = (answer) => {
    const observed = validateDimensionText(extractList(answer.json, ["components"]).map(withOwnDoubt)).map(toRouteItem).map((c) => partFromWords(c, words)).map(gapAsPipe); // [FASE 7-FIKS] 7c
    if (!observed.length) return null;
    const dims = checkAgainstDimensions(observed.map(unwritten), facts.dimensions);
    const ordered = withListedFlanges(nippoFromBranch(dropFlangeBeforePlug(moveFlangesOffWeldedValves(nameFromList(withInchSizes(sanitizeRouteGeometry(dims.items, lom)), lom), lom), lom), lom), lom); // [FASE 6-FIKS]
    const sized = (list) => withFlangeLengths(list, lom, placeRoute);
    // [FASE 10-FIKS] 10a, 10d: lengdene fra listen, og mål som allerede har dem med.
    const fitted = (plugs) => withoutDoubleMeasures(sized(withListLengths(ordered, lom, { plugs })), answer.json?.endpoints, lom);
    const measures = keepProvenPlugs(fitted(true), fitted(false));
    const base = addGaskets(withFlangeFromEnds(sized(closeRoute(measures, answer.json?.endpoints, lom)), answer.json?.endpoints), answer.json?.endpoints, lom);
    const result = mergeSafely(lom, base, origin);
    const ends = checkEndpoints(result.components, answer.json?.endpoints);
    const guessed = result.components.filter((c) => c._estimatedLength || c._needsLengthReview || c._missingLeg || (c._lengthSource === "coordinates" && ["Flange", "Spectacle Blind"].includes(c.component)));
    const unplaced = result.components.filter((c) => c._unplaced).length;
    const checked = checkStructure(result.components, lom);
    const structure = { ...checked, hints: [...checked.hints, ...cutHints(cutFindings(result.components, answer.json?.endpoints, lom))] }; // [FASE 6-FIKS] 6o
    return { ...answer, observed, dims, ordered, base, result, ends, structure, guessed, unplaced, missing: result.lomIssues.reduce((n, i) => n + i.missing, 0), extra: lom.length ? result.extraIssues.reduce((n, i) => n + i.extra, 0) : 0 };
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
    run = { ...run, base: withChanges(first, run), second: true };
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
        apiKey, model, images, prompt: getTargetedRescanPrompt(result.lomIssues, result.components), maxTokens: 8000, timeoutMs: 45000, retry: false, title: "MTO 3D - Etterlysning",
        system: "Du er en assistent som kun leter etter spesifikke manglende komponenter på en ISO-tegning. Returner KUN JSON.",
      });
      const maxId = base.reduce((m, c) => Math.max(m, parseInt(c.id, 10) || 0), 0);
      const known = new Set(base.map((c) => String(c.id)));
      const extra = selectRescanItems(extractList(rescan.json, ["components"]).map(toRouteItem), result.lomIssues, known)
        .map((c, i) => ({ ...c, id: String(maxId + i + 1), confidence: Math.min(c.confidence || 0.5, 0.5), _needsReview: true, _reviewReasons: ["Funnet i ekstra søk etter manglende deler"] }));
      if (extra.length) result = mergeSafely(lom, [...base, ...sanitizeRouteGeometry(extra, lom, { link: false }).map((c, i) => ({ ...c, connects_from: extra[i].connects_from }))], origin);
    } catch (err) {
      console.warn("Ekstra søk feilet, beholder første resultat:", err);
    }
  }

  const { diagnostics, ...split } = splitResult(result, lom);
  // [FASE 5-FIKS]
  const endpoints = run.json?.endpoints || [];
  const { components, notes, info } = routeNotes(split.components, endpoints, lom);
  diagnostics.drawingNotes = notes;
  diagnostics.info = [...info, ...listLengthInfo(components), ...doubleMeasureInfo(components)]; // [FASE 10-FIKS] 10a
  diagnostics.endpoints = endpoints; // kontrollen gjøres på nytt når en lengde rettes i tabellen
  const dropped = run !== first && !lom.length ? droppedParts(first.ordered, run.ordered) : []; // [FASE 8-FIKS] 8c
  if (dropped.length) diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, `Den nye gjennomgangen tok bort ${dropped.join(", ")}. Kontroller at det ikke står på tegningen.`];
  if (truncated) diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, "Svaret fra modellen ble kuttet. Komponenter kan mangle."];
  if (dims.unmatched) diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, `${dims.unmatched} rørlengder finnes ikke som måltall på tegningen. Se radene merket «Kontroller».`];
  return { components, diagnostics: recheck(components, diagnostics, lomItems) }; // [FASE 6-FIKS] 6r
}

/** PCF er målte data: aldri gjennom sanitizeRouteGeometry (se FASE 2d). */
export function analyzePcf(pcfComponents, pcfWarnings, lomItems = [], notes = []) {
  const { components, diagnostics } = splitResult(mergeSafely(modelledItems(lomItems), pcfComponents, { x: 0, y: 0, z: 0 }), lomItems);
  // [FASE 6-FIKS] 6r: hull regnes mot alle punktene på delen foran, så en gren som starter på teens grenpunkt, er ikke et brudd.
  diagnostics.topologyWarnings = [...diagnostics.topologyWarnings, ...pcfWarnings];
  return { components, diagnostics: recheck(components, { ...diagnostics, drawingNotes: notes }, lomItems) };
}
