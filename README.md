# MTO.flow – ISO-tegning → MTO + 3D

Konverterer rør-isometriske tegninger til strukturert MTO (materialliste)
og 3D-senterlinjemodell, med kvalitetsscore mot MTO-referansen.

## Hvordan det fungerer

1. **Tegninger:** slipp inn PDF, bilde eller PCF. Finnes teksten i PDF-en, leses
   MTO, prosessdata, mål og koordinater med én gang, uten AI.
2. **MTO:** kontroller og rett. Listen kan også importeres fra Excel/CSV.
3. **Enheter:** én rad per ventil, flens og støtte, med størrelse, temperatur,
   isolasjonsklasse og linje.
4. **3D-modell:** bygges fra PCF (eksakt) eller med AI fra tegningen. Avvik
   mot MTO og mål vises som flagg, aldri som gjetninger.
5. **Eksport:** Excel (Enheter, MTO, Prosessdata), STEP til Inventor, PCF, CSV, JSON.

## Tre inngangsveier, i prioritert rekkefølge

| Kilde | Lesing | Pålitelighet |
|-------|--------|--------------|
| PCF (ISOGEN) | Deterministisk | Eksakt geometri |
| PDF med tekstlag | Deterministisk MTO og mål, AI bare for ruten | MTO eksakt, rute må kontrolleres |
| Skann, håndskrift, strektekst | AI, valgfritt lest to ganger | Utkast, uenighet flagges |

## Kvalitetsscore

Fire tall: Komponenter / Lengder / Topologi / Retninger – alle
rekonstruerbare mot MTO-referansen. N/A = kan ikke verifiseres
(aldri 0 % som feiltolkes).

## Teknisk

- React/Vite frontend, Vercel-deploy fra main
- AI: OpenRouter, valgfri modell med bildestøtte
- Tester: `cd frontend && npm test` (kun oppdiktede data, aldri kundetegninger)
- Fase 3: se docs/FASE3_SPEC.md
- Arkitekturprinsipp og prosjektregler: se CLAUDE.md
- Måleprovenyen: _lengthSource-feltet dokumenterer hvor hver lengde
  kommer fra

## Bruk

1. Opprett prosjekt øverst til venstre
2. Slipp inn tegning eller PCF
3. Legg inn AI-nøkkel bare hvis tegningen mangler tekst, eller ruten skal bygges med AI
4. Kontroller MTO og enheter, last ned Excel
5. Bygg 3D og last ned STEP
