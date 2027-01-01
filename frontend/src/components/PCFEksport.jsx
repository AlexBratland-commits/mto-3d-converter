import { useMemo, useState } from "react";
import { toPcf } from "../services/pcfExport";

/* [FASE 6-FIKS] 6v: Filen lages og kontrolleres i services/pcfExport.js. Er noe åpent, må brukeren bekrefte før nedlasting. */
export default function PCFEksport({ components, findings = [] }) {
  const { text, warnings, notes = [] } = useMemo(() => (components?.length ? toPcf(components) : { text: "", warnings: [] }), [components]);
  const [confirmed, setConfirmed] = useState(null); // filen bekreftelsen gjelder. Endres modellen, må det krysses av på nytt.
  const open = findings.length + warnings.length, locked = open > 0 && confirmed !== text;

  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = "export.pcf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const list = (title, items) => items.length > 0 && <div><h3>{title}</h3><ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul></div>;
  return (
    <section className="pcf-export">
      {open > 0 ? (
        <div className="panel deviations">
          <h2>{open} {open === 1 ? "punkt" : "punkter"} å kontrollere før filen brukes</h2>
          <div className="deviation-groups">{list("Modellen", findings)}{list("Filen", warnings)}</div>
          <label className="check"><input type="checkbox" checked={!locked} onChange={(e) => setConfirmed(e.target.checked ? text : null)} /> Jeg har sett punktene og vil laste ned filen likevel</label>
        </div>
      ) : <p className="notice notice-ok">Modellen stemmer med listen, og filen er lest inn igjen med samme deler og rørlengder.</p>}
      {notes.map((n) => <p key={n} className="notice">{n}</p>)}
      <div className="actions"><button type="button" className="btn btn-primary" onClick={download} disabled={!text || locked}>Last ned PCF</button></div>
      <pre className="pcf-text">{text}</pre>
    </section>
  );
}
