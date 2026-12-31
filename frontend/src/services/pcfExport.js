import { getVector } from "./geometryEngine.js";
import { parsePrimaryDN, PIPE_STANDARDS } from "./parseUtils.js";
import { joinParts } from "./cadSegments.js";
import { degreesBetween, elbowReach, pointOf, teeReach } from "./fittings.js";

/* ================================================================
   [FASE 6-FIKS] PCF i vanlig ISOGEN-format.
   Modellen har bend og T-stykker som punkter, og rørene går helt til hjørnet.
   En PCF har delene med egne ender, så rørene kortes med standardmålet.
   Det som ikke kan regnes ut, utelates eller åpnes, og står i `warnings`.
   ================================================================ */

const TOUCH_MM = 1, SQUEEZE_MM = 10;
const minus = (a, b) => a.map((v, i) => v - b[i]);
const plus = (a, d, k) => a.map((v, i) => v + d[i] * k);
const length = (v) => Math.hypot(...v);
const near = (a, b) => length(minus(a, b)) <= TOUCH_MM;
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4);
const xyz = (p) => p.map(num).join(" ");
const sizesOf = (c) => String(c.size_dn_nps || "").split(/\s*[x×]\s*/i).map((s) => parsePrimaryDN(s)).filter(Boolean);
const isCorner = (p) => ["Bend", "Tee"].includes(p.component) && !p.dir;
const EXACT = new Set(["pcf", "drawing"]);

const KEY = { Pipe: "PIPE", Flange: "FLANGE", Valve: "VALVE", Cap: "CAP", Instrument: "INSTRUMENT", Gasket: "GASKET", Nipple: "PIPE" };
const FLANGE_KEYS = [[/BLIND|\bBLD\b/i, "FLBL"], [/\bWN\b|WELD(ING)?[- ]?NECK/i, "FLWN"], [/\bSO\b|SLIP[- ]?ON/i, "FLSO"], [/\bSW\b|SOCKET/i, "FLSW"]];

/** Rør som bare er delt av en støtte eller et målepunkt, er ett rør. Ekte rørstykker fra PCF og CAD beholdes. */
function mergePipes(parts, corners) {
  const out = [];
  parts.forEach((p) => {
    const prev = p.component === "Pipe" && p.dir && out.find((q) => q.component === "Pipe" && q.dir && q.dn === p.dn && q.c.line_no === p.c.line_no && near(q.b, p.a)
      && degreesBetween(q.dir, p.dir) < 0.1 && !(EXACT.has(q.c._lengthSource) && EXACT.has(p.c._lengthSource)) && !corners.some((k) => near(k, p.a)));
    if (prev) { prev.b = p.b; prev.len += p.len; } else out.push(p);
  });
  return out;
}

/** [FASE 6-FIKS] Åpningen mellom to flenser er en pakning. I filen er den en egen del mellom dem. */
export function insertGaskets(components) {
  const found = new Map(joinParts(components).slice(components.length).map((g) => [g.id, g]));
  return components.flatMap((c) => {
    const g = found.get(`${c.id}-pakning`);
    return g ? [{ ...g, component: "Gasket", connects_from: c.connects_from, line_no: c.line_no }, { ...c, connects_from: g.id }] : [c];
  });
}

/** [FASE 6-FIKS] Delene med egne ender: bend og T-stykker har fått standardmål, og rørene er kortet. Brukes av PCF og STEP. */
export function resolveParts(components, warn = () => {}) {
  let parts = components.filter((c) => {
    if ([...pointOf(c, "start"), ...pointOf(c, "end")].every((v, i) => Number.isFinite(v) && c[["start_x", "start_y", "start_z", "end_x", "end_y", "end_z"][i]] != null)) return true;
    warn(c, "mangler plassering og er utelatt.");
    return false;
  }).map((c) => {
    const a = pointOf(c, "start"), b = pointOf(c, "end"), d = minus(b, a), len = length(d), sizes = sizesOf(c);
    return { c, component: c.component, a, b, len, dir: len > TOUCH_MM ? d.map((v) => v / len) : null, sizes, dn: sizes[0] || null, cut: { a: 0, b: 0 } };
  });
  parts = mergePipes(parts, parts.filter(isCorner).map((p) => p.a));

  /** Delene som møtes i et punkt, med retning bort fra punktet. */
  const meeting = (p) => parts.flatMap((q) => (!q.dir ? [] : ["a", "b"].filter((e) => near(q[e], p)).map((e) => ({ q, e, dn: q.dn, away: e === "a" ? q.dir : q.dir.map((v) => -v) }))));
  const joints = [];
  /** Endepunktet på delen vår, og samme avkorting på naboen. */
  const attach = (owner, at, { q, e, away, dn }, reach) => {
    const end = { p: plus(at, away, reach), dn: dn || owner.dn };
    if (q.c._estimatedLength || q.len <= reach) {
      if (q.component !== "Pipe" || q.c._estimatedLength) { warn(owner.c, `det er ikke plass til standardmålet (${reach} mm) mot ${q.component} nr. ${q.c.id}. Delene overlapper i filen.`); return end; }
    }
    q.cut[e] = reach;
    joints.push({ q, e, end });
    return end;
  };

  parts.forEach((p) => {
    if (!isCorner(p)) return;
    const m = meeting(p.a);
    if (parts.some((q) => q !== p && isCorner(q) && near(q.a, p.a))) { warn(p.c, "ligger i samme punkt som en annen del, fordi målet mellom dem mangler. Utelatt."); return; }
    if (p.component === "Bend") {
      if (m.length !== 2) { warn(p.c, "har ikke rør på begge sider og er utelatt."); return; }
      const angle = 180 - degreesBetween(m[0].away, m[1].away), dn = p.dn || m[0].dn, reach = elbowReach(dn, angle);
      if (!reach) { warn(p.c, `har ikke standardmål for ${dn ? `DN${dn}` : "ukjent størrelse"} og ${Math.round(angle)}°. Utelatt, så rørene møtes i hjørnet.`); return; }
      p.ends = m.map((x) => attach(p, p.a, x, reach)); p.centre = p.a; p.angle = angle;
      return;
    }
    const pair = m.flatMap((x, i) => m.slice(i + 1).map((y) => [x, y])).find(([x, y]) => degreesBetween(x.away, y.away) > 179);
    const branch = pair && m.find((x) => !pair.includes(x));
    if (!branch) { warn(p.c, "mangler løp eller gren i modellen og er utelatt."); return; }
    const dn = p.dn || pair[0].dn, run = teeReach(dn), side = teeReach(dn, branch.dn || p.sizes[1] || dn);
    if (!run || !side) { warn(p.c, "har ikke standardmål for denne størrelsen. Utelatt, så rørene møtes i punktet."); return; }
    p.ends = pair.map((x) => attach(p, p.a, x, run)); p.centre = p.a; p.branches = [attach(p, p.a, branch, side)];
  });

  // Oletten sitter på rørveggen. Høyden på selve oletten er ikke kjent.
  parts.filter((p) => p.component === "Weldlet").forEach((p) => {
    p.centre = p.a;
    if (p.dir) { p.branches = [{ p: p.b, dn: p.sizes[1] || p.dn }]; return; }
    const host = parts.find((q) => q.component === "Pipe" && q.dir && length(minus(p.a, plus(q.a, q.dir, Math.max(0, Math.min(q.len, minus(p.a, q.a).reduce((s, v, i) => s + v * q.dir[i], 0)))))) <= TOUCH_MM && q.len > TOUCH_MM && !(near(q.a, p.a) && String(q.c.connects_from).replace(/^BRANCH:/, "") === String(p.c.id)));
    const next = host && meeting(p.a).find((x) => x.q !== host && ![0, 180].some((g) => Math.abs(degreesBetween(x.away, host.dir) - g) < 1));
    const v = next ? null : getVector(p.c.direction), away = next?.away || (v && (Array.isArray(v) ? v : [v.x, v.y, v.z]));
    const od = PIPE_STANDARDS.find((s) => Number(s.dn) === host?.dn)?.od_mm;
    if (!away || !od) { p.centre = null; warn(p.c, "mangler retning eller rørstørrelse og er utelatt."); return; }
    const small = next?.dn || p.sizes[1] || (p.dn !== host.dn ? p.dn : null);
    p.branches = [next ? attach({ ...p, dn: small }, p.a, next, od / 2) : { p: plus(p.a, away, od / 2), dn: small }];
    warn(p.c, "høyden på oletten er ikke kjent. Grenen starter på rørveggen i filen.");
  });

  // Kort det som støter mot et bend eller T-stykke. Står to deler rett mot hverandre, møtes de på midten.
  parts.forEach((p) => {
    const { a, b } = p.cut, left = p.len - a - b;
    if (!p.dir || (!a && !b)) return;
    if (left >= TOUCH_MM) { p.a = plus(p.a, p.dir, a); p.b = plus(p.b, p.dir, -b); return; }
    p.gone = true;
    if (left < -SQUEEZE_MM) { warn(p.c, `er ${Math.round(p.len)} mm, men delene i endene trenger ${Math.round(a + b)} mm. Delene overlapper i filen.`); return; }
    const middle = plus(p.a, p.dir, a + left / 2);
    joints.filter((j) => j.q === p).forEach((j) => { j.end.p = middle; });
  });

  return parts;
}

export function toPcf(source = []) {
  const components = insertGaskets(source);
  const warnings = [], warn = (c, text) => warnings.push(`${c.component} nr. ${c.id}: ${text}`);
  const parts = resolveParts(components, warn);

  const lines = ["ISOGEN-FILES ISOGEN.FLS", "UNITS-BORE MM", "UNITS-CO-ORDS MM", "UNITS-WEIGHT KGS", "UNITS-BOLT-DIA MM", "UNITS-BOLT-LENGTH MM"];
  const codes = new Map();
  const write = (p) => {
    const { c } = p, text = clean([c.description, c.spec_material].filter(Boolean).join(" ")), out = [];
    const point = (name, e) => out.push(`${name} ${xyz(e.p)}${e.dn ? ` ${num(e.dn)}` : ""}`);
    const sub = /^[A-Z0-9]{4}$/.test(clean(c.sub_type)) ? clean(c.sub_type) : null;
    let key = KEY[p.component] || "MISC-COMPONENT", skey = sub;
    if (p.gone) return;
    if (p.component === "Support") { /* [FASE 6-FIKS] */ if (c._unplaced && !source.some((q) => q.component === "Pipe" && String(q.connects_from) === String(c.id))) { warn(c, "mangler mål, så plassen er ukjent. Utelatt."); return; } key = "SUPPORT"; point("CO-ORDS", { p: p.a, dn: p.dn }); }
    else if (p.component === "Weldlet") {
      if (!p.centre) return;
      key = "OLET"; out.push(`CENTRE-POINT ${xyz(p.centre)}`); point("BRANCH1-POINT", p.branches[0]); skey ||= "WTBW";
    } else if (isCorner(p)) {
      if (!p.ends) return;
      key = p.component === "Bend" ? "ELBOW" : "TEE"; skey ||= p.component === "Bend" ? "ELBW" : "TEBW";
      p.ends.forEach((e) => point("END-POINT", e)); out.push(`CENTRE-POINT ${xyz(p.centre)}`);
      p.branches?.forEach((e) => point("BRANCH1-POINT", e));
      if (p.angle) out.push(`ANGLE ${Math.round(p.angle * 100)}`);
    } else {
      if (!p.dir) { if (!["Instrument", "DeckPenetration"].includes(p.component)) warn(c, "har ingen lengde i modellen og er utelatt."); else warn(c, "er bare et merke på røret og er ikke med i filen."); return; }
      let dns = [p.dn, p.dn];
      if (p.component === "Reducer") {
        key = /\bECC/i.test(`${c.description} ${c.sub_type}`) ? "REDUCER-ECCENTRIC" : "REDUCER-CONCENTRIC";
        const side = (e) => parts.find((q) => q !== p && ["Pipe", "Nipple", "Flange", "Valve", "Bend", "Tee"].includes(q.component) && !q.gone && q.dn && (near(q.a, p[e]) || near(q.b, p[e])))?.dn;
        const [big, small] = p.sizes, first = side("a"), last = side("b");
        dns = [first || (last === big ? small : big), last || (first === small ? big : small)];
        if (!first && !last) warn(c, "det er ukjent hvilken ende som er størst. Kontroller.");
        skey ||= key.endsWith("ECCENTRIC") ? "REBW" : "RCBW";
      }
      if (p.component === "Flange") skey ||= FLANGE_KEYS.find(([re]) => re.test(`${c.description || ""} ${c.sub_type || ""}`))?.[1] || null;
      if (p.component === "Bend" || p.component === "Tee") {
        key = p.component === "Bend" ? "ELBOW" : "TEE"; skey ||= p.component === "Bend" ? "ELBW" : "TEBW";
      }
      point("END-POINT", { p: p.a, dn: dns[0] }); point("END-POINT", { p: p.b, dn: dns[1] });
      if (["ELBOW", "TEE"].includes(key)) {
        if (Array.isArray(c.centre)) out.push(`CENTRE-POINT ${xyz(c.centre)}`); else warn(c, "mangler senterpunkt i modellen. Kontroller.");
        (c.branch_points || []).slice(0, 1).forEach((b) => point("BRANCH1-POINT", { p: b, dn: p.sizes[1] || p.dn }));
      }
    }
    if (skey) out.push(`SKEY ${skey}`);
    if (clean(c.tag)) out.push(`${key === "SUPPORT" ? "NAME" : "TAG"} ${clean(c.tag)}`);
    const code = clean(c.item_code).replace(/ /g, "-");
    if (code) { out.push(`ITEM-CODE ${code}`); if (!codes.has(code)) codes.set(code, text); }
    [text, clean(c.schedule), c.insulation_thickness_mm > 0 ? `INSULATION ${[clean(c.insulation_class), `${c.insulation_thickness_mm} MM`].filter(Boolean).join(" ")}` : ""]
      .forEach((v, i) => v && out.push(`COMPONENT-ATTRIBUTE${i + 1} ${v}`));
    lines.push(key, ...out.map((l) => `    ${l}`));
  };
  const names = [...new Set(parts.map((p) => clean(p.c.line_no)))];
  names.forEach((name) => { const own = (f) => clean(parts.find((p) => clean(p.c.line_no) === name && p.c[f])?.c[f]); lines.push(`PIPELINE-REFERENCE ${name || "MTO"}`, ...[["PIPING-SPEC", own("piping_class")], ["REVISION", own("revision")]].filter(([, v]) => v).map(([k, v]) => `    ${k} ${v}`)); parts.filter((p) => clean(p.c.line_no) === name).forEach(write); });
  if (codes.size) { lines.push("MATERIALS"); codes.forEach((text, code) => lines.push(`ITEM-CODE ${code}`, `    DESCRIPTION ${text}`)); }

  const sizeless = parts.filter((p) => !p.dn && p.component !== "Support").length, open = components.filter((c) => c._needsReview).length;
  if (sizeless) warnings.push(`${sizeless} ${sizeless === 1 ? "del" : "deler"} mangler rørstørrelse i filen.`);
  if (open) warnings.push(`${open} ${open === 1 ? "del" : "deler"} er merket for kontroll i tabellen.`);
  return { text: `${lines.join("\r\n")}\r\n`, warnings };
}
