import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { safeParseJSON, normalizeSizeToDN, canonicalSizeKey, getPipeDimensions } from "../src/services/parseUtils.js";
import { readPageDeterministic } from "../src/services/pdfTextLayer.js";
import { buildUnits } from "../src/services/units.js";
import { reconcileReads, reconcileProcess } from "../src/services/mtoReader.js";
import { selectRescanItems, checkAgainstDimensions, analyzePcf } from "../src/services/analysis.js";
import { buildWorkbook } from "../src/services/workbookExport.js";
import { sheetRows } from "../src/services/excelRows.js";
import { parseMTORows } from "../src/services/mtoFile.js";
import { parsePCF } from "../src/services/pcfImport.js";
import { pcfToMto } from "../src/services/isogenPcf.js";
import { buildStepFileSolid } from "../src/services/stepExport.js";
import { arcPoints, toCad, toView } from "../src/services/cadSegments.js";
import { bendPcf, networkPcf, syntheticPage } from "./fixtures.js";

const near = (a, b, tol = 0.1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test("F3: safeParseJSON bevarer hele objektet", () => {
  assert.deepEqual(safeParseJSON('{"reference_point":{"x":1},"components":[{"id":1}]}'), { reference_point: { x: 1 }, components: [{ id: 1 }] });
  assert.deepEqual(safeParseJSON('Her:\n```json\n{"components":[{"id":1}]}\n```'), { components: [{ id: 1 }] });
  assert.deepEqual(safeParseJSON('Svar: [{"id":1}] ferdig'), [{ id: 1 }]);
});

test("F5: tommer blir DN", () => {
  assert.equal(normalizeSizeToDN('8"x4"'), "DN200xDN100");
  assert.equal(normalizeSizeToDN('1.1/2"'), "DN40");
  assert.equal(normalizeSizeToDN("M33x280"), "M33x280");
  assert.equal(canonicalSizeKey('8"'), canonicalSizeKey("DN200"));
  assert.equal(getPipeDimensions('8"').od_mm, 219.1);
});

test("Tekstlag: MTO, vektkontroll, mål, koordinater og prosessdata", () => {
  const r = readPageDeterministic(syntheticPage());
  assert.equal(r.kind, "PIPING_ISO");
  assert.deepEqual(r.mto.map((x) => x.component), ["Pipe", "Bend", "Reducer", "Valve", "Flange"]);
  assert.equal(r.mto[0].length_mm, 1000);
  assert.equal(r.mto[0]._weightCheck, true);
  assert.equal(r.mto[2].size_dn_nps, "DN200xDN100");
  assert.equal(r.mto[3].tag, "99XV1234");
  assert.ok(r.dimensions.includes(2400) && r.dimensions.includes(1500));
  assert.deepEqual(r.coordinates, [{ east: 1000, north: 2000, el: 3000 }]);
  assert.equal(r.process.max_temp_c, 120);
  assert.equal(r.process.insulation_class, null);
});

test("Tekstlag: lengde som strider mot vekten flagges", () => {
  const [pipe] = readPageDeterministic(syntheticPage({ pipeWeight: "60.0" })).mto;
  assert.equal(pipe._weightCheck, false);
  assert.equal(pipe._needsReview, true);
});

test("Enheter: én per flens, og kundens tag slås sammen med MTO-raden", () => {
  const { mto, ...page } = readPageDeterministic(syntheticPage());
  const pages = [{ ...page, key: "a#1", label: "a", annotations: syntheticPage().annotations }];
  const units = buildUnits(mto.map((r) => ({ ...r, source_page: "a#1" })), pages);
  assert.equal(units.filter((u) => u.type === "Flens").length, 2);
  const valve = units.filter((u) => u.type === "Ventil");
  assert.equal(valve.length, 1);
  assert.equal(valve[0].marked, true);
  assert.equal(valve[0].insulation_class, "5");
  assert.equal(valve[0].insulation_thickness_mm, null);
});

test("Dobbeltlesing: uenighet flagges og avgjøres ikke", () => {
  const row = { item_no: "1", component: "Pipe", quantity: 1, size_dn_nps: "DN200", length_mm: 1480 };
  const [same] = reconcileReads([row], [{ ...row }]);
  assert.ok(!same._needsReview);
  const [diff, only] = reconcileReads([row], [{ ...row, length_mm: 1430 }, { ...row, item_no: "2" }]);
  assert.ok(diff._needsReview && only._needsReview);
  assert.match(diff._reviewReasons[0], /1480.*1430/);
  assert.equal(reconcileProcess({ max_temp_c: 100 }, { max_temp_c: 160 }).max_temp_c, null);
});

test("Pass 4 kan ikke legge til mer enn MTO-en mangler", () => {
  const flange = { component: "Flange", size_dn_nps: "DN100" };
  assert.equal(selectRescanItems([flange, flange, { component: "Valve", size_dn_nps: "DN100" }], [{ component: "Flange", size: "DN100", missing: 1 }]).length, 1);
});

test("AI-lengde som ikke står på tegningen flagges", () => {
  const { items, unmatched } = checkAgainstDimensions([{ component: "Pipe", length_mm: 882 }, { component: "Pipe", length_mm: 900 }], [882]);
  assert.equal(unmatched, 1);
  assert.ok(!items[0]._needsReview && items[1]._needsReview);
});

test("Excel: MTO kan eksporteres og leses inn igjen med samme totallengde", () => {
  const rows = [{ item_no: "1", quantity: 3, component: "Pipe", size_dn_nps: "DN200", length_mm: 6000 }];
  const wb = buildWorkbook({ rows, units: [{ tag: "V1", review: [], pages: [] }] });
  assert.equal(wb.SheetNames[0], "Enheter");
  const back = parseMTORows(sheetRows(XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })), "MTO"));
  assert.equal(back.length, 1);
  assert.equal(back[0].length_mm, 6000);
});

test("F8: ISOGEN-PCF med 45°-bend får riktig vinkel, radius og flytretning", () => {
  const { components, warnings } = parsePCF(bendPcf());
  assert.deepEqual(warnings, []);
  const bend = components.find((c) => c.component === "Bend");
  near(bend.bend_angle_deg, 45, 0.01);
  assert.equal(bend.length_mm, null);
  const arc = arcPoints([bend.start_x, bend.start_y, bend.start_z], bend.centre, [bend.end_x, bend.end_y, bend.end_z]);
  near(arc.radius, 305);
  components.slice(1).forEach((c, i) => {
    assert.equal(c.connects_from, components[i].id);
    near(Math.hypot(c.start_x - components[i].end_x, c.start_y - components[i].end_y, c.start_z - components[i].end_z), 0, 0.01);
  });
  // Buens segmenter ligger på sirkelen og henger sammen.
  const cad = toCad(components);
  cad.slice(1).forEach((c, i) => near(Math.hypot(c.start_x - cad[i].end_x, c.start_y - cad[i].end_y), 0, 0.01));
  assert.ok(cad.length > components.length);
});

test("PCF: 90° og bend mot hverandre i ulike plan gir riktig bue", () => {
  const { points, radius, angle } = arcPoints([0, 0, 0], [305, 0, 0], [305, 0, 305]);
  near(radius, 305); near(angle, 90);
  points.forEach((p) => { near(Math.hypot(p[0], p[2] - 305), 305); assert.equal(p[1], 0); });
});

test("PCF: vinkel som strider mot ANGLE flagges", () => {
  const bend = parsePCF(bendPcf().replace("4500", "9000")).components.find((c) => c.component === "Bend");
  near(bend.bend_angle_deg, 45, 0.01);
  assert.match(bend._reviewReasons[0], /45\.0°.*90°/);
});

test("PCF: enheter", () => {
  assert.equal(parsePCF(bendPcf({ bore: "8", unit: "INCH" })).components[0].size_dn_nps, "DN200");
  assert.throws(() => parsePCF(bendPcf().replace(/UNITS-CO-ORDS.*\n/, "")), /koordinatenhet/);
  const unknown = parsePCF(bendPcf().replace(/UNITS-BORE.*\n/, "")).components[0];
  assert.equal(unknown.size_dn_nps, "");
  assert.ok(unknown._needsReview);
});

test("PCF: tee, olet, pakning og støtte er én sammenhengende rute", () => {
  const { components, warnings, pipelineInfo } = parsePCF(networkPcf);
  assert.deepEqual(components.map((c) => c.component).sort(), ["Flange", "Pipe", "Pipe", "Support", "Tee", "Valve", "Weldlet"]);
  assert.equal(components.find((c) => c.component === "Tee").size_dn_nps, "DN200xDN100");
  assert.equal(components.find((c) => c.component === "Weldlet").size_dn_nps, "DN20");
  const { diagnostics } = analyzePcf(components, warnings);
  assert.deepEqual(diagnostics.continuityIssues, []);
  assert.deepEqual(diagnostics.topologyWarnings, []);
  assert.deepEqual(diagnostics.extraIssues, []);
  const branch = toCad(components).find((c) => String(c.id).endsWith("-g1"));
  assert.equal(branch.size_dn_nps, "DN100");

  const { rows, pages } = pcfToMto(components, pipelineInfo, "test.pcf");
  const units = buildUnits(rows, pages);
  assert.deepEqual(units.map((u) => u.type).sort(), ["Flens", "Støtte", "Ventil"]);
  assert.equal(units.find((u) => u.type === "Ventil").tag, "99XV1234");
  assert.ok(units.every((u) => u.line_no === "TEST-LINE-2" && u.review.includes("Isolasjonsklasse mangler")));
});

test("Gammel PCF-dialekt leses som før", () => {
  const { components } = parsePCF(readFileSync(new URL("../../testdata/gammel-dialekt.pcf", import.meta.url), "utf8"));
  assert.ok(components.length > 10);
  assert.equal(components[0].length_mm, 1500);
  assert.equal(components[0].size_dn_nps, "DN200");
});

test("F10: reduksjon får ytterdiameteren til største ende i STEP", () => {
  const step = buildStepFileSolid(toCad([{ id: "1", component: "Reducer", size_dn_nps: "DN200xDN100", start_x: 0, start_y: 0, start_z: 0, end_x: 178, end_y: 0, end_z: 0 }]));
  const radii = [...step.matchAll(/CYLINDRICAL_SURFACE\([^)]*,([\d.]+)\)/g)].map((m) => Number(m[1]));
  assert.deepEqual(radii, [109.55]);
});

test("F9: opp i modellen er opp i visningen, og data er uendret", () => {
  const c = { id: "1", component: "Pipe", start_x: 1, start_y: 2, start_z: 0, end_x: 1, end_y: 2, end_z: 900 };
  const [v] = toView([c]);
  assert.equal(v.end_y - v.start_y, 900);
  assert.equal(v.start_z, -2);
  assert.equal(c.end_z, 900);
});
