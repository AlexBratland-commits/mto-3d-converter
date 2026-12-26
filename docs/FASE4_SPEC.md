# Fase 4 – 3D-rute lest direkte fra strekene i PDF-en

Status: spesifikasjon med fasit skrevet FØR implementering. Fasiten er regnet for hånd
fra målene på to lokale kundetegninger (A og B, samme som i fase 3). Kundetegninger ligger IKKE i repoet.

## Hvorfor
Listen sier hva som inngår, men ikke retning og rekkefølge. Ruten kom før bare fra AI.
I ISOGEN-PDF-er er røret tegnet med egen strektykkelse, og hver mållinje har hjelpelinjer
som peker på et eksakt punkt på røret. Da kan ruten beregnes uten AI.

## 4a – Lesing (`services/pdfVectors.js`, `services/isoRoute.js`)
- Rør = tykkeste heltrukne strek i tegneflaten. Løp = streker på samme isometriske akse.
- Retning fra nordpilen. Hjørner = skjæring mellom løp.
- Mål kobles til rørpunkter via hjelpelinjene, og tekst til deler via pilene.
- E, N og EL løses hver for seg. Koordinater på tegningen er ankere.

## 4b – Kontroll
- Motstridende mål: det ene målet som gjør resten konsistent når det fjernes, utelates
  og FLAGGES. Finnes det ikke ett entydig, forblir punktene ukjente.
- Koordinater som ikke er brukt som anker, brukes som uavhengig sluttkontroll.
- Sum rørlengde kontrolleres mot MTO.
- Skrå rør, manglende nordpil eller uløst hjørne → ruten avvises med forklaring. AI er
  fortsatt tilgjengelig som reserve.
- Lengder som ikke står på tegningen: kuttlengde fra MTO der den er entydig, ellers
  ASME-estimat med flagg. Aldri utledet av hvor langt noe er tegnet.

## 4c – Resultat
- Samme format som ISOGEN-PCF (tangentpunkter + `centre`), så STEP får ekte buer.
  Radius 1,5D brukes bare når MTO-en sier «LR». Ellers forblir bendet et punkt, med flagg.
- `_lengthSource: 'drawing'` for lengder beregnet fra tegningens mål.
- «Bygg 3D» bruker dette automatisk når det går, uten nøkkel og AI-kall.

## Frosne filer og funksjoner
Som før. `buildRouteFromGraph` og placere-funksjoner endres ikke.

## PASS-kriterier
Fasittallene for A og B er regnet for hånd før koding og oppbevares lokalt, fordi repoet er
offentlig.

| Test | Krav |
|------|------|
| A: 4 hjørner i hovedløpet, 2 i grenen, avgrening, ventilsenter, topp | innen 2 mm |
| B: 3 hjørner og avgrening | innen 2 mm |
| A og B: koordinat som ikke er brukt i beregningen | innen 5 mm |
| A: ett motstridende mål på tegningen | flagges og brukes ikke |
| A og B: sum rør mot MTO | innen 0,5 % |
| STEP fra A og B: gyldige solider i CAD-kjerne | alle |
| Tegning uten nordpil eller med skrå rør | avvises, ingen gjettet rute |
| Eksisterende tester, `npm run build` | grønne |

Toleranse hjørner: 2 mm.

## Funn under testing
- Bend på skrånende løp er kappet til 89,43°. Avstand hjørne–sveis er da R·tan(v/2) = 302 mm, ikke
  305. Tegningen har samme tall. Rørene blir da jevnt 4 mm lengre enn kuttlengden (to rotåpninger).
- Overgang bruker standard bygglengde etter ASME B16.9 (152 mm for 8"), med flagg. Tabellen
  `ASME_LENGTHS.Reducer` i geometryEngine.js har 178 for DN200. Den er ikke endret.

## Kjente begrensninger
- Små avgreininger som bare er tegnet med symboler (ingen rørstrek) plasseres ikke. De listes under
  «Mangler i modellen».
- Høyden på en olet er et anslag, med flagg. Nabodelen får resten og flagges også.
- Tegninger der teksten er tegnet som streker (ikke tekstlag) avvises.
- Skrå rør avvises.
- Testet på fire ekte tegninger (A–D) fra samme leverandør.

## Tillegg etter tegning C og D
Fasit for C og D er regnet for hånd fra koordinatene. Krav: som for A og B, og A og B uendret.
- T-rør: senter i avgreiningen, like lange gjennomløpsender. Uten mål brukes ASME B16.9, med flagg.
- Piler som er brutt der de krysser andre streker, følges videre i samme retning.
- «MM» på en ventil går til enden av ventilen, ikke til flensen.
- Pakningsåpning uten mål får samme verdi som de målsatte på samme tegning, og nabodelen flagges.
- LR-radius for DN15–DN40 ligger i isoRoute.js. Tabellen i geometryEngine.js er ikke endret.

## Tillegg etter ti nye tegninger (E–N)
Krav: rør, bend, ventilsentre og topp på tidligere godkjente tegninger er uendret.
- T-rør kan være tegnet inntil 70 pt langt, men aldri på et stykke som har rørposisjon.
  PASS: ingen «mangler mål» på hovedløpet når tegningen har alle målene.
- Avgreining uten rørstrek (olet med flens og ventiler): egen linje fra hovedrøret til koordinaten på
  enden. Brukes bare når linjen følger en akse, og oleten peker på den. Ellers som før.
  PASS: enden av grenen stemmer med koordinaten, ventilene får målsatt lengde.
- Sum rør: toleransen er den største av 0,5 % og 4 mm per rørstykke (rotåpning, som målene inkluderer).
- Ikke støttet: tegning helt uten rørstrek (bare flenser og overgang). Den avvises med forklaring.
