import { spindleDirections } from "../services/marks";

/* [FASE 6-FIKS] Fase 6j: ventilmål fra databladet. Tomt felt = ukjent, og tegnes ikke. */
const FIELDS = [["body", "Diameter på huset"], ["height", "Høyde fra rørets senter"], ["wheel", "Diameter på ratt eller aktuator"]];
const WAYS = { UP: "Opp", DOWN: "Ned", N: "Nord", S: "Sør", E: "Øst", W: "Vest" };

export default function ValvePanel({ components, onChange }) {
  const valves = components.filter((c) => c.component === "Valve");
  if (!valves.length) return null;
  const set = (id, key, value) => onChange(components.map((c) => {
    if (c.id !== id) return c;
    const next = { ...c._valve, [key]: value };
    if (value === null || value === "") delete next[key];
    return { ...c, _valve: next };
  }));
  return (
    <details className="panel valve-panel">
      <summary>Ventilmål fra datablad (valgfritt)</summary>
      <p>Målene står ikke på tegningen. Fyll inn det du har i mm, så får ventilen riktig plass i STEP-filen. Den tegnes som en enkel form, ikke detaljert, og 3D-bildet på siden endres ikke.</p>
      {valves.map((v) => (
        <fieldset key={v.id}>
          <legend>{["Ventil", v.size_dn_nps, v.tag, Number(v.length_mm) > 0 && `${Math.round(v.length_mm)} mm lang`].filter(Boolean).join(", ")}</legend>
          {FIELDS.map(([key, label]) => (
            <label key={key} className="field"><span>{label}</span>
              <input type="number" min="1" step="any" value={v._valve?.[key] ?? ""} onChange={(e) => set(v.id, key, Number(e.target.value) > 0 ? Number(e.target.value) : null)} />
            </label>
          ))}
          <label className="field"><span>Ratt eller aktuator peker</span>
            <select value={v._valve?.direction || ""} onChange={(e) => set(v.id, "direction", e.target.value)}>
              <option value="">Velg</option>
              {spindleDirections(v).map((d) => <option key={d} value={d}>{WAYS[d]}</option>)}
            </select>
          </label>
        </fieldset>
      ))}
    </details>
  );
}
