import { useRef, useState } from "react";
import { readMTOFile } from "../services/mtoFile";
import { rulesForAI } from "../services/dictionary"; // [FASE 7-FIKS]
import { ocrText } from "../services/ocr";
import { readMtoWithAI } from "../services/mtoReader";
import { renderRegion } from "../services/drawingRaster";
import { detectDuplicateRuns, sanitizeMTOData, validateMTOPlausibility } from "../services/parseUtils";

/* MTO uten tegning: Excel/CSV, eller et utklipp av selve tabellen lest med AI. */
export default function LOMTabellUploader({ apiKey, settings, words, onNeedKey, onRows, notify }) {
  const [busy, setBusy] = useState(false);
  const imageRef = useRef(null);
  const fileRef = useRef(null);

  const finish = (rows, source) => {
    const reasons = new Map(validateMTOPlausibility(rows).map((w) => [w.index, w.årsak])) /* [FASE 8-FIKS] 8d */;
    const tagged = rows.map((r, i) => { const reason = reasons.get(i); return reason ? { ...r, _needsReview: true, _reviewReasons: [...(r._reviewReasons || []), reason] } : r; });
    // Rader uten side er «løs» MTO. Ny import erstatter den forrige, men ikke rader lest fra tegninger.
    onRows((prev) => [...prev.filter((r) => r.source_page), ...tagged]);
    const loops = detectDuplicateRuns(rows).reduce((sum, r) => sum + r.runLength, 0);
    if (loops) notify(`${loops} like rader på rad. Modellen kan ha gjentatt seg, så kontroller mot tegningen.`, "warn");
    else notify(`${rows.length} rader lest fra ${source}.`, "ok");
  };

  const pick = (handler) => async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try { await handler(file); }
    catch (err) { console.error("MTO-lesing feilet:", err); notify(err.message || "Filen kunne ikke leses.", "bad"); }
    finally { setBusy(false); }
  };

  const importFile = pick(async (file) => {
    const rows = sanitizeMTOData(await readMTOFile(file));
    if (!rows.length) throw new Error("Fant ingen rader med komponent i filen.");
    finish(rows, "Excel");
  });

  const readImage = pick(async (file) => {
    const canvas = await renderRegion({ bitmap: await createImageBitmap(file) });
    const { rows, warnings } = await readMtoWithAI({ ocr: ocrText(canvas, { columns: true }), images: [{ label: "", dataUrl: canvas.toDataURL("image/png") }], apiKey, model: settings.model, customStandards: rulesForAI(settings.customStandards, words), doubleRead: settings.doubleRead });
    warnings.forEach((w) => notify(w, "warn"));
    finish(rows, "bildet");
  });

  return (
    <div className="actions">
      <button type="button" className="btn" onClick={() => fileRef.current.click()} disabled={busy}>Importer Excel eller CSV</button>
      <button type="button" className="btn" disabled={busy} onClick={() => { if (apiKey) imageRef.current.click(); else { onNeedKey(); notify("Legg inn OpenRouter-nøkkelen for å bruke AI.", "warn"); } }}>{busy ? "Leser tabellen" : "Les bilde av tabell"}</button>
      <input ref={fileRef} type="file" hidden accept=".xlsx,.csv" onChange={importFile} />
      <input ref={imageRef} type="file" hidden accept=".png,.jpg,.jpeg" onChange={readImage} />
    </div>
  );
}
