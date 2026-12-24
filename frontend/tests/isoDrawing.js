/* Tegner en oppdiktet ISOGEN-side som streker og tekst. Alle tall og navn er funnet på. */
const C = Math.sqrt(3) / 2;
export const DIR = { UP: [0, -1], E: [C, -0.5], W: [-C, 0.5], N: [-C, -0.5], S: [C, 0.5] };
const at = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];

export function createDrawing({ north = true } = {}) {
  const strokes = [], items = [];
  const line = (pts, w = 0.72, extra = {}) => strokes.push({ pts, w, dash: false, fill: false, curved: false, ...extra });
  const text = (x, y, str, angle = 0) => items.push({ x, y, w: str.length * 5, angle, str });
  text(800, 30, "Pt. No.");
  if (north) {
    text(50, 45, "N");
    // Pil mot 150°: spiss, mothaker og skaft
    const tip = [60, 50], d = DIR.N, n = [-d[1], d[0]], q = (k, s) => at(at(tip, d, -k), n, s);
    line([tip, q(7, 5), q(7, 2), q(16, 2), q(16, -2), q(7, -2), q(7, -5), tip], 0.96);
  }
  // Pilspissen er to korte streker som møtes i punktet.
  const arrow = (from, to) => { const l = Math.hypot(to[0] - from[0], to[1] - from[1]), d = [(from[0] - to[0]) / l, (from[1] - to[1]) / l], n = [-d[1], d[0]]; line([at(at(to, d, 2.8), n, 0.5), to, at(at(to, d, 2.8), n, -0.5)]); };
  return {
    strokes, items, width: 1100, line, text,
    pipe: (a, b) => line([a, b], 2),
    weld: ([x, y]) => line([[x - 1, y - 1], [x, y - 1.3], [x + 1, y - 1], [x + 1, y + 1], [x, y + 1.3], [x - 1, y + 1]], 1.44, { fill: true }),
    /** Mål mellom a og b, trukket ut langs side. */
    dim(a, b, side, mm, off = 30) {
      [a, b].forEach((p) => line([at(p, side, 5.75), at(p, side, off + 1.6)]));
      const p = at(a, side, off), q = at(b, side, off), m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]), d = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
      line([p, at(m, d, -11)]); line([q, at(m, d, 11)]);
      const up = d[0] < -0.01 || (Math.abs(d[0]) < 0.01 && d[1] > 0) ? [-d[0], -d[1]] : d, t = String(mm);
      const n = [-up[1], up[0]], s = at(at(m, up, -t.length * 2.5), n, 2.5);
      text(s[0], s[1], t, Math.round((Math.atan2(up[1], up[0]) * 180) / Math.PI));
      items[items.length - 1].w = t.length * 5;
    },
    /** Tekstblokk med pil til et punkt. */
    label(x, y, lines, target, boxed = false) {
      lines.forEach((s, i) => text(x, y + i * 9.4, s));
      const w = lines[0].length * 5;
      if (boxed) line([[x - 2, y - 7.8], [x + w + 2, y - 7.8], [x + w + 2, y + 0.7], [x - 2, y + 0.7], [x - 2, y - 7.8]]);
      const from = target[0] < x ? [x - 2, y - 3] : [x + w + 2, y - 3];
      line([from, target]); arrow(from, target);
    },
  };
}

export const MTO = [
  { item_no: "1", quantity: 1, component: "Pipe", size_dn_nps: "DN200", length_mm: 698, description: "PIP" },
  { item_no: "2", quantity: 1, component: "Pipe", size_dn_nps: "DN200", length_mm: 893, description: "PIP" },
  { item_no: "3 4", quantity: 2, component: "Bend", size_dn_nps: "DN200", length_mm: null, description: "ELB 90 LR BE" },
];

/** Opp 1000, øst 1500, nord 700. Høyden stiger 15 mm langs øst. */
export function sampleRoute({ options, el = 6015, extraDim, description } = {}) {
  const d = createDrawing(options);
  const p0 = [250, 600], c1 = at(p0, DIR.UP, 200), c2 = at(c1, DIR.E, 200), end = at(c2, DIR.N, 120);
  const t1 = at(c1, DIR.UP, -20), t2 = at(c1, DIR.E, 20), t3 = at(c2, DIR.E, -20), t4 = at(c2, DIR.N, 20);
  d.pipe(p0, at(c1, DIR.UP, -4)); d.pipe(at(c1, DIR.E, 4), at(c2, DIR.E, -4)); d.pipe(at(c2, DIR.N, 4), end);
  [t1, t2, t3, t4].forEach(d.weld);
  d.dim(p0, c1, DIR.W, 1000); d.dim(c1, c2, DIR.S, 1500); d.dim(c2, end, DIR.E, 700);
  if (extraDim) d.dim(c1, t2, DIR.N, extraDim);
  d.label(60, 660, ["C.O.I.", "E 10000", "N 20000", "EL +5000"], p0);
  d.label(120, 380, ["3"], at(c1, DIR.W, 3), true);
  d.label(500, 330, ["4"], at(c2, DIR.E, 3), true);
  d.label(500, 420, [`EL +${el}`], c2);
  d.label(300, 440, ["EL +6000"], c1);
  const mto = MTO.map((r) => (r.component === "Bend" && description ? { ...r, description } : r));
  return { content: d, mto, points: { p0, c1, c2, end } };
}
