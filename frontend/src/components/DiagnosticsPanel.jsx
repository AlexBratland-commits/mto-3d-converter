/* Avviksrapport: hva i 3D-modellen som ikke stemmer med MTO eller geometrien. */
export default function DiagnosticsPanel({ diagnostics }) {
  const { lomIssues, extraIssues, pipeIssues = [], topologyWarnings, ruleWarnings, continuityIssues, drawingNotes = [], info = [], openRows = 0, reconciliationStatus } = diagnostics;
  const groups = [
    ["Mangler i modellen", lomIssues.map((i) => `${i.missing} × ${i.component} ${i.size} (MTO ${i.expected}, funnet ${i.found})`)],
    ["Flere enn i MTO", extraIssues.map((i) => `${i.extra} × ${i.component} ${i.size}${i.found === undefined ? "" : ` (MTO ${i.expected ?? 0}, funnet ${i.found})`}. Dobbelttelling eller reelt tillegg?`)],
    ["Rørlengder", pipeIssues], // [FASE 6-FIKS] 6r
    ["Lest fra tegningen", drawingNotes],
    ["Topologi", topologyWarnings],
    ["Regler", ruleWarnings],
    ["Hull mellom deler", continuityIssues.map((i) => `${i.currComp} til ${i.nextComp}: ${i.gap} mm. ${i.suggestion}`)],
  ].filter(([, list]) => list?.length);
  const total = groups.reduce((n, [, list]) => n + list.length, 0);
  const more = info.length > 0 && <details className="panel deviations"><summary>Om målene i modellen</summary><ul>{info.map((t, i) => <li key={i}>{t}</li>)}</ul></details>;

  // [FASE 6-FIKS] 6r: grønt bare når listen finnes, alt er sammenlignet og ingen rad er åpen.
  if (!total) {
    return (
      <>
        {openRows > 0 ? <p className="notice">{openRows} {openRows === 1 ? "rad i modellen må" : "rader i modellen må"} kontrolleres. Ellers stemmer modellen {reconciliationStatus === "unchecked" ? "med seg selv" : "med MTO"}.</p>
          : reconciliationStatus === "safe" ? <p className="notice notice-ok">Modellen stemmer med MTO, og alle deler henger sammen.</p>
            : reconciliationStatus === "unchecked" ? <p className="notice">Delene henger sammen, men modellen er ikke kontrollert mot en materialliste.</p> : null}
        {more}
      </>
    );
  }
  return (
    <>
      <details className="panel deviations" open={total <= 6}>
        <summary>{total} avvik å kontrollere</summary>
        <div className="deviation-groups">
          {groups.map(([title, list]) => <div key={title}><h3>{title}</h3><ul>{list.map((t, i) => <li key={i}>{t}</li>)}</ul></div>)}
        </div>
      </details>
      {more}
    </>
  );
}
