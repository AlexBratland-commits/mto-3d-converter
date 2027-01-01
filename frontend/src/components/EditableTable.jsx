import { ocrKey } from "../services/ocrCheck";
import { useState, useEffect, useMemo, useRef } from "react";
import { getPipeDimensions } from "../services/parseUtils";
import { reviewReasons as reasons, isGuess } from "../services/marks"; // [FASE 6-FIKS]
import { isKnownPart, PARTS, wordsInRow } from "../services/dictionary"; // [FASE 7-FIKS]
import { afterListEdit, newModelRow } from "../services/rowEdits"; // [FASE 6-FIKS] 6s

// Hjelpefunksjon for å beregne lengde ut fra koordinater
const calculateLength = (comp) => {
  const dx = (Number(comp.end_x) || 0) - (Number(comp.start_x) || 0);
  const dy = (Number(comp.end_y) || 0) - (Number(comp.start_y) || 0);
  const dz = (Number(comp.end_z) || 0) - (Number(comp.start_z) || 0);
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return isNaN(len) ? null : Math.round(len);
};

export default function EditableTable({ data, onDataChange, enableGrouping = false, onApprove = null, words = [], onExplain = null }) {
  const [editMode, setEditMode] = useState(false);
  const [editedData, setEditedData] = useState([]);
  // [BUGFIX] Siste `data`-referanse vi har synkronisert editedData fra. Brukes i stedet for
  // editedData.length for å avgjøre om nye rader kom UTENFRA – editedData.length endres også
  // av brukerens EGNE lokale handlinger (f.eks. slettRow), og en lengde-sammenligning mot det
  // feiltolket «bruker slettet en rad» som «data-proppen fikk flere rader», og limte den
  // slettede raden (halen av original data) rett tilbake på editedData før Lagre i det hele
  // tatt ble trykket.
  const lastSyncedDataRef = useRef(null);

  // Synkroniser editedData hvis data-proppen faktisk endres UTENFRA mens vi redigerer
  // (f.eks. en ny AI-analyse legger til flere komponenter mens tabellen er åpen).
  useEffect(() => {
    if (!editMode || !data) return;
    if (data === lastSyncedDataRef.current) return;
    const prevLen = lastSyncedDataRef.current ? lastSyncedDataRef.current.length : 0;
    if (data.length > prevLen) {
      const newItems = data.slice(prevLen);
      setEditedData((prev) => [...prev, ...newItems]);
    }
    lastSyncedDataRef.current = data;
  }, [data, editMode]);

  // Beregn gruppe-data KUN hvis enableGrouping er true
  const groupedDisplayData = useMemo(() => {
    if (!data || editMode || !enableGrouping) return data;
    
    const groups = {};
    const orderedKeys = [];

    data.forEach((comp, index) => {
      const length = calculateLength(comp);
      
      // FIX (Claude): Respekter eksisterende quantity (selv om det er 0.2 for rør)
      if (comp.quantity !== undefined && comp.quantity !== null && String(comp.quantity).trim() !== "") {
        const q = parseFloat(comp.quantity);
        if (!isNaN(q)) {
          const key = `explicit_${index}`;
          groups[key] = { ...comp, quantity: q, _row: index }; // [FASE 6-FIKS] 6x
          orderedKeys.push(key);
          return;
        }
      }

      // Bestem nøkkel for gruppering: Hvis koordinater mangler (NaN), bruk kun Type+Størrelse+Schedule. 
      // Hvis koordinater finnes, inkluder lengden.
      const key = length !== null 
        ? `${comp.component}_${comp.size_dn_nps}_${comp.schedule}_${length}_${comp.insulation_thickness_mm || 0}`
        : `${comp.component}_${comp.size_dn_nps}_${comp.schedule}_${comp.insulation_thickness_mm || 0}`;
      
      if (!groups[key]) {
        groups[key] = { ...comp, quantity: 1, calc_length: length, _row: index };
        orderedKeys.push(key);
      } else {
        groups[key].quantity += 1;
      }
    });

    return orderedKeys.map(k => groups[k]);
  }, [data, editMode, enableGrouping]);

  const startEditing = () => {
    setEditedData(JSON.parse(JSON.stringify(data)));
    lastSyncedDataRef.current = data;
    setEditMode(true);
  };

  const saveChanges = () => {
    // [FASE 6-FIKS] 6s: et felt som er rettet, er også besvart. Modellradene regnes på nytt i App.
    onDataChange(editedData.map(({ _edited, ...row }) => {
      const fields = Object.keys(_edited || {}).filter((f) => String(_edited[f] ?? "") !== String(row[f] ?? ""));
      return hasCoords || !fields.length ? row : afterListEdit(row, fields);
    }));
    setEditMode(false);
  };

  const cancelEditing = () => {
    setEditMode(false);
    setEditedData([]);
  };

  const updateCell = (rowIndex, field, value) => {
    const updated = [...editedData];
    const row = updated[rowIndex];
    updated[rowIndex] = { ...row, [field]: value, _edited: { ...row._edited, ...(field in (row._edited || {}) ? {} : { [field]: row[field] }) } };
    setEditedData(updated);
  };

  const deleteRow = (rowIndex) => {
    const updated = editedData.filter((_, i) => i !== rowIndex);
    setEditedData(updated);
  };

  const hasCoords = (data || []).some((r) => r && r.start_x !== undefined && r.start_x !== null);

  const addComponentRow = () => {
    const baseData = editMode ? editedData : (data || []);
    const nextItemNo = baseData.length > 0 ? Math.max(...baseData.map((item) => Number(item.item_no) || 0)) + 1 : 1;
    // [FASE 3-FIKS] F7: en MTO-rad har ingen koordinater og starter tom. [FASE 6-FIKS] 6s: en modellrad får id og kobling.
    const newRow = hasCoords ? newModelRow(baseData) : { item_no: nextItemNo, component: "", size_dn_nps: "", schedule: "", quantity: null, length_mm: null };

    if (editMode) {
      setEditedData([...editedData, newRow]);
    } else {
      setEditedData([...(JSON.parse(JSON.stringify(data || []))), newRow]);
      // Går inn i redigeringsmodus her (utenom startEditing()) – må sette samme baseline
      // som startEditing() gjør, ellers tror sync-effekten over at `data` er uendret siden
      // «forrige» (stale/null) referanse og limer hele `data` på nytt oppå editedData,
      // som allerede inneholder data + newRow → dupliserte rader.
      lastSyncedDataRef.current = data;
      setEditMode(true);
    }
  };

  const rows = editMode ? editedData : groupedDisplayData;
  if (!data || data.length === 0) return <p className="none">Ingen komponenter å vise.</p>;

  // [FASE 3d] Kolonnene følger innholdet: MTO-rader viser materiale og tag, 3D-rader viser koordinater.
  const has = (field) => data.some((r) => r && r[field] !== undefined && r[field] !== null && r[field] !== "");
  const reviewCount = data.filter((r) => r._needsReview || r._needsLengthReview || isGuess(r)).length;
  const pages = new Set(data.map((r) => r.source_page_label).filter(Boolean));
  const COORDS = ["start_x", "start_y", "start_z", "end_x", "end_y", "end_z"];
  const columns = [
    { key: "item_no", label: "Pos", w: 5 },
    { key: "component", label: "Komponent", w: 9 },
    { key: "size_dn_nps", label: "Størrelse", w: 8 },
    { key: "quantity", label: "Antall", num: true, w: 5 },
    ...(data.some((r) => r && "length_mm" in r) ? [{ key: "length_mm", label: "Lengde mm", num: true, w: 6 }] : []),
    { key: "od", label: "OD mm", num: true, computed: true },
    { key: "wall_mm", label: "Gods mm", num: true, w: 5 },
    { key: "schedule", label: "Schedule", w: 5 },
    ...(has("rating") ? [{ key: "rating", label: "Trykklasse", w: 6 }] : []),
    ...(has("material") ? [{ key: "material", label: "Material", w: 11 }] : []),
    ...(has("tag") ? [{ key: "tag", label: "Tag", w: 9 }] : []),
    ...(hasCoords ? [{ key: "direction", label: "Retning", w: 5 }, ...COORDS.map((k) => ({ key: k, label: k.replace("start_", "Start ").replace("end_", "Slutt "), num: true, w: 6, coord: true }))] : []),
    ...(pages.size > 1 ? [{ key: "source_page_label", label: "Side", readOnly: true }] : []),
  ];

  // Godstykkelse vises bare når den er lest eller følger av en oppgitt SCH 40/STD. Ellers ukjent.
  const wallOf = (r, std) => r.wall_mm ?? (/^(SCH\s*)?(40S?|STD)$/i.test(String(r.schedule || "").trim()) ? std?.wall_t_mm : null);
  const show = (r, c) => {
    const std = getPipeDimensions(r.size_dn_nps);
    if (c.key === "od") return std?.od_mm;
    if (c.key === "wall_mm") return wallOf(r, std);
    if (c.coord) return r[c.key] == null ? null : Math.round(Number(r[c.key]) * 10) / 10;
    return r[c.key];
  };
  const told = (r) => (words.length ? wordsInRow(r, words) : []); // [FASE 7-FIKS] 7b
  const parse = (c, value) => (!c.num ? value : value === "" ? null : Number(value));

  return (
    <section>
      <div className="section-head">
        <h2>{data.length} rader</h2>
        {reviewCount > 0 && <span className="review">{reviewCount} må kontrolleres</span>}
        <span className="spacer" />
        <div className="actions">
          <button type="button" className="btn btn-small" onClick={addComponentRow}>Legg til rad</button>
          {editMode ? (
            <>
              <button type="button" className="btn btn-small" onClick={cancelEditing}>Avbryt</button>
              <button type="button" className="btn btn-small btn-primary" onClick={saveChanges}>Lagre endringer</button>
            </>
          ) : <button type="button" className="btn btn-small" onClick={startEditing}>Rediger</button>}
        </div>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr>{columns.map((c) => <th key={c.key} className={c.num ? "r" : ""}>{c.label}</th>)}<th>{editMode ? "" : "Status"}</th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const why = reasons(r);
              return (
                <tr key={i} className={why.length ? "needs-review" : ""}>
                  {columns.map((c) => {
                    const v = show(r, c);
                    if (editMode && !c.computed && !c.readOnly) {
                      return <td key={c.key}><input aria-label={`${c.label}, rad ${i + 1}`} type={c.num ? "number" : "text"} step="any" style={{ width: `${c.w}rem` }} value={r[c.key] ?? ""} onChange={(e) => updateCell(i, c.key, parse(c, e.target.value))} /></td>;
                    }
                    return <td key={c.key} title={c.key === "component" ? r.description || undefined : undefined} className={`${c.num ? "r" : ""} ${c.key === "component" ? "strong" : ""}`}>{v === null || v === undefined || v === "" ? <span className="none">–</span> : v}{c.key === "component" && told(r).map((w) => <small key={w.id} className="word-note">{w.term}: {w.meaning || PARTS[w.part]}</small>)}</td>;
                  })}
                  <td>
                    {editMode
                      ? <button type="button" className="btn btn-small btn-quiet-danger" onClick={() => deleteRow(i)} aria-label={`Slett rad ${i + 1}`}>Slett</button>
                      : why.length ? <span className="review" title={why.join("\n")}>{why[0]}{why.length > 1 && ` +${why.length - 1}`}</span>
                        : r._approved ? <span className="tag tag-ok" title="Du har kontrollert raden mot tegningen">Godkjent av deg</span>
                        : r._weightCheck ? <span className="tag tag-ok" title="Lengden stemmer med oppgitt vekt, OD og godstykkelse">Kontrollert</span>
                          : r._cutOk ? <span className="tag tag-ok" title="Målet passer med en kapplengde i materiallisten, når bend og T-stykker er trukket fra">Lengden finnes i listen</span>
                          : r._ocrKey && r._ocrKey === ocrKey(r) ? <span className="tag tag-ok" title="OCR og AI leste samme antall og størrelse, uavhengig av hverandre">Kontrollert</span>
                          : r._doubleRead ? <span className="tag" title="AI leste det samme to ganger. Det er ikke en kontroll mot tegningen.">Lest likt</span> : null}
                    {!editMode && onExplain && r.component && !isKnownPart(r.component) && <button type="button" className="btn btn-small approve" onClick={() => onExplain(r)}>Forklar</button>}
                    {!editMode && why.length > 0 && onApprove && r._row !== undefined && <button type="button" className="btn btn-small approve" title="Raden er sammenlignet med tegningen. Lengden er total for raden." onClick={() => onApprove(r._row)}>Stemmer</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
