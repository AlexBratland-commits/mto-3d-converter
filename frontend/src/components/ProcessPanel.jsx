import { useState } from "react";
import { PROCESS_LABELS } from "../services/workbookExport";

/* Prosessdata fra tittelfeltet, én side om gangen. */
export default function ProcessPanel({ pages }) {
  const available = pages.filter((p) => p.process);
  const [choice, setChoice] = useState(null);
  if (!available.length) return null;
  // [FASE 6-FIKS] Siden som sist ble lest med AI vises først. Et valg gjelder til neste side er lest.
  const latest = available.reduce((a, b) => ((b.readAt || 0) > (a.readAt || 0) ? b : a));
  const page = (choice?.after === (latest.readAt || 0) && available.find((p) => p.key === choice.key)) || latest;
  const conflicts = page.process._conflicts || [];
  const show = (v) => (typeof v === "boolean" ? (v ? "Ja" : "Nei") : v);
  return (
    <section className="panel process">
      <div className="section-head">
        <h2>Prosessdata</h2>
        {available.length > 1
          ? <select aria-label="Side" value={page.key} onChange={(e) => setChoice({ key: e.target.value, after: latest.readAt || 0 })}>{available.map((p) => <option key={p.key} value={p.key}>{p.process.line_no || p.label}</option>)}</select>
          : <p>{page.label}</p>}
      </div>
      <dl>
        {Object.entries(PROCESS_LABELS).map(([k, label]) => {
          const clash = conflicts.find((c) => c.field === k);
          const v = page.process[k];
          return (
            <div key={k} className={clash ? "clash" : ""}>
              <dt>{label}</dt>
              <dd>{clash ? `Uenig: ${clash.values.map((x) => show(x) ?? "–").join(" / ")}` : v === null || v === undefined || v === "" ? <span className="none">Ikke funnet</span> : show(v)}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
