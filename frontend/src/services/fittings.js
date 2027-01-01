/* [FASE 6-FIKS] Standardmål senter til ende, ASME B16.9 (mm). Ukjent størrelse eller vinkel er null, aldri et anslag. */
const LR90 = { 15: 38, 20: 38, 25: 38, 40: 57, 50: 76, 65: 95, 80: 114, 100: 152, 125: 190, 150: 229, 200: 305, 250: 381, 300: 457, 350: 533, 400: 610, 450: 686, 500: 762, 600: 914 };
const LR45 = { 15: 16, 20: 19, 25: 22, 40: 29, 50: 35, 65: 44, 80: 51, 100: 64, 125: 79, 150: 95, 200: 127, 250: 159, 300: 190, 350: 222, 400: 254, 450: 286, 500: 318, 600: 381 };
export const TEE_MM = { 15: 25, 20: 29, 25: 38, 40: 57, 50: 64, 65: 76, 80: 86, 100: 105, 125: 124, 150: 143, 200: 178, 250: 216, 300: 254, 350: 279, 400: 305, 450: 343, 500: 381, 600: 432 };
const TEE_OUTLET = { 50: { 40: 60, 25: 51, 20: 44 }, 80: { 50: 76, 40: 73 }, 100: { 80: 98, 50: 89, 40: 86 }, 150: { 100: 130, 80: 124 }, 200: { 150: 168, 100: 156 } };

/** Lengden på en overgang, etter den største enden. */
export const REDUCER_MM = { 20: 38, 25: 51, 40: 64, 50: 76, 65: 89, 80: 89, 100: 102, 125: 127, 150: 140, 200: 152, 250: 178, 300: 203, 350: 330, 400: 356, 450: 381, 500: 508, 600: 508 };

// [FASE 6-FIKS] 6t: kort radius er lik nominell diameter. 45° finnes ikke i kort radius.
const SR90 = { 25: 25, 40: 38, 50: 51, 65: 64, 80: 76, 100: 102, 125: 127, 150: 152, 200: 203, 250: 254, 300: 305, 350: 356, 400: 406, 450: 457, 500: 508, 600: 610 };

/** Radien beskrivelsen oppgir: «SR», «LR», «3D», «5D» … Null når den ikke sier noe, eller sier flere ting. */
export function elbowKind(...texts) {
  const text = texts.map((t) => String(t || "").toUpperCase()).join(" ");
  const found = new Set([
    ...(/\bSR\b|SHORT[ -]?RAD/.test(text) ? ["SR"] : []), ...(/\bLR\b|LONG[ -]?RAD/.test(text) ? ["LR"] : []),
    ...[...text.matchAll(/(?:^|[^\d.,])(\d+(?:[.,]\d+)?)\s?D\b/g)].map((m) => Number(m[1].replace(",", "."))).filter((n) => n >= 1 && n <= 10).map((n) => (n === 1 ? "SR" : n === 1.5 ? "LR" : `${n}D`)),
  ]);
  return found.size === 1 ? [...found][0] : null;
}

export function elbowReach(dn, degrees, kind = null) {
  const right = Math.abs(degrees - 90) <= 5, half = Math.abs(degrees - 45) <= 5;
  if (kind === "SR") return right ? SR90[dn] ?? null : null;
  const times = Number(String(kind || "").match(/^([\d.]+)D$/)?.[1]);
  if (times) return (right || half) && SR90[dn] ? Math.round(times * SR90[dn] * Math.tan((degrees * Math.PI) / 360) * 10) / 10 : null;
  return right ? LR90[dn] ?? null : half ? LR45[dn] ?? null : null;
}
export const teeReach = (dn, outlet = null) => (outlet === null || outlet === dn ? TEE_MM[dn] : TEE_OUTLET[dn]?.[outlet]) ?? null;

export const AXES = ["x", "y", "z"];
export const pointOf = (c, end) => AXES.map((a) => Number(c[`${end}_${a}`]));
/** Retningen delen faktisk har i modellen, eller null når den ikke har utstrekning. */
export function vectorOf(c) {
  const a = pointOf(c, "start"), v = pointOf(c, "end").map((x, i) => x - a[i]), n = Math.hypot(...v);
  return n > 0.5 ? v.map((x) => x / n) : null;
}
export const degreesBetween = (a, b) => (Math.acos(Math.max(-1, Math.min(1, a.reduce((s, x, i) => s + x * b[i], 0)))) * 180) / Math.PI;
