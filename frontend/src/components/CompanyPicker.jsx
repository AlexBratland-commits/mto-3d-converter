import { useState } from "react";

/* [FASE 7-FIKS] 7a: Hvem tegningen kommer fra. Styrer hvilke ord i ordboken som gjelder. */
export default function CompanyPicker({ value, companies, onChange }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const options = [...new Set([...companies, value].filter(Boolean))];
  const close = () => { setAdding(false); setName(""); };
  const submit = (e) => {
    e.preventDefault();
    const text = name.replace(/\s+/g, " ").trim();
    if (text) onChange(options.find((c) => c.toLowerCase() === text.toLowerCase()) || text);
    close();
  };
  if (adding) {
    return (
      <form className="company" onSubmit={submit}>
        <label htmlFor="company-name">Ny kunde</label>
        <div><input id="company-name" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") close(); }} /><button type="submit" className="btn btn-small">Lagre</button></div>
      </form>
    );
  }
  return (
    <label className="company">Kunde
      <select value={value} onChange={(e) => (e.target.value === "\u0000ny" ? setAdding(true) : onChange(e.target.value))}>
        <option value="">Ikke valgt</option>
        {options.map((c) => <option key={c} value={c}>{c}</option>)}
        <option value={"\u0000ny"}>Ny kunde …</option>
      </select>
    </label>
  );
}
