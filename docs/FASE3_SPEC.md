# Fase 3 – Innlesing, enhetsliste og nytt grensesnitt

Status: spesifikasjon skrevet FØR implementering (jf. CLAUDE.md).
Kundetegninger ligger IKKE i repoet. Forventede tall under er talt manuelt på
fire lokale kunde-PDF-er (A–D) før koden ble skrevet.

## Funn som begrunner fasen

| # | Funn | Konsekvens |
|---|------|------------|
| F1 | PDF ble alltid rendret til 2200 px bredde: A3 ≈ 133 DPI, A1 ≈ 66 DPI | Måltall var fysisk uleselige uansett modell |
| F2 | Tekstlaget i PDF-en ble aldri brukt | AI fikk lese tekst som allerede fantes eksakt |
| F3 | `safeParseJSON` beholdt kun første `[`…`]` | `reference_point` gikk alltid tapt; Pass 4 fikk alltid `undefined` og har aldri virket |
| F4 | P&ID/Heat Trace på ÉN side avbrøt hele filen | Kundens samle-PDF-er (P&ID + iso) kunne ikke analyseres |
| F5 | Tommestørrelser (`8"`) ble tolket som DN 8 | Feil ytterdiameter i 3D |
| F6 | `DN200xDN100` ga 25 mm radius i STEP | Feil diameter i Inventor for reduksjoner/olets |
| F7 | Tabellen viste «40» når schedule manglet | Fallback-verdi, brudd på arkitekturprinsippet |
| F8 | PCF-importen leste bare en egen `/PI x,y,z`-dialekt, ikke ISOGENs `PIPE` / `END-POINT` | Kundens PCF-filer ga null komponenter |
| F10 | STEP-skriveren gir reduksjoner 1,2 × OD | DN200 ble Ø263 i Inventor, ikke Ø219 |
| F9 | 3D-visningen har Y opp, modellen har Z opp | Stigerør ble vist liggende |

## 3a – Deterministisk innlesing (ingen AI)
- `services/pdfTextLayer.js`: tekstlag + annotasjoner → MTO, tittelfelt,
  måltall, koordinater, kundemarkeringer. Manglende felt = `null`, aldri gjettet.
- Rørlengde fra Qty-kolonnen kontrolleres uavhengig mot vekt (OD, godstykkelse).
- Hver side klassifiseres for seg; brukeren velger sider.

## 3b – AI-innlesing der tekstlag mangler
- Rendering i utsnitt (MTO-kolonne, tegneflate, tittelfelt) med høy oppløsning.
- MTO kan leses to ganger uavhengig; avvikende felt FLAGGES (ikke flertallsgjettes).
- Måltall fra tekstlag er fasit: AI-lengde som ikke finnes på tegningen flagges.
- F3, F5 rettes. Pass 4 begrenses til antallet MTO-en faktisk mangler.

## 3c – Enheter
- Én enhet per ventil, flens og støtte, med prosessdata fra tittelfeltet.
- Flere isolasjonsklasser på arket → klasse `null` + flagg med kandidatene.
- Excel med arkene Enheter, MTO, Prosessdata.

## 3d – Grensesnitt
- Nytt skall med fast navigasjon. Frosne komponenter endres KUN via CSS/tema.

## 3e – Ekte ISOGEN-PCF
- `services/isogenPcf.js`. `parsePCF` velger format; gammel dialekt er uendret.
- Enheter leses fra `UNITS-*`. Mangler koordinatenhet, avvises filen (ikke gjett mm).
- Kobling mellom deler avgjøres KUN av sammenfallende punkter (1 mm), ikke av rekkefølge.
- Bend beholder ekte tangentpunkter og senter. Vinkel beregnes fra geometrien og
  kontrolleres mot `ANGLE`. `length_mm` er fortsatt `null` (0 mm aksialt).
  Skjæringspunktkonvensjonen gjelder uendret for AI-ruter og gammel dialekt.
- Buer og avgreininger deles i rette segmenter FØR STEP/visning (`services/cadSegments.js`),
  siden begge mottakerne er frosne og ellers antar 90° / LR-radius.
- Ventiler, flenser og støtter i PCF-en blir MTO-rader og enheter.
- F10 løses i samme lag: reduksjoner får OD for største ende.
- F9 løses ved at App.jsx roterer kopien som sendes til visningen. Data og STEP er uendret.

## Frosne filer (ikke rørt)
Viewer3D.jsx, PipeComponent.jsx, stepExport.js, PCFEksport.jsx, ResultsPanel.jsx.
`buildRouteFromGraph` og placere-funksjonene er heller ikke endret.
F6 løses ved at App.jsx sender primær-DN til STEP-eksporten.

## PASS-kriterier
| Test | Forventet |
|------|-----------|
| A side 2: MTO-rader / rør 8" / rør 2" | 29 / 6061 mm / 588 mm |
| B side 4: MTO-rader / rør 8" | 24 / 1193 mm |
| A og B: alle rørrader består vektkontroll | ja |
| C (18 sider): kundemerkede enheter | 32 |
| D (11 sider): kundemerkede enheter | 19 |
| A side 2: måltall inneholder 882, 1110, 1366, 1624, 2424, 2877 | ja |
| `safeParseJSON` bevarer `reference_point` og `components` | ja |
| `8"x4"` → `DN200xDN100`; `1.1/2"` → `DN40`; `M33x280` uendret | ja |
| PCF, syntetisk: rør 1000 + 45°-bend R305 + rør: vinkel, buens radius | 45°, 305 mm ± 0,1 |
| PCF i tommer (`UNITS-BORE INCH`, 8 / 0.75) | DN200 / DN20 |
| PCF: tee med gren, olet midt på rør, pakning mellom flenser | én sammenhengende rute, 0 brudd |
| `testdata/gammel-dialekt.pcf` gir samme resultat som før | ja |
| STEP fra PCF åpnes i CAD-kjerne; alle solider gyldige, OD 219,1 | ja |
| `npm test` og `npm run build` | grønn |
