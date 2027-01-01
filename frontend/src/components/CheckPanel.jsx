import { useState } from "react";
import { callVision } from "../services/aiClient";
import { REGIONS, renderRegion } from "../services/drawingRaster";
import { approve, canApprove, getPlacesPrompt, isMark, parseSum, placeMark, readPlaces, reviewReasons } from "../services/marks";

/* [FASE 6-FIKS] Fase 6j: bare det som må sees på, med stedet på tegningen ved siden av. */
const NAMES = { Pipe: "Rør", Support: "Støtte", DeckPenetration: "Gjennomføring", Flange: "Flens", Valve: "Ventil", Reducer: "Overgang", Tee: "T-stykke", Weldlet: "Olet", Nipple: "Nippel", Plug: "Plugg", "Spectacle Blind": "Brilleblind" };
const ZOOM = 2.8;

function MarkInput({ onPlace }) {
  const [text, setText] = useState(""), [from, setFrom] = useState("end"), [error, setError] = useState("");
  const save = (e) => {
    e.preventDefault();
    const mm = parseSum(text);
    setError(mm === null ? "Skriv et tall, eller flere med pluss mellom." : onPlace(mm, from) ? "" : "Målet er lengre enn det rette røret.");
  };
  return (
    <form className="check-form" onSubmit={save}>
      <input type="text" inputMode="decimal" aria-label="Avstand i mm" placeholder="mm, f.eks. 800+300" value={text} onChange={(e) => setText(e.target.value)} />
      <select aria-label="Målt fra" value={from} onChange={(e) => setFrom(e.target.value)}><option value="end">fra slutten av røret</option><option value="start">fra starten av røret</option></select>
      <button type="submit" className="btn btn-small">Plasser</button>
      {error && <p className="review" role="alert">{error}</p>}
    </form>
  );
}

export default function CheckPanel({ components, onChange, getSource, area, places, onPlaces, apiKey, model }) {
  const [picked, setPicked] = useState(null);
  const [image, setImage] = useState(null);
  const [state, setState] = useState("");
  const [zoomed, setZoomed] = useState(true);
  const rows = components.filter((c) => reviewReasons(c).length);
  if (!rows.length) return null;
  const at = picked && places?.[picked];

  const show = async (c) => {
    setPicked(String(c.id)); setZoomed(true); setState("");
    const source = getSource();
    if (!source) { setState("Tegningen er ikke åpen. Last den opp på nytt under Tegninger, så vises den her."); return; }
    try {
      let current = image;
      if (current?.source !== source) {
        setState("Henter tegningen");
        const canvas = await renderRegion(source, { ...REGIONS.drawing[0], ...area }, 3200) /* [FASE 8-FIKS] 8a: samme flate som AI fikk */;
        current = { source, url: canvas.toDataURL("image/jpeg", 0.85) };
        setImage(current);
      }
      if (places) { setState(places[c.id] ? "" : "Stedet ble ikke funnet. Her er hele tegningen."); return; }
      if (!apiKey) { setState("Legg inn AI-nøkkel for å få stedet pekt ut. Her er hele tegningen."); return; }
      setState("AI finner stedene på tegningen");
      const ids = rows.map((r) => String(r.id));
      const { json } = await callVision({ apiKey, model, images: [{ dataUrl: current.url }], prompt: getPlacesPrompt(components, ids), maxTokens: 8000, timeoutMs: 120000, retry: false, title: "MTO 3D - Steder" });
      const found = readPlaces(json, ids);
      onPlaces(found);
      setState(found[c.id] ? "" : "Stedet ble ikke funnet. Her er hele tegningen.");
    } catch (err) {
      console.warn("Stedet kunne ikke vises:", err);
      setState(`Stedet kunne ikke pekes ut: ${err.message}`);
    }
  };

  const near = at && zoomed;
  return (
    <section className="panel check-panel">
      <h2>{rows.length} {rows.length === 1 ? "sted" : "steder"} å se på</h2>
      <div className={`check-grid ${picked ? "has-drawing" : ""}`}>
        <ul>
          {rows.map((c) => (
            <li key={c.id} className={String(c.id) === picked ? "is-picked" : ""}>
              <strong>{NAMES[c.component] || c.component} {c.size_dn_nps}{Number(c.length_mm) > 0 && `, ${Math.round(c.length_mm)} mm`}</strong>
              <p>{reviewReasons(c).join(". ")}</p>
              {c._unplaced && isMark(c) && <MarkInput onPlace={(mm, from) => { const next = placeMark(components, c.id, mm, from); if (next) onChange(next); return !!next; }} />}
              {!canApprove(c) && !isMark(c) && <p>Skriv inn målet i tabellen under («Rediger»).</p>}
              <div className="actions">
                <button type="button" className="btn btn-small" onClick={() => show(c)}>Vis på tegningen</button>
                {canApprove(c) && <button type="button" className="btn btn-small" onClick={() => onChange(approve(components, c.id))}>Stemmer</button>}
              </div>
            </li>
          ))}
        </ul>
        {picked && (
          <div className="check-drawing">
            {state && <p role="status">{state}</p>}
            {image && (
              <>
                <div className="check-frame">
                  <div className="check-sheet" style={near ? { transform: `translate(${50 - at.x * 100 * ZOOM}%, ${50 - at.y * 100 * ZOOM}%) scale(${ZOOM})` } : undefined}>
                    <img src={image.url} alt="Tegningen" />
                    {at && <i style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%`, scale: near ? 1 / ZOOM : 1 }} />}
                  </div>
                </div>
                {at && <div className="actions"><button type="button" className="btn btn-small" onClick={() => setZoomed((z) => !z)}>{zoomed ? "Hele tegningen" : "Zoom inn"}</button><span>Omtrent her. Stedet er pekt ut av AI.</span></div>}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
