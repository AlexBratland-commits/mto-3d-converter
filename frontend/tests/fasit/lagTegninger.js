/* Lager de seks oppdiktede prøvetegningene i testdata/fasit som ekte PDF-er med tekst og streker.
   Kjør fra frontend/: node tests/fasit/lagTegninger.js
   Alle navn og tall er funnet på. Fasiten er regnet for hånd og ligger i testdata/fasit/fasit.json. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDrawing, DIR } from "../isoDrawing.js";

const HEIGHT = 860, WIDTH = 1180;
const at = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const NE = [0, -1]; // skrått mellom nord og øst ligger rett opp på arket
const KG = { 200: 42.55, 150: 28.26, 100: 16.07, 80: 11.29, 20: 1.69 }; // kg/m for Sch 40
const WALL = { 200: "8.18", 150: "7.11", 100: "6.02", 80: "5.49", 20: "2.87" };
const NPS = { 200: '8"', 150: '6"', 100: '4"', 80: '3"', 20: '3/4"' };

/** Materialliste og tittelfelt i samme oppsett som en ISOGEN-side. */
function table(d, rows, line) {
  [[850, "Component Description"], [1020, "Weight"], [1065, "Qty"], [1095, "Art. code"]].forEach(([x, s]) => d.text(x, 30, s));
  d.text(850, 42, "---- PREFAB MATERIALS ----");
  rows.forEach(([nr, text, weight, code], i) => { d.text(800, 54 + i * 11, nr); d.text(850, 54 + i * 11, text); d.text(1020, 54 + i * 11, `${weight} ${code}`); });
  d.text(800, 780, "Line Number"); d.text(800, 790, line);
  d.text(800, 810, "OPPDIKTET TEGNING. IKKE FRA NOE ANLEGG.");
}
const pipe = (nr, dn, mm) => [nr, `${mm} ${NPS[dn]} PIP WT ${WALL[dn]} A106 GR.B`, ((mm / 1000) * KG[dn]).toFixed(2), `P${nr}`];
const part = (nr, text, weight = "5.0") => [nr, text, weight, `P${nr}`];
const coi = (d, x, y, p, [e, n, el]) => d.label(x, y, ["C.O.I.", `E ${e}`, `N ${n}`, `EL +${el}`], p);
const corner = (d, c, a, b) => [at(c, a, 20), at(c, b, 20)].forEach(d.weld);
const flange = (d, p, along, side) => d.line([at(p, side, -8), at(p, side, 8)], 1.2);
const mark = (d, p, side, name, x, y) => { d.line([at(p, side, -7), at(p, side, 7)], 1.2); d.label(x, y, [name], p, true); };

export const drawings = {
  "1-to-bend": () => {
    const d = createDrawing(), a = [250, 600], b = at(a, DIR.UP, 200), c = at(b, DIR.E, 200), e = at(c, DIR.N, 120);
    d.pipe(a, at(b, DIR.UP, -4)); d.pipe(at(b, DIR.E, 4), at(c, DIR.E, -4)); d.pipe(at(c, DIR.N, 4), e);
    corner(d, b, at([0, 0], DIR.UP, -1), DIR.E); corner(d, c, DIR.W, DIR.N);
    d.dim(a, b, DIR.W, 1000); d.dim(b, c, DIR.S, 1500); d.dim(c, e, DIR.E, 700);
    coi(d, 60, 660, a, [10000, 20000, 5000]);
    d.label(120, 380, ["4"], at(b, DIR.W, 3), true); d.label(500, 330, ["5"], at(c, DIR.E, 3), true);
    d.label(500, 420, ["EL +6000"], c); d.label(300, 440, ["EL +6000"], b);
    table(d, [pipe("1", 200, 695), pipe("2", 200, 890), pipe("3", 200, 395), part("4 5", '2 8" ELB 90 LR BE WT 8.18', "40.0")], "99L0001-8-XX10");
    return d;
  },
  "2-t-stykke-og-olet": () => {
    const d = createDrawing(), a = [150, 520], t = at(a, DIR.E, 150), o = at(t, DIR.E, 130), e = at(o, DIR.E, 130), up = at(t, DIR.UP, 150), n = at(o, DIR.N, 80);
    d.pipe(a, e); d.pipe(t, up); d.pipe(o, n);
    [at(t, DIR.E, -12), at(t, DIR.E, 12), at(t, DIR.UP, 12), at(o, DIR.N, 8)].forEach(d.weld);
    d.dim(a, t, DIR.S, 800); d.dim(t, o, DIR.S, 600); d.dim(o, e, DIR.S, 600); d.dim(t, up, DIR.W, 600); d.dim(o, n, DIR.UP, 250);
    coi(d, 40, 600, a, [11000, 21000, 3000]); d.label(520, 420, ["E 13000", "N 21000", "EL +3000"], e);
    d.label(330, 540, ["5"], t, true); d.label(470, 480, ["6"], o, true); d.text(up[0] + 8, up[1], '3"NS'); d.text(n[0] - 20, n[1] - 8, '3/4"NS');
    table(d, [pipe("1", 150, 657), pipe("2", 150, 1057), pipe("3", 80, 476), pipe("4", 20, 130), part("5", '1 6"x3" TEE RED WT 7.11'), part("6", '1 6"x3/4" OLET WELD')], "99L0002-6-XX10");
    return d;
  },
  "3-lang-ventil": () => {
    const d = createDrawing(), a = [130, 560], f = at(a, DIR.E, 160), g = at(f, DIR.E, 130), e = at(g, DIR.E, 150);
    d.pipe(a, f); d.pipe(g, e); [f, g].forEach((p) => { flange(d, at(p, DIR.E, -2), DIR.E, DIR.UP); flange(d, at(p, DIR.E, 2), DIR.E, DIR.UP); });
    const [p, q] = [at(f, DIR.E, 6), at(g, DIR.E, -6)];
    d.line([at(p, DIR.UP, 10), at(p, DIR.UP, -10), at(q, DIR.UP, 10), at(q, DIR.UP, -10), at(p, DIR.UP, 10)], 1.2);
    d.dim(a, f, DIR.S, 900); d.dim(f, g, DIR.S, 1250); d.dim(g, e, DIR.S, 700);
    coi(d, 40, 640, a, [12000, 22000, 4000]); d.label(540, 420, ["E 14856", "N 22000", "EL +4000"], e);
    d.label(220, 420, ["F3 G4 B5"], f, true); d.label(330, 370, ["6"], mid(f, g), true); d.label(400, 330, ["F3 G4 B5"], g, true); d.text(90, 725, "NOTE: GASKET THICKNESS 3 MM IN EACH JOINT, NOT INCLUDED IN DIMENSIONS");
    table(d, [pipe("1", 100, 816), pipe("2", 100, 616), part("3", '2 4" FLG WN CL300 RF'), part("4", '2 4" GSK SPIRAL WOUND CL300'), ["5", "16 3/4x120 STB A193", "8.0", "P5"], part("6", '1 4" VALVE GATE CL300', "120.0")], "99L0003-4-XX10");
    return d;
  },
  "4-skraatt-og-fall": () => {
    const d = createDrawing(), a = [140, 560], b = at(a, DIR.E, 170), c = at(b, NE, 110), e = at(c, DIR.E, 170);
    d.pipe(a, b); d.pipe(b, c); d.pipe(c, e); corner(d, b, DIR.W, NE); corner(d, c, at([0, 0], NE, -1), DIR.E);
    const k = at(b, DIR.E, 64); d.line([b, k]); d.line([k, c]);
    d.dim(a, b, DIR.S, 1000); d.text(b[0] + 30, b[1] + 6, "400", -30); d.text(b[0] + 38, b[1] - 62, "400", 30); d.dim(c, e, DIR.S, 600);
    d.text(c[0] + 50, c[1] - 60, "FALL 1:100", -30); d.line([at(at(c, DIR.E, 60), DIR.UP, 14), at(at(c, DIR.E, 110), DIR.UP, 14)]);
    coi(d, 40, 640, a, [13000, 23000, 7000]); d.label(520, 300, ["E 15000", "N 23400", "EL +6994"], e);
    d.label(330, 540, ["4"], b, true); d.label(200, 340, ["5"], c, true);
    table(d, [pipe("1", 80, 949), pipe("2", 80, 464), pipe("3", 80, 549), part("4 5", '2 3" ELB 45 LR BE WT 5.49')], "99L0004-3-XX10");
    return d;
  },
  "5-stotter": () => {
    const d = createDrawing(), a = [130, 600], b = at(a, DIR.E, 380), e = at(b, DIR.N, 190), s1 = at(a, DIR.E, 80), s2 = at(b, DIR.E, -110), g = at(b, DIR.N, 80);
    d.pipe(a, at(b, DIR.E, -4)); d.pipe(at(b, DIR.N, 4), e); corner(d, b, DIR.W, DIR.N);
    d.dim(a, b, DIR.S, 3000, 60); d.dim(a, s1, DIR.S, 500); d.dim(s2, b, DIR.S, 700); d.dim(b, e, DIR.E, 1200, 60); d.dim(b, g, DIR.E, 450);
    mark(d, s1, DIR.UP, "S1", 150, 480); mark(d, s2, DIR.UP, "S2", 300, 400);
    [-6, -3, 0, 3, 6].forEach((k) => d.line([at(at(g, DIR.N, k), DIR.E, -9), at(at(g, DIR.N, k), DIR.E, 9)])); d.label(300, 300, ["DECK PENETRATION"], g);
    coi(d, 40, 690, a, [14000, 24000, 8000]); d.label(180, 240, ["E 17000", "N 25200", "EL +8000"], e); d.label(560, 440, ["3"], b, true);
    table(d, [pipe("1", 150, 2771), pipe("2", 150, 971), part("3", '1 6" ELB 90 LR BE WT 7.11'), part("4 5", '2 6" PIPE SUPPORT TYPE A')], "99L0005-6-XX10");
    return d;
  },
  "6-mangler-maal": () => {
    const d = createDrawing(), a = [170, 600], b = at(a, DIR.E, 170), c = at(b, DIR.UP, 190), e = at(c, DIR.E, 130);
    d.pipe(a, at(b, DIR.E, -4)); d.pipe(at(b, DIR.UP, 4), at(c, DIR.UP, -4)); d.pipe(at(c, DIR.E, 4), e);
    corner(d, b, DIR.W, DIR.UP); corner(d, c, at([0, 0], DIR.UP, -1), DIR.E);
    d.dim(a, b, DIR.S, 1000); d.dim(c, e, DIR.S, 500); d.text(60, 725, "NOTE: VERTICAL DIMENSION TO BE CONFIRMED ON SITE");
    d.text(40, 660, "C.O.I."); d.label(420, 540, ["4"], b, true); d.label(230, 290, ["5"], c, true);
    table(d, [pipe("1", 150, 771), ["2", '6" PIP WT 7.11 A106 GR.B', "", "P2"], pipe("3", 150, 271), part("4 5", '2 6" ELB 90 LR BE WT 7.11')], "99L0006-6-XX10");
    return d;
  },
};

/** Én side PDF 1.4 med streker og Helvetica. Ingen bibliotek, ingen metadata. */
export function toPdf({ strokes, items }) {
  const n = (v) => Number(v.toFixed(2)), y = (v) => n(HEIGHT - v);
  const paths = strokes.map((s) => `${n(s.w)} w ${s.pts.map((p, i) => `${n(p[0])} ${y(p[1])} ${i ? "l" : "m"}`).join(" ")} ${s.fill ? "f" : "S"}`);
  const texts = items.filter((i) => i.str.trim()).map((i) => {
    const a = (-i.angle * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)].map((v) => Number(v.toFixed(5)));
    return `BT /F 8 Tf ${c} ${s} ${-s} ${c} ${n(i.x)} ${y(i.y)} Tm (${i.str.replace(/[\\()]/g, "\\$&")}) Tj ET`;
  });
  const stream = [...paths, ...texts].join("\n");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => { const pos = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return pos; });
  return `${out}xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  Object.entries(drawings).forEach(([name, draw]) => writeFileSync(new URL(`../../../testdata/fasit/${name}.pdf`, import.meta.url), toPdf(draw()), "latin1"));
}
