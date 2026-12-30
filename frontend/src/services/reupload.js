/* [FASE 5-FIKS] Samme fil lastet opp på nytt: AI-lest liste og prosessdata skal ikke gå tapt. */
const fileOf = (key) => String(key ?? "").replace(/#[^#]*$/, "");

/** Sider uten egne rader i PDF-en beholder radene som alt er lest. */
export function mergeRows(prev, found) {
  const files = new Set(found.map((p) => p.fileName));
  const unread = new Set(found.filter((p) => !p.mto?.length).map((p) => p.key));
  const fresh = found.flatMap((p) => (p.mto || []).map((r) => ({ ...r, source_page: p.key, source_page_label: p.label })));
  return [...prev.filter((r) => !r.source_page || !files.has(fileOf(r.source_page)) || unread.has(r.source_page)), ...fresh];
}

export function mergePages(prev, found) {
  const files = new Set(found.map((p) => p.fileName));
  const old = new Map(prev.map((p) => [p.key, p]));
  return [...prev.filter((p) => !files.has(p.fileName)), ...found.map(({ mto, ...p }) => (mto?.length || p.process ? p : { ...p, process: old.get(p.key)?.process ?? p.process ?? null }))];
}
