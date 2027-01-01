import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toStep } from "./services/stepSolids"; // [FASE 6-FIKS]
import { downloadWorkbook, mtoRow, toCsv } from "./services/workbookExport";
import { buildUnits } from "./services/units";
import { insulationSummary } from "./services/insulation";
import { modelledItems, openFindings, recheck } from "./services/modelCheck";
import { approveRow } from "./services/rowEdits";
import { applyWords, companiesIn, deleteWord, importWords, loadWords, saveWord, unknownWords, wordsFor } from "./services/dictionary"; // [FASE 7-FIKS]
import { reviewReasons } from "./services/marks";
import { applyLengthEdits, routeNotes, staleNotes } from "./services/routePlacement";
import { clearActiveProject, createProject, getActiveProjectId, saveProjectData, saveProjectSetting } from "./services/projectStore";
import DrawingUploader from "./components/DrawingUploader";
import LOMTabellUploader from "./components/LOMTabellUploader";
import EditableTable from "./components/EditableTable";
import CompanyPicker from "./components/CompanyPicker";
import DictionaryPanel from "./components/DictionaryPanel";
import UnitsPanel from "./components/UnitsPanel";
import ProcessPanel from "./components/ProcessPanel";
import CheckPanel from "./components/CheckPanel";
import ValvePanel from "./components/ValvePanel";
import DiagnosticsPanel from "./components/DiagnosticsPanel";
import ProjectManager from "./components/ProjectManager";
import { currentModel } from "./services/models";
import { toView } from "./services/cadSegments";
import { withPcfData } from "./services/pcfData";
import PCFEksport from "./components/PCFEksport";
import DiffComparison from "./components/DiffComparison";
import ErrorBoundary from "./components/ErrorBoundary";
import { loadViewer, loadZip, preload } from "./services/lateFiles";
import ResultsPanel from "./components/ResultsPanel";
import { IconDiff, IconDrawing, IconKey, IconMTO, IconModel, IconPCF, IconUnits, IconWords } from "./components/Icons";

// 3D-biblioteket er over halve appen. Det hentes i bakgrunnen etter at siden er vist. [FASE 6-FIKS] 6p
const Viewer3D = lazy(loadViewer);

const EMPTY_DIAGNOSTICS = { lomIssues: [], extraIssues: [], pipeIssues: [], topologyWarnings: [], ruleWarnings: [], continuityIssues: [], reconciliationStatus: "unknown" };
const readSetting = (key, fallback) => localStorage.getItem(`mto3d_${key}`) ?? fallback;
const defaultSettings = () => ({
  model: currentModel(readSetting("model", "")), // [FASE 9-FIKS]
  orientation: readSetting("orientation", "elevation"),
  customStandards: readSetting("custom_standards", ""),
  useOCR: readSetting("use_ocr", "true") === "true",
  doubleRead: readSetting("double_read", "true") === "true",
  company: "", // [FASE 7-FIKS] 7a: følger prosjektet, aldri forrige kunde
});
const SETTING_STORAGE = { model: "model", orientation: "orientation", customStandards: "custom_standards", useOCR: "use_ocr", doubleRead: "double_read" };

const VIEWS = [
  { id: "drawing", label: "Tegninger", icon: IconDrawing, title: "Tegninger", lead: "Les inn isometrier og velg hva som skal hentes ut." },
  { id: "mto", label: "MTO", icon: IconMTO, title: "Materialliste", lead: "Kontroller og rett. Denne listen er fasit for 3D-modellen og enhetene." },
  { id: "words", label: "Ordbok", icon: IconWords, title: "Ordbok", lead: "Forklar kundens ord og koder én gang, så husker appen dem på neste tegning." },
  { id: "units", label: "Enheter", icon: IconUnits, title: "Enheter", lead: "Ventiler, flenser og støtter som kan trenge isolasjonskasse." },
  { id: "model", label: "3D-modell", icon: IconModel, title: "3D-modell", lead: "Rørtrase med retning og ytterdiameter, klar for Inventor." },
  { id: "pcf", label: "PCF", icon: IconPCF, title: "PCF", lead: "Eksporter modellen som PCF." },
  { id: "diff", label: "Sammenlign", icon: IconDiff, title: "Sammenlign", lead: "Finn forskjeller mellom to datasett." },
];

function saveFile(content, name, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// [FASE 6-FIKS] CSV av modellen: felt med enkle verdier, og hva som må kontrolleres.
const modelRow = (c) => ({ ...Object.fromEntries(Object.entries(c).filter(([k, v]) => !k.startsWith("_") && (v === null || typeof v !== "object"))), lengdekilde: c._lengthSource ?? "", Kontroller: reviewReasons(c).join("; ") });

export default function App() {
  const [view, setView] = useState("drawing");
  const [pages, setPages] = useState([]);
  const [lomRows, setLomRows] = useState([]);
  const [components, setComponents] = useState(null);
  const [diagnostics, setDiagnostics] = useState(EMPTY_DIAGNOSTICS);
  const [resultLom, setResultLom] = useState([]);
  const [settings, setSettings] = useState(defaultSettings);
  const [asmeOn, setAsmeOn] = useState(true);
  const [insulationOn, setInsulationOn] = useState(true);
  const [showDimensions, setShowDimensions] = useState(false);
  // [FASE 6-FIKS] 6z: nøkkelen kan holdes i fanen i stedet for å ligge på maskinen.
  const [keepKey, setKeepKey] = useState(() => readSetting("keep_key", "true") === "true");
  const [apiKey, setApiKey] = useState(() => localStorage.getItem("mto3d_openrouter_key") || sessionStorage.getItem("mto3d_openrouter_key") || "");
  const storeKey = (key, keep) => {
    setApiKey(key); setKeepKey(keep);
    localStorage.setItem("mto3d_keep_key", String(keep));
    (keep ? sessionStorage : localStorage).removeItem("mto3d_openrouter_key");
    (keep ? localStorage : sessionStorage).setItem("mto3d_openrouter_key", key);
  };
  const [viewerKey, setViewerKey] = useState(0);
  const [sheetKey, setSheetKey] = useState(0);
  const [diffA, setDiffA] = useState(null);
  const [diffB, setDiffB] = useState(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const sources = useRef(new Map());
  const keyInput = useRef(null);

  // Appen starter med blankt ark. Da må heller ikke forrige prosjekt stå som aktivt,
  // ellers overskriver autolagringen det med nye data.
  const [started] = useState(() => { clearActiveProject(); return true; });

  const notify = useCallback((text, tone = "ok") => {
    const id = `${Date.now()}${Math.random()}`;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "ok" ? 4500 : 9000);
  }, []);

  useEffect(() => { preload(); }, []); // [FASE 6-FIKS] 6p

  /* ── Lagring ───────────────────────────────────────────────────── */
  // [FASE 6-FIKS] 6w: er prosjektet endret i en annen fane, slutter denne fanen å lagre i det.
  const saveFailed = useCallback((err) => {
    if (err.name !== "ProjectConflict") { notify("Prosjektet ble ikke lagret. Nettleserens lagringsplass er full.", "bad"); return; }
    clearActiveProject();
    window.dispatchEvent(new Event("mto3d-projects-changed"));
    notify(`${err.message} Det du gjør her, lagres ikke lenger. Trykk «Lagre» for å ta vare på det som et nytt prosjekt, eller åpne prosjektet på nytt.`, "bad");
  }, [notify]);
  const persist = useCallback((field, value) => {
    if (!getActiveProjectId()) return;
    try { saveProjectData(field, value); } catch (err) { saveFailed(err); }
  }, [saveFailed]);
  useEffect(() => { if (started) persist("mtoComponents", lomRows); }, [started, lomRows, persist]);
  useEffect(() => { persist("pages", pages); }, [pages, persist]);
  useEffect(() => { persist("aiComponents", components); }, [components, persist]);
  useEffect(() => { persist("diagnostics", { ...diagnostics, resultLom }); }, [diagnostics, resultLom, persist]);

  // [FASE 5-FIKS] En rettet lengde flytter modellen, og kontrollen mot tegningen regnes på nytt.
  const editComponents = (rows) => {
    const moved = applyLengthEdits(components || [], rows);
    // [FASE 6-FIKS] 6r: hele kontrollen gjøres på nytt, ikke bare den mot koordinatene.
    const noted = diagnostics.endpoints ? routeNotes(moved, diagnostics.endpoints, resultLom) : { components: moved, notes: moved !== rows ? staleNotes(diagnostics.drawingNotes) : diagnostics.drawingNotes, info: diagnostics.info };
    setComponents(noted.components);
    setDiagnostics(recheck(noted.components, { ...diagnostics, drawingNotes: noted.notes, info: noted.info }, resultLom));
  };

  // [FASE 5-FIKS] Uten prosjekt blir alt borte når siden lastes på nytt. Da spør nettleseren først.
  const unsaved = lomRows.length > 0 || !!components;
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (e) => { if (!getActiveProjectId()) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  /* ── [FASE 7-FIKS] Ordbok per kunde ────────────────────────────── */
  const [dictionary, setDictionary] = useState(loadWords);
  const [draft, setDraft] = useState(null);
  const words = useMemo(() => wordsFor(dictionary, settings.company), [dictionary, settings.company]);
  const unknown = useMemo(() => unknownWords(lomRows, words), [lomRows, words]);
  useEffect(() => { setLomRows((rows) => applyWords(rows, words)); }, [lomRows, words]);
  useEffect(() => {
    const reload = (e) => { if (e.key === "mto3d_dictionary") setDictionary(loadWords()); };
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);
  const changeWords = (change, text) => {
    let list;
    try { list = change(); } catch (err) { notify(err.name === "QuotaExceededError" ? "Ordet ble ikke lagret. Nettleserens lagringsplass er full." : err.message, "bad"); return false; }
    const next = applyWords(lomRows, wordsFor(list, settings.company)), n = next.filter((r, i) => r !== lomRows[i]).length;
    setDictionary(list);
    notify(`${text} ${n ? `${n} ${n === 1 ? "rad" : "rader"} i listen er oppdatert.${components ? " Bygg 3D på nytt for å ta det med i modellen." : ""}` : ""}`.trim());
    return true;
  };
  const fetchWords = (text) => {
    let report;
    if (!changeWords(() => { report = importWords(text); return report.list; }, "Ordboken er hentet inn.")) return;
    if (report.kept.length) notify(`${report.kept.length === 1 ? "Ett ord har" : `${report.kept.length} ord har`} en annen forklaring her fra før. Din er beholdt: ${report.kept.slice(0, 5).join(", ")}`, "warn");
  };
  const changeCompany = (company) => {
    setSettings((s) => ({ ...s, company }));
    try { saveProjectSetting("company", company); } catch (err) { saveFailed(err); }
  };
  const explain = (row) => { const [u] = unknownWords([row], words); setDraft(u?.word || { term: u?.term || row.component }); setView("words"); };

  const changeSetting = (key, value) => {
    setSettings((s) => ({ ...s, [key]: value }));
    localStorage.setItem(`mto3d_${SETTING_STORAGE[key]}`, String(value));
    try { saveProjectSetting(key, value); } catch (err) { saveFailed(err); }
  };

  const handleProjectChange = (proj, { created = false } = {}) => {
    if (proj) setDictionary(loadWords()); // [FASE 7-FIKS] 7d: en kopi kan ha med ord
    if (created) changeCompany(settings.company);
    if (created && (lomRows.length || pages.length || components)) {
      // Nytt prosjekt når noe allerede er lest inn: ta arbeidet med i stedet for å tømme arket.
      persist("mtoComponents", lomRows); persist("pages", pages); persist("aiComponents", components);
      persist("diagnostics", { ...diagnostics, resultLom });
      notify("Prosjektet er opprettet med det du har lest inn.");
      return;
    }
    const { resultLom: savedLom, ...savedDiagnostics } = proj?.data?.diagnostics || {};
    sources.current.clear();
    setPages(proj?.data?.pages || []);
    setLomRows(proj?.data?.mtoComponents || []);
    setComponents(proj?.data?.aiComponents || proj?.data?.pcfComponents || null);
    setDiagnostics({ ...EMPTY_DIAGNOSTICS, ...savedDiagnostics });
    setResultLom(savedLom || proj?.data?.mtoComponents || []);
    setSettings({ ...defaultSettings(), ...Object.fromEntries(Object.entries(proj?.settings || {}).filter(([k, v]) => (k in SETTING_STORAGE || k === "company") && v !== undefined).map(([k, v]) => [k, k === "model" ? currentModel(v) : v])), /* [FASE 9-FIKS] */ ...(created ? { company: settings.company } : {}) });
    setAsmeOn(proj?.settings?.asmeOn ?? true);
    setShowDimensions(proj?.settings?.showDimensions ?? false);
  };

  // [FASE 5-FIKS] Lagre det som er lest, uten å måtte finne prosjektmenyen først.
  const saveAsProject = () => {
    if (getActiveProjectId()) { notify("Prosjektet lagres automatisk."); return; }
    const suggestion = pages[0]?.fileName?.replace(/\.[^.]+$/, "") || "Nytt prosjekt";
    const name = window.prompt("Hva skal prosjektet hete?", suggestion);
    if (name === null) return;
    let proj;
    try { proj = createProject(name.trim() || suggestion); } // [FASE 6-FIKS] 6z
    catch { notify("Prosjektet ble ikke lagret. Nettleserens lagringsplass er full. Last ned filene du trenger før du lukker siden.", "bad"); return; }
    window.dispatchEvent(new Event("mto3d-projects-changed"));
    handleProjectChange(proj, { created: true });
  };

  // [FASE 5-FIKS] «Ny»: blankt ark. Aktivt prosjekt lukkes først, ellers lagres tomt ark over det.
  const startNew = () => {
    const saved = getActiveProjectId();
    if (!window.confirm(saved
      ? "Starte på nytt med blankt ark? Prosjektet du har åpent, blir liggende lagret."
      : "Starte på nytt? Tegninger, MTO og 3D-modell er ikke lagret og blir borte.")) return;
    clearActiveProject();
    window.dispatchEvent(new Event("mto3d-projects-changed"));
    sources.current.clear();
    setPages([]); setLomRows([]); setComponents(null); setDiagnostics(EMPTY_DIAGNOSTICS); setResultLom([]);
    setSettings((s) => ({ ...s, company: "" })); // [FASE 7-FIKS] 7a
    setSheetKey((k) => k + 1);
  };

  /* ── Avledet ───────────────────────────────────────────────────── */
  const units = useMemo(() => buildUnits(lomRows, pages), [lomRows, pages]);
  const scoredLom = useMemo(() => modelledItems(resultLom), [resultLom]);
  const reviewRows = lomRows.filter((r) => r._needsReview).length;
  const counts = { drawing: pages.length, mto: lomRows.length, units: units.length, model: components?.length || 0, words: unknown.length };

  /* ── Eksport ───────────────────────────────────────────────────── */
  const exportXlsx = (list) => { if (!downloadWorkbook({ units: list, rows: lomRows, pages }, "MTO_flow.xlsx")) notify("Ingen data å eksportere ennå.", "warn"); };
  // [FASE 6-FIKS] 6v: en fil av modellen skal ikke lastes ned uten at åpne avvik er sett.
  const findings = useMemo(() => (components ? openFindings(diagnostics, lomRows) : []), [components, diagnostics, lomRows]);
  const allowed = () => !findings.length || window.confirm(`Modellen har ${findings.length} ${findings.length === 1 ? "åpent punkt" : "åpne punkter"}:\n\n${findings.slice(0, 8).map((f) => `• ${f}`).join("\n")}${findings.length > 8 ? `\n… og ${findings.length - 8} til` : ""}\n\nVil du laste ned filen likevel?`);
  // [FASE 3e] F9: visningen har Y opp, modellen har Z opp.
  const viewComponents = useMemo(() => {
    const view = toView(components || []);
    return insulationOn ? view : view.map((c) => ({ ...c, _hideInsulation: true }));
  }, [components, insulationOn]);
  // [FASE 6-FIKS] PCF får koordinatene, linjen og materialet fra tegningen. Visningen er uendret.
  const pcfComponents = useMemo(() => {
    const page = pages.find((p) => p.key === resultLom.find((r) => r.source_page)?.source_page);
    return withPcfData(components, { endpoints: diagnostics.endpoints, origin: diagnostics.origin, rows: resultLom, process: page?.process });
  }, [components, diagnostics, resultLom, pages]);
  const insulation = useMemo(() => insulationSummary(components || []), [components]);
  // [FASE 6-FIKS] Ekte former. Lokale koordinater, for store tall gir unøyaktig modell i CAD.
  const exportStep = () => {
    if (!allowed()) return;
    const { text, warnings } = toStep(withPcfData(components, { rows: resultLom }));
    if (!text) { notify("Ingen brukbare koordinater, så det ble ikke laget noen STEP-fil.", "warn"); return; }
    saveFile(new Blob([text], { type: "application/step" }), "MTO_Export.stp");
    notify(`STEP-filen er laget. Rørene er massive, uten innvendig hull. ${warnings.slice(0, 3).join(" ")}${warnings.length > 3 ? ` Og ${warnings.length - 3} til.` : ""}`, warnings.length ? "warn" : "ok");
  };
  const exportZip = async () => {
    if (!allowed()) return;
    const JSZip = await loadZip().then((m) => m.default, () => null);
    if (!JSZip) { notify("Zip-filen kunne ikke lages. Lagre prosjektet og last siden på nytt.", "bad"); return; }
    const zip = new JSZip();
    zip.file("MTO_Export.json", JSON.stringify(components, null, 2));
    zip.file("MTO_Export.csv", toCsv(components.map(modelRow)));
    saveFile(await zip.generateAsync({ type: "blob" }), "MTO_Pipeline_Package.zip");
  };
  const screenshot = () => {
    const canvas = document.querySelector(".viewer canvas");
    if (!canvas) return;
    // WebGL-bufferen tømmes etter hver ramme. Bildet må derfor hentes i samme ramme som tegningen.
    requestAnimationFrame(() => canvas.toBlob((b) => (b ? saveFile(b, "3D-modell.png") : notify("Skjermbildet kunne ikke lagres.", "warn"))));
  };

  const openKey = () => { setKeyOpen(true); setTimeout(() => keyInput.current?.focus(), 50); };
  const current = VIEWS.find((v) => v.id === view);
  const noModel = (
    <div className="empty">
      <h2>Ingen 3D-modell ennå</h2>
      <p>Velg en tegning og bygg modellen med AI, eller importer en PCF-fil for eksakt geometri.</p>
      <button type="button" className="btn btn-primary" onClick={() => setView("drawing")}>Gå til tegninger</button>
    </div>
  );

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M4 20 L14 14 V5 L24 11" /><circle cx="14" cy="14" r="2.4" /></svg><span>MTO.flow</span></div>
        <ProjectManager onProjectChange={handleProjectChange} />
        <CompanyPicker value={settings.company} companies={companiesIn(dictionary)} onChange={changeCompany} />
        <nav aria-label="Hovedmeny">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className="nav-item" aria-current={view === id ? "page" : undefined} onClick={() => { setDraft(null); setView(id); }}>
              <Icon /><span>{label}</span>{counts[id] > 0 && <b>{counts[id]}</b>}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <button type="button" className="nav-item" aria-expanded={keyOpen} onClick={() => (keyOpen ? setKeyOpen(false) : openKey())}>
            <IconKey /><span>AI-nøkkel</span><i className={`dot ${apiKey ? "is-on" : ""}`} title={apiKey ? "Nøkkel lagt inn" : "Nøkkel mangler"} />
          </button>
          {keyOpen && (
            <div className="key-box">
              <label htmlFor="api-key">OpenRouter-nøkkel</label>
              <input id="api-key" ref={keyInput} type="password" autoComplete="off" placeholder="sk-or-v1-…" value={apiKey}
                onChange={(e) => storeKey(e.target.value.trim(), keepKey)} />
              <label className="check"><input type="checkbox" checked={keepKey} onChange={(e) => storeKey(apiKey, e.target.checked)} /> Husk nøkkelen på denne maskinen</label>
              <p>Lagres bare i denne nettleseren. Uten avkrysning slettes den når fanen lukkes. Trengs ikke for PDF-er med tekst.</p>
            </div>
          )}
        </div>
      </aside>

      <main>
        <header className="page-head">
          <div><h1>{current.title}</h1><p>{current.lead}</p></div>
          {unsaved && !getActiveProjectId() && view !== "mto" && view !== "model" && <div className="actions"><button type="button" className="btn" onClick={saveAsProject}>Lagre</button></div>}
          {view === "mto" && (
            <div className="actions">
              {unsaved && !getActiveProjectId() && <button type="button" className="btn" onClick={saveAsProject}>Lagre</button>}
              <LOMTabellUploader apiKey={apiKey} settings={settings} words={words} onNeedKey={openKey} onRows={setLomRows} notify={notify} />
              {lomRows.length > 0 && <button type="button" className="btn" onClick={() => saveFile(toCsv(lomRows.map(mtoRow)), "MTO.csv", "text/csv")}>CSV</button>}
              {lomRows.length > 0 && <button type="button" className="btn btn-primary" onClick={() => exportXlsx(units)}>Last ned Excel</button>}
            </div>
          )}
          {view === "model" && components && <div className="actions">{!getActiveProjectId() && <button type="button" className="btn" onClick={saveAsProject}>Lagre</button>}<button type="button" className="btn btn-primary" onClick={exportStep}>Last ned STEP til Inventor</button></div>}
        </header>

        {/* Holdes montert, slik at valgte sider og pågående lesing overlever et fanebytte. */}
        <div hidden={view !== "drawing"}>
          <DrawingUploader key={sheetKey} onNew={pages.length || lomRows.length || components ? startNew : null} apiKey={apiKey} onNeedKey={openKey} pages={pages} sources={sources} lomRows={lomRows} settings={settings} words={words} onSetting={changeSetting}
            onPages={setPages} onRows={setLomRows} notify={notify} onGoTo={setView}
            onResult={(c, d, lom) => { setComponents(c); setDiagnostics({ ...EMPTY_DIAGNOSTICS, ...d }); setResultLom(lom); }} />
        </div>

        {view === "mto" && (lomRows.length ? (
          <>
            {reviewRows > 0 && <p className="notice">{reviewRows} av {lomRows.length} rader må kontrolleres mot tegningen før tallene brukes.</p>}
            <ProcessPanel pages={pages} />
            <EditableTable data={lomRows} words={words} onExplain={explain} enableGrouping onDataChange={setLomRows} onApprove={(i) => setLomRows((list) => list.map((r, n) => (n === i ? approveRow(r) : r)))} />
          </>
        ) : (
          <div className="empty">
            <h2>Ingen MTO ennå</h2>
            <p>Les inn en tegning, eller importer listen fra Excel.</p>
            <button type="button" className="btn btn-primary" onClick={() => setView("drawing")}>Les inn en tegning</button>
          </div>
        ))}

        {view === "words" && (
          <DictionaryPanel key={`${settings.company}|${draft?.term}`} list={dictionary} company={settings.company} unknown={unknown} draft={draft}
            onSave={(w) => changeWords(() => saveWord(w), `«${w.term}» er lagret.`) && (setDraft(null), true)} onDelete={(w) => changeWords(() => deleteWord(w.id), `«${w.term}» er slettet.`)}
            onImport={fetchWords} onExport={saveFile} />
        )}

        {view === "units" && <UnitsPanel units={units} onExport={exportXlsx} onGoTo={setView} />}

        {view === "model" && (components ? (
          <>
            <DiagnosticsPanel diagnostics={diagnostics} />
            {/* [FASE 6-FIKS] */}
            <CheckPanel key={`${diagnostics.pageKey}${diagnostics.builtAt}`} components={components} onChange={editComponents} getSource={() => sources.current.get(diagnostics.pageKey)} area={diagnostics.area} places={diagnostics.places} onPlaces={(places) => setDiagnostics((d) => ({ ...d, places }))} apiKey={apiKey} model={settings.model} />
            <div className="insulation-bar">
              {insulation.thicknesses.length > 0 ? (
                <>
                  <button type="button" className="btn" aria-pressed={insulationOn} onClick={() => setInsulationOn((p) => !p)}>Isolasjon {insulationOn ? "PÅ" : "AV"}</button>
                  <span>{insulation.thicknesses.join(" / ")} mm fra tegningen.{insulation.missing.length > 0 && ` Tykkelse mangler for ${insulation.missing.join(", ")}.`}</span>
                </>
              ) : <span>Ingen isolasjonstykkelse funnet på tegningen.</span>}
            </div>
            <div className="viewer">
              <ErrorBoundary key={viewerKey} message="3D-visningen kunne ikke åpnes. Appen er trolig oppdatert mens siden var åpen. Tabellen og nedlastingene virker fortsatt. Er prosjektet lagret, finner du modellen igjen når siden er lastet på nytt.">
              <Suspense fallback={<div className="progress" role="status"><span className="progress-bar" />Henter 3D-visningen</div>}>
                <Viewer3D key={viewerKey} components={viewComponents} asmeOn={asmeOn} onToggleAsme={() => setAsmeOn((p) => !p)} />
              </Suspense>
              </ErrorBoundary>
            </div>
            <div className="results">
              <ResultsPanel components={components} lomItems={scoredLom} continuityIssues={diagnostics.continuityIssues} topologyWarnings={diagnostics.topologyWarnings}
                asmeOn={asmeOn} onToggleAsme={() => setAsmeOn((p) => !p)} showDimensions={showDimensions} onToggleDimensions={() => setShowDimensions((p) => !p)}
                onResetView={() => setViewerKey((k) => k + 1)} onSaveScreenshot={screenshot}
                onSaveProject={saveAsProject}
                onExportJSON={() => allowed() && saveFile(JSON.stringify(components, null, 2), "MTO_Export.json", "application/json")}
                onExportCSV={() => allowed() && saveFile(toCsv(components.map(modelRow)), "MTO_Export.csv", "text/csv")} onExportSTEP={exportStep} onExportZIP={exportZip} />
            </div>
            <ValvePanel components={components} onChange={setComponents} />
            <EditableTable data={components} onDataChange={editComponents} />
          </>
        ) : noModel)}

        {view === "pcf" && (components ? <PCFEksport components={pcfComponents} findings={findings} /> : noModel)}
        {view === "diff" && (
          <>
            <DiffComparison onDataA={setDiffA} onDataB={setDiffB} />
            {diffA && diffB && <><EditableTable data={diffA} onDataChange={setDiffA} /><EditableTable data={diffB} onDataChange={setDiffB} /></>}
          </>
        )}
      </main>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.text}<button type="button" aria-label="Lukk" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>×</button></div>)}
      </div>
    </div>
  );
}
