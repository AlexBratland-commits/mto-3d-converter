import { useEffect, useRef, useState } from "react";
import { readDrawingFile, readDrawingRoute } from "../services/drawingFiles";
import { mergePages, mergeRows } from "../services/reupload";
import { RouteError } from "../services/isoRoute";
import { renderRegion, renderRegions, renderThumbnail } from "../services/drawingRaster";
import { drawingRegions, isExtended, listRegions, readLayout } from "../services/sheetLayout"; // [FASE 8-FIKS]
import { withInsulation } from "../services/insulation";
import { analyzeRoute, analyzePcf } from "../services/analysis";
import { rulesForAI } from "../services/dictionary"; // [FASE 7-FIKS]
import { ocrText } from "../services/ocr";
import { regionAround } from "../services/marks";
import { readMtoWithAI } from "../services/mtoReader";
import { parsePCFFile } from "../services/pcfImport";
import { pcfToMto } from "../services/isogenPcf";
import { validateMTOPlausibility } from "../services/parseUtils";
import ModelPicker from "./ModelPicker";

/* [FASE 3d] Innlesing: slipp filer → tekstlaget leses straks (uten AI) → AI brukes
   bare til det som ikke finnes som tekst. */

const KIND = {
  PIPING_ISO: "Rørisometri", PID: "P&ID", HEAT_TRACE_ISO: "Varmekabel-iso", TEST_ISO: "Test-iso", UNKNOWN: "Ukjent type",
};

function PageCard({ page, thumb, rowCount, selected, active, onToggle, onActivate, onKind }) {
  const iso = page.kind === "PIPING_ISO";
  return (
    <li className={`sheet ${selected ? "is-selected" : ""} ${active ? "is-active" : ""}`}>
      <button type="button" className="sheet-image" onClick={onActivate} disabled={!iso} aria-pressed={active} title={iso ? "Velg som tegning for 3D" : "Bare rørisometrier kan bygges i 3D"}>
        {thumb ? <img src={thumb} alt={`Forhåndsvisning av ${page.label}`} /> : <span className="sheet-placeholder" />}
        {active && <span className="sheet-flag">Til 3D</span>}
      </button>
      <div className="sheet-meta">
        <label className="check">
          <input type="checkbox" checked={selected} onChange={onToggle} disabled={!iso} />
          <span>{page.isImage ? "Bilde" : `Side ${page.pageNum}`}</span>
        </label>
        {page.kind === "PIPING_ISO" ? (
          <span className={`tag ${rowCount ? "tag-ok" : "tag-wait"}`}>{page.hasTextLayer ? "Lest uten AI" : rowCount ? `${rowCount} rader` : "Trenger AI"}</span>
        ) : (
          <button type="button" className="tag tag-mute" onClick={onKind} title="Klikk hvis dette er en rørisometri">{KIND[page.kind]}</button>
        )}
      </div>
    </li>
  );
}

export default function DrawingUploader({ apiKey, onNeedKey, pages, sources, lomRows, settings, words, onSetting, onPages, onRows, onResult, onGoTo, notify, onNew }) {
  const [thumbs, setThumbs] = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const [activeKey, setActiveKey] = useState(null);
  const [busy, setBusy] = useState("");
  const [dragging, setDragging] = useState(false);
  const [originKey, setOriginKey] = useState("local");
  const [directFail, setDirectFail] = useState(null);
  const [wholeSheet, setWholeSheet] = useState(false); // [FASE 8-FIKS] 8a
  const inputRef = useRef(null);
  const pcfRef = useRef(null);

  const live = pages.filter((p) => sources.current.has(p.key));
  const active = live.find((p) => p.key === activeKey) || null;
  const rowsFor = (key) => lomRows.filter((r) => r.source_page === key);

  // Forhåndsvisninger lages én om gangen, etter at teksten er lest.
  useEffect(() => {
    const next = live.find((p) => !thumbs[p.key]);
    if (!next || busy) return undefined;
    let cancelled = false;
    renderThumbnail(sources.current.get(next.key))
      .then((url) => { if (!cancelled) setThumbs((t) => ({ ...t, [next.key]: url })); })
      .catch(() => { if (!cancelled) setThumbs((t) => ({ ...t, [next.key]: "data:," })); });
    return () => { cancelled = true; };
  }, [live, thumbs, busy, sources]);

  const readFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => /\.(pdf|png|jpe?g|webp)$/i.test(f.name));
    if (!files.length) { notify("Velg PDF, PNG eller JPG.", "warn"); return; }
    const found = [];
    try {
      for (const file of files) {
        await readDrawingFile(file, (page, source) => {
          setBusy(`Leser ${file.name}, side ${page.pageNum}`);
          sources.current.set(page.key, source);
          found.push(page);
        });
      }
    } catch (err) {
      console.error("Filen kunne ikke leses:", err);
      notify(`Filen kunne ikke leses: ${err.message}`, "bad");
    }
    setBusy("");
    if (!found.length) return;

    const keys = new Set(found.map((p) => p.key));
    const rows = found.flatMap((p) => p.mto || []);
    const kept = found.filter((p) => !p.mto?.length && rowsFor(p.key).length);
    onPages((prev) => mergePages(prev, found)); // [FASE 5-FIKS]
    onRows((prev) => mergeRows(prev, found));
    setThumbs((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !keys.has(k))));
    const isos = found.filter((p) => p.kind === "PIPING_ISO");
    setSelected((s) => new Set([...s, ...isos.map((p) => p.key)]));
    setActiveKey(isos[0]?.key ?? null);
    if (rows.length) notify(`${rows.length} MTO-rader lest direkte fra PDF-en, uten AI.`, "ok");
    if (kept.length) notify("Listen du har fra før, er beholdt. Les på nytt hvis tegningen er endret.", "ok");
  };

  const requireKey = () => { if (apiKey) return true; onNeedKey(); notify("Legg inn OpenRouter-nøkkelen for å bruke AI.", "warn"); return false; };

  const pending = live.filter((p) => selected.has(p.key) && p.kind === "PIPING_ISO" && !p.hasTextLayer);
  const readMto = async () => {
    if (!requireKey()) return;
    const failed = [];
    for (const [i, page] of pending.entries()) {
      setBusy(`Leser materialliste ${i + 1} av ${pending.length}`);
      try {
        const source = sources.current.get(page.key);
        const regions = listRegions(await readLayout(source, wholeSheet)); // [FASE 8-FIKS] 8a
        if (!regions.ocr) notify(`${page.label}: Listen er lest fra hele arket, for oppsettet er ukjent. Tallene er ikke kontrollert med OCR.`, "warn");
        const images = await renderRegions(source, regions.mto);
        const ocr = !regions.ocr ? null : renderRegion(source, regions.ocr, 3200).then((c) => ocrText(c, { columns: true })).catch(() => ""); // [FASE 5-FIKS]
        const { rows, process, warnings } = await readMtoWithAI({ images, ocr, apiKey, model: settings.model, customStandards: rulesForAI(settings.customStandards, words), doubleRead: settings.doubleRead });
        const suspicious = new Map(validateMTOPlausibility(rows).map((w) => [w.index, w.årsak])); // [FASE 8-FIKS] 8d
        onRows((prev) => [...prev.filter((r) => r.source_page !== page.key), ...rows.map((r, i) => {
          const reason = suspicious.get(i);
          return { ...r, source_page: page.key, source_page_label: page.label, ...(reason ? { _needsReview: true, _reviewReasons: [...(r._reviewReasons || []), reason] } : {}) };
        })]);
        onPages((prev) => prev.map((p) => (p.key === page.key ? { ...p, process, readAt: Date.now() } : p)));
        warnings.forEach((w) => notify(`${page.label}: ${w}`, "warn"));
      } catch (err) {
        console.error("MTO-lesing feilet:", err);
        failed.push(`${page.label}: ${err.message}`);
      }
    }
    setBusy("");
    if (failed.length) notify(failed.slice(0, 3).join(" "), "bad");
    if (failed.length < pending.length) onGoTo("mto");
  };

  const directPage = active && !active.isImage && active.hasTextLayer && directFail?.key !== active.key;

  // [FASE 4] Ruten regnes ut fra strekene og målene i PDF-en. Ingen AI og ingen nøkkel.
  const buildDirect = async () => {
    if (!active) return;
    setBusy("Leser rørruten fra tegningen");
    try {
      const own = rowsFor(active.key);
      const { components: parsed, warnings, checks, origin } = await readDrawingRoute(sources.current.get(active.key), own);
      if (originKey !== "local") {
        parsed.forEach((c) => {
          ["x", "y", "z"].forEach((k) => { c[`start_${k}`] += origin[k]; c[`end_${k}`] += origin[k]; });
          const shift = (p) => [p[0] + origin.x, p[1] + origin.y, p[2] + origin.z];
          if (c.centre) c.centre = shift(c.centre);
          if (c.branch_points) c.branch_points = c.branch_points.map(shift); // [FASE 5-FIKS]
        });
      }
      const off = checks.filter((c) => !c.ok).map((c) => `${c.label}: ${c.actual} mm i modellen, ${c.expected} mm i materiallisten.`);
      // [FASE 5-FIKS] Størrelse lest fra etiketten gjelder også når delene telles mot listen.
      const compared = own.map((r) => (r.size_dn_nps ? r : { ...r, size_dn_nps: parsed.find((c) => c.item_no && c.item_no === String(r.item_no))?.size_dn_nps || r.size_dn_nps }));
      const { components, diagnostics } = analyzePcf(parsed, [], compared, [...warnings, ...off]); // [FASE 6-FIKS] 6r
      Object.assign(diagnostics, { pageKey: active.key, builtAt: Date.now() }); // [FASE 6-FIKS] siden modellen er bygget fra
      if (active.coordinates?.length && originKey === "local") diagnostics.origin = origin; // [FASE 6-FIKS] ekte koordinater i PCF
      onResult(withInsulation(components, lomRows, active, pages), diagnostics, compared);
      notify(`${components.length} deler lest fra tegningen uten AI. ${checks.length - off.length} av ${checks.length} kontroller stemmer.`, off.length ? "bad" : "ok");
      onGoTo("model");
    } catch (err) {
      if (!(err instanceof RouteError)) console.error("Ruten kunne ikke leses:", err);
      setDirectFail({ key: active.key, reason: err instanceof RouteError ? err.message : "Ruten kunne ikke leses direkte fra denne tegningen." });
    } finally {
      setBusy("");
    }
  };

  const build3D = async () => {
    if (!active || !requireKey()) return;
    try {
      setBusy("Gjør klar tegningen");
      // [FASE 8-FIKS] 8a
      const layout = await readLayout(sources.current.get(active.key), wholeSheet), regions = drawingRegions(layout);
      if (!wholeSheet && isExtended(layout)) notify("Det er streker utenfor den vanlige tegneflaten. Nærbilder av hele området er tatt med.", "warn");
      const images = await renderRegions(sources.current.get(active.key), regions);
      let ocrTexts = [];
      if (settings.useOCR && !active.hasTextLayer) {
        const text = await ocrText(images[0].dataUrl, { onProgress: setBusy });
        if (text) ocrTexts = [{ fileName: active.label, text }];
      }
      const own = rowsFor(active.key);
      const lomItems = own.length ? own : lomRows.filter((r) => !r.source_page);
      const origin = originKey === "local" ? { x: 0, y: 0, z: 0 } : (({ east, north, el }) => ({ x: east, y: north, z: el }))(active.coordinates[Number(originKey)]);
      const { components, diagnostics } = await analyzeRoute({
        images, apiKey, model: settings.model, orientation: settings.orientation, customStandards: rulesForAI(settings.customStandards, words), words,
        ocrTexts, lomItems, facts: { dimensions: active.dimensions, coordinates: active.coordinates }, origin, onProgress: setBusy,
        zoomIn: async (place) => (await renderRegions(sources.current.get(active.key), [regionAround(place, regions[0])]))[0].dataUrl, // [FASE 6-FIKS]
      });
      Object.assign(diagnostics, { pageKey: active.key, builtAt: Date.now(), area: layout.area }); // [FASE 6-FIKS]
      onResult(withInsulation(components, lomRows, active, pages), diagnostics, lomItems);
      onGoTo("model");
    } catch (err) {
      console.error("Analysen feilet:", err);
      notify(err.message || "Analysen feilet.", "bad");
    } finally {
      setBusy("");
    }
  };

  const importPcf = async (file) => {
    if (!file) return;
    setBusy("Leser PCF");
    try {
      const { components: parsed, warnings, pipelineInfo, isogen } = await parsePCFFile(file);
      if (!parsed.length) throw new Error("Fant ingen komponenter i PCF-filen.");
      const lomItems = lomRows.filter((r) => !r.source_page);
      const { components, diagnostics } = analyzePcf(parsed, warnings, lomItems);
      onResult(components, diagnostics, lomItems);
      if (isogen) {
        const mto = pcfToMto(parsed, pipelineInfo, file.name);
        onPages((prev) => [...prev.filter((p) => p.fileName !== file.name), ...mto.pages]);
        onRows((prev) => [...prev.filter((r) => !r.source_page?.startsWith(`${file.name}#`)), ...mto.rows]);
      }
      notify(`${components.length} komponenter importert fra PCF.`, "ok");
      onGoTo("model");
    } catch (err) {
      console.error("PCF-import feilet:", err);
      notify(err.message || "PCF-filen kunne ikke leses.", "bad");
    } finally {
      setBusy("");
    }
  };

  const toggle = (key) => setSelected((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const drop = (e) => { e.preventDefault(); setDragging(false); if (busy) return; const files = Array.from(e.dataTransfer.files); const pcf = files.find((f) => /\.pcf$/i.test(f.name)); if (pcf) importPcf(pcf); else readFiles(files); };

  return (
    <>
      <div
        className={`dropzone ${dragging ? "is-over" : ""} ${live.length ? "is-compact" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}
      >
        {!live.length && (
          <svg className="dropzone-art" viewBox="0 0 320 200" aria-hidden="true">
            <path className="art-guide" d="M40 150 L160 81 L280 150 M160 81 V20 M100 184.6 L220 115.4" />
            <path className="art-pipe" d="M52 143 L118 105 V58 L206 109 L268 73" />
            <g className="art-weld"><circle cx="118" cy="105" r="4" /><circle cx="118" cy="58" r="4" /><circle cx="206" cy="109" r="4" /></g>
            <path className="art-valve" d="M150 69 v16 l24 -2 v16 z" />
          </svg>
        )}
        <div className="dropzone-text">
          <h2>{live.length ? "Legg til flere tegninger" : "Slipp isometrien her"}</h2>
          <p>PDF, bilde eller PCF. Tekst som finnes i PDF-en leses med én gang, uten AI.</p>
        </div>
        <div className="actions">
          {onNew && <button type="button" className="btn" onClick={onNew} disabled={!!busy}>Ny</button>}
          <button type="button" className={`btn ${live.length ? "" : "btn-primary"}`} onClick={() => inputRef.current.click()} disabled={!!busy}>Velg tegninger</button>
          <button type="button" className="btn" onClick={() => pcfRef.current.click()} disabled={!!busy}>Importer PCF</button>
        </div>
        <input ref={inputRef} type="file" hidden multiple accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => { readFiles(e.target.files); e.target.value = ""; }} />
        <input ref={pcfRef} type="file" hidden accept=".pcf,.txt" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; importPcf(file); }} />
      </div>

      {busy && <div className="progress" role="status"><span className="progress-bar" />{busy}</div>}

      {live.length > 0 && (
        <>
          <div className="section-head">
            <h2>Sider</h2>
            <p>Huk av sidene som skal leses. Klikk på en tegning for å velge den til 3D.</p>
          </div>
          <ul className="sheets">
            {live.map((p) => (
              <PageCard key={p.key} page={p} thumb={thumbs[p.key]} rowCount={rowsFor(p.key).length} selected={selected.has(p.key)} active={p.key === activeKey}
                onToggle={() => toggle(p.key)} onActivate={() => setActiveKey(p.key)}
                onKind={() => { onPages((prev) => prev.map((x) => (x.key === p.key ? { ...x, kind: "PIPING_ISO" } : x))); setSelected((s) => new Set([...s, p.key])); }} />
            ))}
          </ul>

          <div className="run-grid">
            <section className="panel">
              <h3>1. Les materialliste og prosessdata</h3>
              <p>{pending.length
                ? `${pending.length} ${pending.length === 1 ? "valgt side mangler" : "valgte sider mangler"} tekst og må leses med AI. OCR kontrollerer tallene samtidig, gratis.`
                : "Alle valgte sider er lest direkte fra PDF-en."}</p>
              <label className="check"><input type="checkbox" checked={settings.doubleRead} onChange={(e) => onSetting("doubleRead", e.target.checked)} /><span>Les to ganger og flagg uenighet (dobbel kostnad)</span></label>
              <div className="actions">
                {pending.length > 0 && <button type="button" className="btn btn-primary" onClick={readMto} disabled={!!busy}>Les {pending.length} {pending.length === 1 ? "side" : "sider"} med AI</button>}
                {lomRows.length > 0 && <button type="button" className="btn" onClick={() => onGoTo("mto")}>Åpne MTO</button>}
              </div>
            </section>

            <section className="panel">
              <h3>2. Bygg 3D-modell</h3>
              <p>{directPage ? <>Rørruten på <strong>{active.label}</strong> regnes ut fra strekene og målene i PDF-en, uten AI.</> : active ? <>{directFail?.key === active.key && `${directFail.reason} `}AI følger rørtraseen på <strong>{active.label}</strong>. {active.dimensions.length > 0 && `${active.dimensions.length} måltall fra PDF-en brukes som kontroll.`}</> : "Velg en rørisometri over."}</p>
              {active?.coordinates.length > 0 && (
                <label className="field"><span>Startpunkt</span>
                  <select value={originKey} onChange={(e) => setOriginKey(e.target.value)}>
                    <option value="local">Lokalt (0, 0, 0)</option>
                    {active.coordinates.map((c, i) => <option key={i} value={i}>E {c.east}, N {c.north}, EL {c.el}</option>)}
                  </select>
                </label>
              )}
              <div className="actions">
                {directPage && <button type="button" className="btn btn-primary" onClick={buildDirect} disabled={!!busy}>Bygg 3D</button>}
                <button type="button" className={`btn ${directPage ? "" : "btn-primary"}`} onClick={build3D} disabled={!!busy || !active}>Bygg 3D med AI</button>
              </div>
            </section>
          </div>
        </>
      )}

      <details className="panel settings">
        <summary>AI-innstillinger</summary>
        <div className="settings-grid">
          <ModelPicker value={settings.model} onChange={(m) => onSetting("model", m)} />
          <label className="field"><span>Opp på tegningen</span>
            <select value={settings.orientation} onChange={(e) => onSetting("orientation", e.target.value)}>
              <option value="elevation">Høyde (vanlig isometri)</option>
              <option value="north">Nord</option>
              <option value="east">Øst</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={settings.useOCR} onChange={(e) => onSetting("useOCR", e.target.checked)} /><span>Send OCR-tekst som støtte når PDF-en mangler tekst</span></label>
          <label className="field"><span>Del av arket som sendes</span>
            <select value={wholeSheet ? "whole" : "auto"} onChange={(e) => setWholeSheet(e.target.value === "whole")}>
              <option value="auto">Finn tegneflaten automatisk</option>
              <option value="whole">Hele arket (skisser og uvanlige oppsett)</option>
            </select>
          </label>
          <label className="field field-wide"><span>Prosjektregler til modellen</span>
            <textarea rows={4} value={settings.customStandards} onChange={(e) => onSetting("customStandards", e.target.value)} placeholder="For eksempel: Klasse XX10 er karbonstål A106 Gr.B" />
          </label>
        </div>
      </details>
    </>
  );
}
