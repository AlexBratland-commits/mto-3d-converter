/* Avviksrapport: hva i 3D-modellen som ikke stemmer med MTO eller geometrien. */
export default function DiagnosticsPanel({ diagnostics }) {
  const { lomIssues, extraIssues, topologyWarnings, ruleWarnings, continuityIssues, drawingNotes = [], reconciliationStatus } = diagnostics;
  const groups = [
    ["Mangler i modellen", lomIssues.map((i) => `${i.missing} × ${i.component} ${i.size} (MTO ${i.expected}, funnet ${i.found})`)],
    ["Ikke i MTO", extraIssues.map((i) => `${i.extra} × ${i.component} ${i.size}. Dobbelttelling eller reelt tillegg?`)],
    ["Lest fra tegningen", drawingNotes],
    ["Topologi", topologyWarnings],
    ["Regler", ruleWarnings],
    ["Hull mellom deler", continuityIssues.map((i) => `${i.currComp} til ${i.nextComp}: ${i.gap} mm. ${i.suggestion}`)],
  ].filter(([, list]) => list?.length);
  const total = groups.reduce((n, [, list]) => n + list.length, 0);

  if (!total) return reconciliationStatus === "safe" ? <p className="notice notice-ok">Modellen stemmer med MTO, og alle deler henger sammen.</p> : null;
  return (
    <details className="panel deviations" open={total <= 6}>
      <summary>{total} avvik å kontrollere</summary>
      <div className="deviation-groups">
        {groups.map(([title, list]) => <div key={title}><h3>{title}</h3><ul>{list.map((t, i) => <li key={i}>{t}</li>)}</ul></div>)}
      </div>
    </details>
  );
}
