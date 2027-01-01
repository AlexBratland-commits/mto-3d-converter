import { useRef, useState } from "react";
import { exportWords, isExplained, PARTS } from "../services/dictionary";

/* [FASE 7-FIKS] 7a: Ordbok. Et ord kan lagres før noen vet hva det betyr, og forklares senere. */
const blank = (company, term = "") => ({ term, meaning: "", part: "", company });
const date = (iso) => new Date(iso).toLocaleDateString("no-NO");

export default function DictionaryPanel({ list, company, unknown, draft, onSave, onDelete, onImport, onExport }) {
  const [form, setForm] = useState(() => (draft?.id ? draft : blank(company, draft?.term)));
  const [query, setQuery] = useState("");
  const fileRef = useRef(null), termRef = useRef(null), meaningRef = useRef(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const edit = (word) => { setForm(word); (word.term ? meaningRef : termRef).current?.focus(); };
  const submit = (e) => { e.preventDefault(); if (onSave(form)) setForm(blank(company)); };

  // Kundens egne ord og det som gjelder alle. Uten valgt kunde vises alt.
  const mine = list.filter((w) => !company || !w.company || w.company.toLowerCase() === company.toLowerCase());
  const seen = mine.filter((w) => `${w.term} ${w.meaning} ${w.company}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => isExplained(a) - isExplained(b) || a.term.localeCompare(b.term, "no", { numeric: true }));
  const scopes = [...new Set(["", company, form.company].filter((c) => c !== undefined))];

  return (
    <div className="words">
      {!company && <p className="notice">Velg kunde i menyen for å lagre ord som bare gjelder den kunden. Ellers gjelder ordene alle.</p>}

      {unknown.length > 0 && (
        <section className="panel">
          <h2>Ukjente ord i materiallisten</h2>
          <ul className="word-list">
            {unknown.map((u) => (
              <li key={u.term}>
                <span><strong>{u.term}</strong><small>{u.count} {u.count === 1 ? "rad" : "rader"}{u.text !== u.term && `: ${u.text}`}</small></span>
                <button type="button" className="btn btn-small" onClick={() => edit(u.word || blank(company, u.term))}>Forklar</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form className="panel word-form" onSubmit={submit}>
        <h2>{form.id ? "Endre ord" : "Nytt ord"}</h2>
        <label className="field"><span>Ord på tegningen</span><input ref={termRef} required maxLength={60} value={form.term} onChange={set("term")} placeholder="PG 10" /></label>
        <label className="field"><span>Hva er det?</span>
          <select value={form.part} onChange={set("part")}><option value="">Vet ikke, eller ikke en del</option>{Object.entries(PARTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="field"><span>Gjelder</span>
          <select value={form.company} onChange={set("company")}>{scopes.map((c) => <option key={c} value={c}>{c || "Alle kunder"}</option>)}</select>
        </label>
        <label className="field word-meaning"><span>Forklaring</span><textarea ref={meaningRef} rows={2} maxLength={300} value={form.meaning} onChange={set("meaning")} placeholder="Skriv det du vet. Du kan fylle ut resten senere." /></label>
        <div className="actions">
          <button type="submit" className="btn btn-primary">Lagre ord</button>
          {(form.id || form.term) && <button type="button" className="btn" onClick={() => setForm(blank(company))}>Avbryt</button>}
        </div>
        <p>Forklarte ord sendes til AI sammen med tegningen. Kundenavnet sendes ikke.</p>
      </form>

      <section>
        <div className="section-head">
          <h2>{mine.length} ord</h2>
          <span className="spacer" />
          <div className="actions">
            {mine.length > 5 && <input type="search" aria-label="Søk i ordboken" placeholder="Søk" value={query} onChange={(e) => setQuery(e.target.value)} />}
            <button type="button" className="btn btn-small" onClick={() => fileRef.current.click()}>Hent ordbok</button>
            {list.length > 0 && <button type="button" className="btn btn-small" onClick={() => onExport(exportWords(list), "MTO_ordbok.json", "application/json")}>Last ned ordbok</button>}
          </div>
          <input ref={fileRef} type="file" hidden accept=".json" onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) onImport(await file.text()); }} />
        </div>
        {seen.length > 0 ? (
          <ul className="word-list">
            {seen.map((w) => (
              <li key={w.id}>
                <span>
                  <strong>{w.term}</strong>{w.part && <span className="tag">{PARTS[w.part]}</span>}{!isExplained(w) && <span className="tag tag-wait">Ikke forklart ennå</span>}
                  {w.meaning && <span className="word-text">{w.meaning}</span>}
                  <small>{w.company || "Alle kunder"}, endret {date(w.updatedAt)}</small>
                </span>
                <span className="actions">
                  <button type="button" className="btn btn-small" onClick={() => edit(w)}>Endre</button>
                  <button type="button" className="btn btn-small btn-quiet-danger" aria-label={`Slett ${w.term}`} onClick={() => window.confirm(`Slette «${w.term}» fra ordboken? Rader som bruker ordet, blir ukjente igjen.`) && onDelete(w)}>Slett</button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="none">{query ? "Ingen ord passer søket." : "Ingen ord ennå."}</p>}
      </section>
    </div>
  );
}
