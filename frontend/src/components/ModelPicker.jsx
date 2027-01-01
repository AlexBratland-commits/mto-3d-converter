import { useEffect, useState } from "react";
import { fetchVisionModels } from "../services/aiClient";
import { DEFAULT_MODEL } from "../services/models";

// Brukes når OpenRouter ikke svarer. Ellers hentes lista derfra, så den ikke blir utdatert.
const FALLBACK = [
  { id: DEFAULT_MODEL, name: "GPT-6.1 Terra (standard)" }, // [FASE 9-FIKS]
  { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash" },
  { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro" },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  { id: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5" },
];

export default function ModelPicker({ value, onChange }) {
  const [models, setModels] = useState(FALLBACK);
  useEffect(() => {
    let cancelled = false;
    fetchVisionModels().then((list) => {
      if (!cancelled && list.length) setModels([FALLBACK[0], ...list.filter((m) => m.id !== DEFAULT_MODEL)]);
    });
    return () => { cancelled = true; };
  }, []);
  const listed = models.some((m) => m.id === value);
  return (
    <label className="field"><span>AI-modell</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {!listed && <option value={value}>{value}</option>}
        {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </label>
  );
}
