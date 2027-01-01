/* ================================================================
   ProjectManager.jsx — Project selection / creation / deletion UI
   ================================================================
   
   Renders a top-bar section with:
     - Current project name + stats
     - "Nytt prosjekt" button
     - Dropdown to switch between projects
     - Rename / delete options
     - Import / export for backup
   ================================================================ */

import { useState, useEffect, useRef } from "react";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  setActiveProject,
  getActiveProject,
  getActiveProjectId,
  updateProject,
  exportProject,
  importProject,
  getProjectStorageStats,
} from "../services/projectStore";

export default function ProjectManager({ onProjectChange }) {
  const [projects, setProjects] = useState([]);
  const [activeProject, setActive] = useState(null);
  const [showList, setShowList] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [stats, setStats] = useState(null);
  const listRef = useRef(null);

  /* ── Load data on mount & after changes ──────────────────────── */

  function refresh() {
    setProjects(listProjects());
    setActive(getActiveProject());
    setStats(getProjectStorageStats());
  }

  useEffect(() => { refresh(); }, []);

  // [FASE 2b-fix] Navbarens import-knapp (App.jsx) endrer lagringen utenfor denne
  // komponenten – lytt, slik at prosjektlinjen ikke viser et foreldet aktivt prosjekt.
  useEffect(() => {
    window.addEventListener("mto3d-projects-changed", refresh);
    return () => window.removeEventListener("mto3d-projects-changed", refresh);
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e) {
      if (listRef.current && !listRef.current.contains(e.target)) setShowList(false);
    }
    document.addEventListener("pointerdown", handleClick);
    return () => document.removeEventListener("pointerdown", handleClick);
  }, []);

  /* ── Handlers ──────────────────────────────────────────────────── */

  const handleCreate = () => {
    const name = newName.trim() || "Nytt prosjekt";
    let proj;
    // [FASE 6-FIKS] 6z: full lagring skal si fra, ikke stoppe siden.
    try { proj = createProject(name); } catch { alert("Prosjektet ble ikke opprettet. Nettleserens lagringsplass er full."); return; }
    setNewName("");
    setShowNewForm(false);
    refresh();
    if (onProjectChange) onProjectChange(proj, { created: true });
  };

  // [FASE 2b-fix] getProject manglet i importen → ReferenceError ETTER at aktiv id og
  // prosjektlinjen var byttet, men FØR onProjectChange → navn byttet, data aldri lastet.
  // Hent prosjektet først, og bytt aktivt prosjekt kun hvis det faktisk finnes.
  const handleSwitch = (id) => {
    const proj = getProject(id);
    setShowList(false);
    if (!proj) {
      alert("Fant ikke prosjektdata i lagringen.");
      refresh();
      return;
    }
    setActiveProject(id);
    refresh();
    if (onProjectChange) onProjectChange(proj);
  };

  const handleDelete = (id) => {
    const proj = getProject(id);
    const confirmed = window.confirm(`Slette prosjekt "${proj?.name || id}"? All data fjernes permanent.`);
    if (!confirmed) return;
    const wasActive = getActiveProjectId() === id;
    deleteProject(id);
    refresh();
    // [FASE 2b-fix] Nullstill App-state KUN når det aktive prosjektet ble slettet. Å laste
    // inn det fortsatt aktive prosjektet på nytt ville visket ut ikke-lagret state (diagnostics).
    if (wasActive && onProjectChange) onProjectChange(null);
  };

  const handleRename = () => {
    if (!activeProject) return;
    const name = renameValue.trim();
    if (!name) { setRenaming(false); return; }
    try { updateProject(activeProject.id, { name }); }
    catch (err) { alert(err.name === "ProjectConflict" ? `${err.message} Navnet ble ikke endret.` : "Navnet ble ikke lagret. Nettleserens lagringsplass er full."); }
    setRenaming(false);
    refresh();
  };

  const handleExport = () => {
    if (!activeProject) return;
    const json = exportProject(activeProject.id);
    if (!json) return;
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${activeProject.name.replace(/[^a-zA-Z0-9]/g, "_")}_backup.json`;
    a.click();
    // [FASE 2b-fix] Synkron revoke rett etter click() kan avbryte nedlastingen i enkelte nettlesere.
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    // [FASE 2b-fix] Nullstill før tidlig retur, ellers trigger samme fil aldri onChange igjen.
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const proj = importProject(text);
      if (!proj) { alert("Kunne ikke importere – ugyldig prosjektfil (forventet backup-JSON fra 💾-eksport)."); return; }
      refresh();
      if (onProjectChange) onProjectChange(proj);
      // [FASE 7-FIKS] 7d
      const kept = proj._wordsKept || [];
      alert(`Importert prosjekt: "${proj.name}"${kept.length ? `\n\nDisse ordene har en annen forklaring i din ordbok. Din er beholdt: ${kept.join(", ")}` : ""}`);
    } catch (err) {
      alert("Import-feil: " + (err.message || "Ukjent feil"));
    }
  };

  /* ── [FASE 3d] Kompakt prosjektvelger i sidemenyen ─────────────── */

  const closeForm = () => { setShowNewForm(false); setNewName(""); };

  return (
    <div className="project" ref={listRef}>
      {renaming ? (
        <input autoFocus aria-label="Nytt navn" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} onBlur={handleRename}
          onKeyDown={(e) => { if (e.key === "Enter") handleRename(); if (e.key === "Escape") setRenaming(false); }} />
      ) : (
        <button type="button" className="project-button" aria-expanded={showList} onClick={() => setShowList(!showList)}>
          <span className="project-name">{activeProject?.name || "Uten prosjekt"}</span>
          <span className="project-sub">{activeProject ? "Lagres automatisk" : "Ikke lagret"}</span>
        </button>
      )}
      {showList && (
        <div className="menu">
          {projects.length > 0 && (
            <ul>
              {projects.map((p) => (
                <li key={p.id} className={p.id === activeProject?.id ? "is-current" : ""}>
                  <button type="button" onClick={() => handleSwitch(p.id)}>{p.name}<small>{new Date(p.updatedAt).toLocaleDateString("no-NO")}</small></button>
                  <button type="button" className="menu-delete" aria-label={`Slett ${p.name}`} onClick={() => handleDelete(p.id)}>Slett</button>
                </li>
              ))}
            </ul>
          )}
          {showNewForm ? (
            <form className="menu-form" onSubmit={(e) => { e.preventDefault(); handleCreate(); setShowList(false); }}>
              <input autoFocus placeholder="Prosjektnavn" aria-label="Prosjektnavn" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") closeForm(); }} />
              <button type="submit" className="btn btn-small btn-primary">Opprett</button>
            </form>
          ) : <button type="button" className="menu-item" onClick={() => setShowNewForm(true)}>Nytt prosjekt</button>}
          {activeProject && <button type="button" className="menu-item" onClick={() => { setRenaming(true); setRenameValue(activeProject.name); setShowList(false); }}>Endre navn</button>}
          {activeProject && <button type="button" className="menu-item" onClick={handleExport}>Last ned sikkerhetskopi</button>}
          <label className="menu-item">Hent sikkerhetskopi<input type="file" accept=".json" onChange={handleImport} hidden /></label>
          {stats?.projectCount > 0 && <p className="menu-note">{stats.projectCount} prosjekter, {stats.estimatedKB} KB i denne nettleseren</p>}
        </div>
      )}
    </div>
  );
}
