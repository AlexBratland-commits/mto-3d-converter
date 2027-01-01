/* ================================================================
   projectStore.js — localStorage-based project persistence
   ================================================================ */

import { currentModel } from "./models.js"; // [FASE 9-FIKS]
import { loadWords, mergeWords, wordsFor } from "./dictionary.js";

const PROJECTS_KEY = "mto3d_projects";
const PROJECT_PREFIX = "mto3d_proj_";
const ACTIVE_KEY = "mto3d_active_project";

/* [FASE 6-FIKS] 6w: Aktivt prosjekt gjelder bare denne fanen. `rev` byttes ved hver lagring, så fanen ser
   om prosjektet er endret et annet sted siden den leste det. */
let active = { id: null, rev: undefined };

export class ProjectConflict extends Error {
  constructor(deleted) {
    super(deleted ? "Prosjektet er slettet i en annen fane." : "Prosjektet er endret i en annen fane.");
    this.name = "ProjectConflict";
  }
}

/* ── Helpers ────────────────────────────────────────────────────── */

function _genId() {
  return "proj_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function _read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch (e) {
    return null;
  }
}

function _write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function _save(id, project) {
  project.rev = Math.random().toString(36).slice(2);
  _write(PROJECT_PREFIX + id, project);
  if (active.id === id) active.rev = project.rev;
}

function _now() {
  return new Date().toISOString();
}

function _defaultSettings() {
  return {
    asmeOn: true,
    showDimensions: false,
    model: currentModel(localStorage.getItem("mto3d_model")),
    orientation: localStorage.getItem("mto3d_orientation") || "elevation",
    customStandards: localStorage.getItem("mto3d_custom_standards") || "",
  };
}

function _defaultData() {
  return {
    mtoComponents: null,
    aiComponents: null,
    pcfComponents: null,
    diffA: null,
    diffB: null,
    diagnostics: null,
    pages: null, // [FASE 3-FIKS] sidedata: prosessdata, markeringer, måltall
  };
}

/* ── Core API ───────────────────────────────────────────────────── */

export function createProject(name) {
  const id = _genId();
  const project = {
    id,
    name: name || "Nytt prosjekt",
    createdAt: _now(),
    updatedAt: _now(),
    settings: _defaultSettings(),
    data: _defaultData(),
  };

  _save(id, project);

  const list = _read(PROJECTS_KEY) || [];
  list.push({ id, name: project.name, updatedAt: project.updatedAt });
  _write(PROJECTS_KEY, list);

  setActiveProject(id);
  return project;
}

export function deleteProject(id) {
  localStorage.removeItem(PROJECT_PREFIX + id);

  let list = _read(PROJECTS_KEY) || [];
  list = list.filter(p => p.id !== id);
  _write(PROJECTS_KEY, list);

  if (active.id === id) clearActiveProject();

  return true;
}

export function updateProject(id, patch) {
  const project = getProject(id);
  if (active.id === id && (!project || project.rev !== active.rev)) throw new ProjectConflict(!project);
  if (!project) return null;
  const before = JSON.stringify(project);

  if (patch.settings) {
    project.settings = { ...project.settings, ...patch.settings };
  }
  if (patch.data) {
    project.data = { ...project.data, ...patch.data };
  }
  
  Object.keys(patch).forEach(k => {
    if (k !== "settings" && k !== "data") project[k] = patch[k];
  });

  if (JSON.stringify(project) === before) return project; // å åpne et prosjekt er ikke en endring
  project.updatedAt = _now();
  _save(id, project);

  let list = _read(PROJECTS_KEY) || [];
  const entry = list.find(p => p.id === id);
  if (entry) {
    entry.name = project.name;
    entry.updatedAt = project.updatedAt;
    _write(PROJECTS_KEY, list);
  }

  return project;
}

export function getProject(id) {
  if (!id) return null;
  return _read(PROJECT_PREFIX + id);
}

export function listProjects() {
  return (_read(PROJECTS_KEY) || [])
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function setActiveProject(id) {
  active = { id, rev: getProject(id)?.rev };
  return true;
}

export function getActiveProject() {
  return active.id ? getProject(active.id) : null;
}

export function getActiveProjectId() {
  return active.id;
}

export function clearActiveProject() {
  active = { id: null, rev: undefined };
  localStorage.removeItem(ACTIVE_KEY); // fra før prosjektet fulgte fanen
  return true;
}

/* ── Convenience: save data field ────────────────────────────────── */

export function saveProjectData(field, value) {
  const id = getActiveProjectId();
  if (!id) return null;
  return updateProject(id, { data: { [field]: value } });
}

export function saveProjectSetting(key, value) {
  const id = getActiveProjectId();
  if (!id) return null;
  return updateProject(id, { settings: { [key]: value } });
}

/* ── Import/Export for backup ────────────────────────────────────── */

export function exportProject(id) {
  const project = getProject(id);
  if (!project) return null;
  const words = wordsFor(loadWords(), project.settings?.company || ""); // [FASE 7-FIKS] 7d
  return JSON.stringify({ mto3d_project_export: project, ...(words.length ? { words } : {}) }, null, 2);
}

// [FASE 6-FIKS] 6z: felt som vises eller regnes på må ha riktig type, ellers stopper siden etter importen.
const TEXT_FIELDS = ["component", "size_dn_nps", "schedule", "direction", "material", "rating", "description", "bend_type", "sub_type", "source_page", "source_page_label"];
const PLAIN_FIELDS = ["id", "item_no", "connects_from", "tag", "quantity", "length_mm", "wall_mm", "start_x", "start_y", "start_z", "end_x", "end_y", "end_z", "insulation_thickness_mm"];
function validBackup({ name, settings, data }) {
  const empty = (v) => v === null || v === undefined, object = (v) => typeof v === "object" && !Array.isArray(v) && v !== null;
  const row = (r) => object(r) && TEXT_FIELDS.every((k) => empty(r[k]) || typeof r[k] === "string") && PLAIN_FIELDS.every((k) => empty(r[k]) || typeof r[k] !== "object")
    && (empty(r._reviewReasons) || (Array.isArray(r._reviewReasons) && r._reviewReasons.every((t) => typeof t === "string")));
  const rows = (v) => empty(v) || (Array.isArray(v) && v.every(row));
  const d = data.diagnostics, texts = (v) => empty(v) || (Array.isArray(v) && v.every((t) => typeof t === "string")), objects = (v) => empty(v) || (Array.isArray(v) && v.every(object));
  return (empty(name) || typeof name === "string") && (empty(settings) || (object(settings) && (empty(settings.company) || typeof settings.company === "string")))
    && ["mtoComponents", "aiComponents", "pcfComponents", "diffA", "diffB"].every((k) => rows(data[k]))
    && (empty(data.pages) || (Array.isArray(data.pages) && data.pages.every((p) => object(p) && typeof p.key === "string")))
    && (empty(d) || (object(d) && ["topologyWarnings", "ruleWarnings", "drawingNotes", "pipeIssues", "info"].every((k) => texts(d[k])) && ["lomIssues", "extraIssues", "continuityIssues"].every((k) => objects(d[k])) && rows(d.resultLom)));
}

export function importProject(jsonString) {
  let source, words;
  try {
    const parsed = JSON.parse(jsonString);
    words = parsed?.words;
    source = parsed?.mto3d_project_export || parsed;
  } catch (e) {
    console.error("Import failed:", e);
    return null;
  }

  // [FASE 2b-fix] Avvis alt som ikke er en prosjekt-backup (f.eks. MTO_Export.json-arrayet)
  // i stedet for å opprette et tomt prosjektskall uten data.
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!isObject(source) || !isObject(source.data)) {
    console.error("Import failed: filen er ikke en prosjekt-backup.");
    return null;
  }

  if (!validBackup(source)) {
    console.error("Import failed: filen har felt med feil type.");
    return null;
  }

  // [FASE 7-FIKS] 7d: ordene først, ellers mister radene typen når prosjektet vises.
  const { kept } = mergeWords(words);

  const id = _genId();
  const project = {
    id,
    name: (source.name || "Importert prosjekt") + " (import)",
    createdAt: source.createdAt || _now(),
    updatedAt: _now(),
    settings: { ..._defaultSettings(), ...(source.settings || {}) },
    data: { ..._defaultData(), ...source.data },
  };

  // [FASE 2b-fix] Skrivefeil (f.eks. full localStorage-kvote) kastes videre til kalleren,
  // som viser den faktiske feilen i stedet for «ugyldig fil».
  _save(id, project);

  const list = _read(PROJECTS_KEY) || [];
  list.push({ id, name: project.name, updatedAt: project.updatedAt });
  _write(PROJECTS_KEY, list);

  setActiveProject(id);
  return { ...project, _wordsKept: kept };
}

/* ── Storage info ────────────────────────────────────────────────── */

export function getProjectStorageStats() {
  const list = listProjects();
  let totalBytes = 0;
  list.forEach(p => {
    const raw = localStorage.getItem(PROJECT_PREFIX + p.id);
    if (raw) totalBytes += raw.length * 2;
  });
  return {
    projectCount: list.length,
    estimatedBytes: totalBytes,
    estimatedKB: Math.round(totalBytes / 1024),
  };
}