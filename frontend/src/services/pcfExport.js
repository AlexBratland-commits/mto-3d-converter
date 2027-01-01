import { getVector } from "./geometryEngine.js";
import { parsePrimaryDN, PIPE_STANDARDS } from "./parseUtils.js";
import { joinParts } from "./cadSegments.js";
import { degreesBetween, elbowKind, elbowReach, pointOf, REDUCER_MM, teeReach } from "./fittings.js";
import { flangeClass, flangeSize } from "./flangeStandard.js";
import { parseIsogenPcf } from "./isogenPcf.js";

/* ================================================================
   [FASE 6-FIKS] PCF i vanlig ISOGEN-format.
   Modellen har bend og T-stykker som punkter, og rørene går helt til hjørnet.
   En PCF har delene med egne ender, så rørene kortes med standardmålet.
   Det som ikke kan regnes ut, utelates eller åpnes, og står i `warnings`.
   ================================================================ */

const TOUCH_MM = 1, SQUEEZE_MM = 10, SHORT_MM = 3;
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

const KEY = { Pipe: "PIPE", Flange: "FLANGE", Valve: "VALVE", Cap: "CAP", Instrument: "INSTRUMENT", Gasket: "GASKET", Weld: "WELD", Nipple: "PIPE" };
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
    return g ? [{ ...g, component: g._joint === "WELD" ? "Weld" : "Gasket", connects_from: c.connects_from, line_no: c.line_no }, { ...c, connects_from: g.id }] : [c];
  });
}

/** Målet går fra hjørnet, og resten er den lengden standarden gir delen. Da er det ikke noe å spørre om. */
function isStandardLength(p, left) {
  const mm = p.component === "Flange" ? flangeSize(p.dn, flangeClass(p.c.rating, p.c.description))?.long : p.component === "Reducer" ? REDUCER_MM[Math.max(...p.sizes, 0)] : null;
  return p.c._lengthSource === "equal_flange" || (mm > 0 && Math.abs(mm - left) <= 10);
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
    // [FASE 6-FIKS] 6z: en overgang har to størrelser. Da gjelder størrelsen på bendet eller T-stykket den møter.
    const end = { p: plus(at, away, reach), dn: (q.component === "Reducer" && owner.dn) || dn || owner.dn };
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
      const angle = 180 - degreesBetween(m[0].away, m[1].away), dn = p.dn || m[0].dn, kind = elbowKind(p.c.description, p.c.bend_type), reach = elbowReach(dn, angle, kind);
      // [FASE 6-FIKS] 6t
      if (reach && /D$/.test(kind || "")) warn(p.c, `radius ${kind} er regnet fra nominell diameter (${reach} mm fra hjørnet). Rette ender på bendet er ikke kjent. Kontroller.`);
      if (reach && p.c._mixedRadius) warn(p.c, "materiallisten har bend med ulik radius i denne størrelsen. Filen bruker lang radius. Kontroller.");
      if (!reach) { warn(p.c, `har ikke standardmål for ${kind ? `${kind} ` : ""}${dn ? `DN${dn}` : "ukjent størrelse"} og ${Math.round(angle)}°. Utelatt, så rørene møtes i hjørnet.`); return; }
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
    const pipe = p.component === "Pipe";
    if (left >= TOUCH_MM) {
      p.a = plus(p.a, p.dir, a); p.b = plus(p.b, p.dir, -b);
      if (!pipe && !isStandardLength(p, left)) warn(p.c, `er målt til ${Math.round(p.len)} mm fra hjørnet. Bendet eller T-stykket ved siden av tar ${Math.round(a + b)} mm, så delen er ${Math.round(left)} mm i filen. Kontroller.`);
      return;
    }
    // [FASE 6-FIKS] 6t: en ventil eller flens skal aldri forsvinne fordi det er trangt. Bare rør kan bli borte mellom to deler.
    if (!pipe || left < -SQUEEZE_MM) {
      p.gone = pipe;
      warn(p.c, `er ${Math.round(p.len)} mm, men delene i endene trenger ${Math.round(a + b)} mm. Delene overlapper i filen.`);
      return;
    }
    p.gone = true;
    if (left < -SHORT_MM) warn(p.c, `er ${Math.round(p.len)} mm, men delene i endene trenger ${Math.round(a + b)} mm. Bendet er kortet så mye i filen.`);
    // Bare den siden som er kortet flyttes. Naboen på den andre siden står der den er målt.
    const meet = !b ? p.b : !a ? p.a : plus(p.a, p.dir, a + left / 2);
    joints.filter((j) => j.q === p).forEach((j) => { j.end.p = meet; });
  });

  return parts;
}

export function toPcf(source = []) {
  const components = insertGaskets(source);
  const warnings = [], warn = (c, text) => warnings.push(`${c.component} nr. ${c.id}: ${text}`);
  const parts = resolveParts(components, warn);

  const lines = ["ISOGEN-FILES ISOGEN.FLS", "UNITS-BORE MM", "UNITS-CO-ORDS MM", "UNITS-WEIGHT KGS", "UNITS-BOLT-DIA MM", "UNITS-BOLT-LENGTH MM"];
  const codes = new Map(), blank = new Map(), written = []; // [FASE 6-FIKS] 6v, 6z
  const write = (p) => {
    const { c } = p, text = clean([c.description, c.spec_material].filter(Boolean).join(" ")), out = [];
    const point = (name, e) => out.push(`${name} ${xyz(e.p)}${e.dn ? ` ${num(e.dn)}` : ""}`);
    const sub = /^[A-Z0-9]{4}$/.test(clean(c.sub_type)) ? clean(c.sub_type) : null;
    // [FASE 6-FIKS] 6z: typen fra en innlest PCF beholdes (kryss, blindflens, filter …), så lenge delen ikke er endret.
    const kept = c.pcf_type && c.component === c._pcfComponent ? c.pcf_type : null;
    let key = kept || KEY[p.component] || "MISC-COMPONENT", skey = sub;
    if (p.gone) return;
    if (p.component === "Support") { /* [FASE 6-FIKS] */ if (c._unplaced && !source.some((q) => q.component === "Pipe" && String(q.connects_from) === String(c.id))) { warn(c, "mangler mål, så plassen er ukjent. Utelatt."); return; } key = "SUPPORT"; point("CO-ORDS", { p: p.a, dn: p.dn }); }
    else if (p.component === "Weldlet") {
      if (!p.centre) return;
      key = "OLET"; out.push(`CENTRE-POINT ${xyz(p.centre)}`); point("BRANCH1-POINT", p.branches[0]); skey ||= "WTBW";
    } else if (isCorner(p)) {
      if (!p.ends) return;
      key = p.component === "Bend" ? "ELBOW" : "TEE"; skey ||= p.component === "Bend" ? "ELBW" : "TEBW";
      p.ends.forEach((e) => point("END-POINT", e)); out.push(`CENTRE-POINT ${xyz(p.centre)}`);
      p.branches?.forEach((e, i) => point(`BRANCH${i + 1}-POINT`, e));
      if (p.angle) out.push(`ANGLE ${Math.round(p.angle * 100)}`);
    } else {
      if (!p.dir) { if (!["Instrument", "DeckPenetration"].includes(p.component)) warn(c, "har ingen lengde i modellen og er utelatt."); else warn(c, "er bare et merke på røret og er ikke med i filen."); return; }
      let dns = [p.dn, p.dn];
      if (p.component === "Reducer") {
        key = /ECC/i.test(c.pcf_type || "") || /\bECC/i.test(`${c.description} ${c.sub_type}`) || /^RE/.test(sub || "") ? "REDUCER-ECCENTRIC" : "REDUCER-CONCENTRIC";
        // [FASE 6-FIKS] 6z: endene fra en innlest PCF gjelder. Ellers avgjør delene på hver side, også bend og T-stykker.
        const [big, small] = p.sizes, own = Array.isArray(c.end_dns) && c.end_dns.every(Boolean) ? c.end_dns : null;
        const side = (e) => parts.filter((q) => q !== p && !q.gone && q.component !== "Reducer").flatMap((q) => (q.ends ? [...q.ends, ...(q.branches || [])] : q.dir ? [{ p: q.a, dn: q.dn }, { p: q.b, dn: q.dn }] : [])).find((x) => x.dn && near(x.p, p[e]))?.dn;
        const first = side("a"), last = side("b"), fits = (dn) => dn === big || dn === small;
        if (own) dns = own;
        else if (!small || small === big) warn(c, "har bare én størrelse. Den andre enden er ukjent. Kontroller.");
        else if (fits(first) && first !== last) dns = [first, first === big ? small : big];
        else if (fits(last) && first !== last) dns = [last === big ? small : big, last];
        else { dns = [big, small]; warn(c, first ? `rørene på begge sider er DN${first}, så det er ukjent hvilken ende som er størst. Kontroller.` : "det er ukjent hvilken ende som er størst. Kontroller."); }
        [first, last].forEach((dn, i) => { if (dn && dns[i] && dn !== dns[i]) warn(c, `enden er DN${dns[i]}, men delen ved siden av er DN${dn}. Kontroller.`); });
        skey ||= key.endsWith("ECCENTRIC") ? "REBW" : "RCBW";
      }
      if (p.component === "Flange") skey ||= FLANGE_KEYS.find(([re]) => re.test(`${c.description || ""} ${c.sub_type || ""}`))?.[1] || null;
      if (p.component === "Bend" || p.component === "Tee") {
        key = kept || (p.component === "Bend" ? "ELBOW" : "TEE"); skey ||= p.component === "Bend" ? "ELBW" : "TEBW";
      }
      point("END-POINT", { p: p.a, dn: dns[0] }); point("END-POINT", { p: p.b, dn: dns[1] });
      if (["Bend", "Tee"].includes(p.component)) {
        if (Array.isArray(c.centre)) out.push(`CENTRE-POINT ${xyz(c.centre)}`); else warn(c, "mangler senterpunkt i modellen. Kontroller.");
        (c.branch_points || []).forEach((b, i) => point(`BRANCH${i + 1}-POINT`, { p: b, dn: c.branch_dns?.[i] || p.sizes[1] || p.dn }));
      }
    }
    if (skey) out.push(`SKEY ${skey}`); else if (["VALVE", "FLANGE", "SUPPORT"].includes(key.replace(/-.*/, ""))) blank.set(key.replace(/-.*/, ""), (blank.get(key.replace(/-.*/, "")) || 0) + 1);
    written.push(p);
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
  const text = `${lines.join("\r\n")}\r\n`, NAME = { VALVE: ["ventil", "ventiler"], FLANGE: ["flens", "flenser"], SUPPORT: ["støtte", "støtter"] };
  warnings.push(...verifyPcf(text, written));
  const notes = blank.size ? [`Uten symbolkode (SKEY): ${[...blank].map(([k, n]) => `${n} ${NAME[k][n === 1 ? 0 : 1]}`).join(", ")}. Programmet som leser filen, må få symbolet og endetypen lagt inn.`] : [];
  return { text, warnings: [...new Set(warnings)], notes };
}

/** [FASE 6-FIKS] 6v: Filen leses inn igjen som en mottaker ville gjort, og sammenlignes med delene som skulle være med. */
export function verifyPcf(text, written) {
  let read;
  try { read = parseIsogenPcf(text); } catch (err) { return [`Filen kunne ikke leses inn igjen: ${err.message}`]; }
  const out = [], kind = (c) => (["Nipple", "Pipe"].includes(c) ? "Pipe" : Object.hasOwn(KEY, c) || ["Bend", "Tee", "Weldlet", "Reducer", "Support"].includes(c) ? c : "Annet");
  const count = (list, of) => list.reduce((m, x) => m.set(of(x), (m.get(of(x)) || 0) + 1), new Map());
  const KNOWN = new Set(["Pipe", "Bend", "Tee", "Weldlet", "Reducer", "Flange", "Valve", "Instrument", "Support", "Cap"]), simple = (c) => (KNOWN.has(kind(c)) ? kind(c) : "Annet");
  const wanted = count(written.filter((p) => !["Gasket", "Weld"].includes(p.component)), (p) => simple(p.component)), got = count(read.components, (c) => simple(c.component));
  new Set([...wanted.keys(), ...got.keys()]).forEach((k) => { if ((wanted.get(k) || 0) !== (got.get(k) || 0)) out.push(`Kontroll av filen: ${wanted.get(k) || 0} × ${k} skulle vært med, men ${got.get(k) || 0} ble lest tilbake.`); });
  const pipes = (list, dn, mm) => list.reduce((m, x) => m.set(dn(x), (m.get(dn(x)) || 0) + mm(x)), new Map());
  const a = pipes(written.filter((p) => simple(p.component) === "Pipe"), (p) => p.dn || 0, (p) => length(minus(p.b, p.a))), b = pipes(read.components.filter((c) => c.component === "Pipe"), (c) => parsePrimaryDN(c.size_dn_nps) || 0, (c) => c.length_mm || 0);
  a.forEach((mm, dn) => { if (Math.abs(mm - (b.get(dn) || 0)) > 1) out.push(`Kontroll av filen: rør ${dn ? `DN${dn}` : "uten størrelse"} er ${Math.round(mm)} mm i modellen og ${Math.round(b.get(dn) || 0)} mm i filen.`); });
  // Støtter kan stå på et bend, og regnes ikke som en del av rørløpet.
  const runs = read.components.filter((c) => c.component !== "Support" && ["START", "ORPHAN"].includes(c.connects_from)).length, names = new Set(read.components.map((c) => c.line_no)).size;
  if (runs > names) out.push(`Filen har ${runs} deler eller rørløp som ikke henger sammen. Det er et hull i modellen, eller en del som mangler.`);
  return out;
}
