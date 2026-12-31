/* [FASE 6-FIKS] 6p: Filer som ikke trengs med en gang. Navnene endres ved hver utlegging, så de hentes før en ny kan fjerne dem. */
const once = (load) => {
  let found = null;
  return () => (found ??= load().catch((err) => { found = null; throw err; })); // et feilet forsøk kan gjentas
};

export const loadViewer = once(() => import("../components/Viewer3D"));
export const loadZip = once(() => import("jszip"));

export const preload = () => Promise.allSettled([loadViewer(), loadZip()]);
