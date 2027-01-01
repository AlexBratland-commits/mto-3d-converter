import test from "node:test";
import assert from "node:assert/strict";

/* [FASE 6-FIKS] 6w og 6z: to faner er to utgaver av modulen med samme lagring. */
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const tab = (n) => import(`../src/services/projectStore.js?fane=${n}`);

test("6w: to faner med hvert sitt prosjekt blander ikke data", async () => {
  const [a, b] = [await tab(1), await tab(2)];
  const pa = a.createProject("A"), pb = b.createProject("B");
  a.saveProjectData("mtoComponents", [{ component: "Pipe" }]);
  b.saveProjectData("mtoComponents", [{ component: "Valve" }]);
  assert.deepEqual([a.getProject(pa.id).data.mtoComponents[0].component, a.getProject(pb.id).data.mtoComponents[0].component], ["Pipe", "Valve"]);
});

test("6w: samme prosjekt i to faner overskriver ikke, og slettet prosjekt gjenoppstår ikke", async () => {
  const [a, b] = [await tab(3), await tab(4)];
  const p = a.createProject("Felles");
  a.saveProjectData("mtoComponents", []);
  b.setActiveProject(p.id);
  b.saveProjectData("mtoComponents", []); // å åpne det er ikke en endring
  a.saveProjectData("mtoComponents", [{ component: "Pipe" }]);
  assert.throws(() => b.saveProjectData("mtoComponents", [{ component: "Valve" }]), { name: "ProjectConflict" });
  assert.equal(a.getProject(p.id).data.mtoComponents[0].component, "Pipe");
  b.deleteProject(p.id);
  assert.throws(() => a.saveProjectSetting("model", "x"), /slettet/);
  assert.equal(a.getProject(p.id), null);
});

test("6z: prosjektfil med feil type avvises", async () => {
  const s = await tab(5), old = console.error, good = { name: "P", data: { mtoComponents: [{ component: "Pipe", quantity: 1 }], diagnostics: { lomIssues: [], topologyWarnings: [] } } };
  console.error = () => {};
  const bad = [
    { data: { mtoComponents: "nei" } }, { data: { mtoComponents: [null] } }, { data: { aiComponents: [{ component: 7 }] } }, { data: { aiComponents: [{ component: "Pipe", tag: { a: 1 } }] } },
    { data: { diagnostics: { lomIssues: {} } } }, { data: { diagnostics: { topologyWarnings: [{}] } } }, { data: { mtoComponents: [{ component: "Pipe", _reviewReasons: "x" }] } }, { name: {}, data: {} },
  ];
  try {
    bad.forEach((x) => assert.equal(s.importProject(JSON.stringify(x)), null, JSON.stringify(x)));
    assert.equal(s.importProject(JSON.stringify(good)).name, "P (import)");
  } finally { console.error = old; }
});
