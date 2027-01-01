# Grunnlag for uavhengig revisjon

Kontrollørene endrer ikke kode. De undersøker samme commit og ser ikke hverandres funn.

## Slik henger appen sammen
Alt kjører i nettleseren. AI kalles via OpenRouter med brukerens egen nøkkel. AI leser, koden regner, og usikkerhet flagges.

| Steg | Filer i `frontend/src/services` |
|---|---|
| Tekst og streker fra PDF, uten AI | `pdfTextLayer.js`, `pdfVectors.js`, `isoRoute.js` |
| Materialliste med AI, og kontroll mot OCR | `mtoReader.js`, `ocr.js`, `ocrCheck.js`, `rowChecks.js` |
| Hvor på arket tegningen og listen står | `sheetLayout.js`, `drawingRaster.js` |
| Rute med AI | `aiPrompts.js`, `aiClient.js`, `analysis.js` |
| Plassering av deler | `geometryEngine.js`, `routePlacement.js`, `marks.js` |
| Kontroll og rettelser | `closure.js`, `cutCheck.js`, `flanges.js`, `gaskets.js` |
| Modellen mot listen, og det som vises før nedlasting | `modelCheck.js` |
| Retting av rader for hånd | `routePlacement.js` (`applyLengthEdits`), `rowEdits.js` |
| Prosjekter og faner | `projectStore.js` |
| Ordbok per kunde | `dictionary.js` |
| Standardmål | `fittings.js` (B16.9), `flangeStandard.js` (B16.5) |
| PCF inn og ut | `pcfImport.js`, `isogenPcf.js`, `pcfData.js`, `pcfExport.js` |
| STEP ut | `cadSegments.js`, `stepSolids.js` |

Kravene står i `CLAUDE.md` og `docs/FASE3_SPEC.md` til `docs/FASE5_SPEC.md`. `backend/` brukes ikke av appen.

## Se særlig på
1. Rettelser som gjøres automatisk i `closure.js` og `flanges.js`: kan en løsning gå opp og likevel være feil?
2. Steder der standardmål brukes når målet mangler. Blir det alltid flagget?
3. Om en del kan bli borte eller få feil lengde uten varsel, både med og uten AI.
4. Om PCF og STEP alltid har samme mål som modellen.
5. Sikkerhet: innlesing av PDF, Excel og prosjektfiler, og API-nøkkelen i nettleserens lagring.

## Kjente begrensninger
- AI kan lese feil. Uten koordinater eller kapplengder på tegningen kan det passere.
- To mål som er byttet om på samme rette strekk, gir riktig sum og kan ikke oppdages ved regning. Det står i meldingen når modellen er grønn.
- Uten koordinater finnes det ingen kontroll av om nord er lest riktig. Modellen blir da aldri grønn, og det står hvorfor.
- Utsnittene utvides når det er skrå streker utenfor den vanlige tegneflaten. Ligger bare loddrette streker eller tekst der, oppdages det ikke. Da må «Hele arket» velges.
- Runde mål som 500 og 1000 kan bli merket som mulig gjetning selv om de er riktig lest.
- Uten AI plasseres ikke støtter som er merket med navn i stedet for posisjonsnummer. De meldes som manglende.
- Nipoflenser kan henge løst i PCF. Høyden på en weldolet er et anslag når den ikke er målt.
- Små blindflenser kan bli kalt brilleblind. Merkede ventiler kan telles to ganger i Enheter.
- Skillet mellom flens og rør er usikkert inntil 3 mm når sveiseåpningen ikke er oppgitt.
- Rørlengder mot listen har en toleranse på 30 mm, 8 mm per rør og noe mer ved DN20-bend, olet og flens uten lest mål. Mindre feil kan passere.
- Flens fra CL600 og oppover, eller med RTJ: høyden på tetningsflaten er ikke med i standardmålet. Det meldes på raden.
- Bend med 3D- eller 5D-radius regnes uten rette ender, og det meldes.
- To rørløp uten kjent avstand tegnes fra samme punkt, og det meldes. AI blir spurt om koblingen, koden gjetter den ikke.
- Rør og deler i STEP er massive, uten innvendig hull.
- Modellen kontrolleres mot listen den ble bygget med. Rettes listen etterpå, må modellen bygges på nytt.
- Ordboken ligger i én nettleser og deles ved å laste ned og hente filen. Den gjelder ord i materiallisten og delnavn fra AI, ikke symboler på tegningen.
- `xlsx` 0.18.5 har to kjente sårbarheter uten rettelse på npm. Fremmede filer åpnes derfor bare i en lukket bakgrunnsprosess (`excelReader.js`, fase 6n).
- PCF er ikke prøvd i kundens program, og STEP er ikke prøvd i Inventor av utviklerne.

## Tester
Kjør `npm install` og `npm test` i `frontend/`. Prøvesettet i `testdata/fasit` går fra ekte PDF til PCF og STEP mot håndregnet fasit.
Det måler appen, ikke AI-modellen. Skjermbildene har ingen faste tester.

`npm run feilprove` setter inn én oppdiktet lesefeil om gangen og teller hva som slipper gjennom uten nytt varsel. Det viser hvor hullene er, ikke hvor ofte AI leser feil.

## Slik skal funn leveres
Fil og linje, hva som går galt, inndata som viser det, forventet og faktisk svar, og alvorlighet. Skill mellom bekreftet og antatt.
Bruk bare oppdiktede tegninger. Kundetegninger skal ikke lastes opp uten kundens tillatelse.
