import { useMemo, useState } from "react";

/* [FASE 3c] Enhetsliste: én rad per ventil, flens og støtte som skal få isolasjonskasse. */
const TYPES = ["Ventil", "Flens", "Støtte"];
const dash = (v) => (v === null || v === undefined || v === "" ? <span className="none">–</span> : v);

export default function UnitsPanel({ units, onExport, onGoTo }) {
  const hasMarked = units.some((u) => u.marked);
  const [type, setType] = useState("alle");
  const [scope, setScope] = useState("alle");
  const [query, setQuery] = useState("");

  const visible = useMemo(() => units.filter((u) =>
    (type === "alle" || u.type === type) && (scope === "alle" || (scope === "merket" ? u.marked : u.review.length > 0))
    && `${u.tag} ${u.line_no ?? ""} ${u.size ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())), [units, type, scope, query]);

  if (!units.length) {
    return (
      <div className="empty">
        <h2>Ingen enheter ennå</h2>
        <p>Når en tegning er lest, får hver ventil, flens og støtte sin egen rad her med størrelse, temperatur og isolasjonsklasse.</p>
        <button type="button" className="btn btn-primary" onClick={() => onGoTo("drawing")}>Les inn en tegning</button>
      </div>
    );
  }
  return (
    <>
      <div className="toolbar">
        <div className="segments" role="group" aria-label="Type">
          {["alle", ...TYPES].map((t) => (
            <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)}>
              {t === "alle" ? "Alle" : { Ventil: "Ventiler", Flens: "Flenser", Støtte: "Støtter" }[t]}<b>{t === "alle" ? units.length : units.filter((u) => u.type === t).length}</b>
            </button>
          ))}
        </div>
        <select aria-label="Utvalg" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="alle">Alle enheter</option>
          {hasMarked && <option value="merket">Merket av kunde</option>}
          <option value="kontroll">Må kontrolleres</option>
        </select>
        <input type="search" placeholder="Søk tag eller linje" aria-label="Søk" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="spacer" />
        <button type="button" className="btn btn-primary" onClick={() => onExport(visible)}>Last ned Excel ({visible.length})</button>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Tag</th><th>Status</th><th>Type</th><th>Størrelse</th><th className="r">OD mm</th><th>Trykklasse</th><th>Linje</th><th>Iso.klasse</th><th className="r">Tykkelse</th><th className="r">Maks °C</th><th className="r">Drift °C</th><th>Maling</th></tr></thead>
          <tbody>
            {visible.map((u) => (
              <tr key={u.key}>
                <td className="strong">{u.tag}{u.marked && <span className="tag tag-accent" title={u.note || "Markert i PDF-en"}>Merket</span>}</td>
                <td>{u.review.length ? <span className="review" title={u.review.join("\n")}>{u.review[0]}{u.review.length > 1 && ` +${u.review.length - 1}`}</span> : <span className="tag tag-ok">Klar</span>}</td>
                <td>{dash(u.type)}</td><td>{dash(u.size)}</td><td className="r">{dash(u.od_mm)}</td><td>{dash(u.rating)}</td>
                <td title={u.pages.join(", ")}>{dash(u.line_no)}</td><td>{dash(u.insulation_class)}</td>
                <td className="r">{dash(u.insulation_thickness_mm)}</td><td className="r">{dash(u.max_temp_c)}</td><td className="r">{dash(u.operating_temp_c)}</td><td>{dash(u.paint_system)}</td>
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={12} className="none">Ingen enheter passer filteret.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
