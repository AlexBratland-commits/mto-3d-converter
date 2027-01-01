# Fase 5 – Delene henger sammen i 3D og STEP

Bestilt av eier: «Rørene må henge fast i hverandre». Åpner én frossen fil: `PipeComponent.jsx`
(bare geometrien til rette deler, flens, reduksjon og olet). De andre frosne filene er urørt.
Koordinater, lengder og kontroller i modellen endres IKKE. Alt gjelder kopien til visning/STEP.

## Krav
- 5a Visning: hver del fyller hele lengden mellom start og slutt. Flens = hals + skive mot
  flensesiden. Reduksjon går fra stor til liten ende med naboenes diameter. Rette deler har plane ender.
- 5b Pakning: åpning på 1–10 mm mellom to koblede deler der minst én er flens eller ventil, fylles
  med en «Pakning» med rørets diameter. Lengden er åpningen i modellen, aldri et antatt mål.
- 5c Avrunding: et rør som slutter inntil 1,5 mm fra naboen, trekkes helt inntil i kopien.
- 5d Olet og T-gren tegnes med grenens størrelse, ikke hovedrørets.
- 5e Størrelse på flens uten størrelse i listen leses fra etiketten («1x3/4"ND») når den står der.
  Ellers fortsatt ukjent og flagget.

## PASS
- Alle STEP-solider i hver tegning utgjør ÉN sammenhengende gruppe (avstand ≤ 0,01 mm), alle gyldige.
- Olet DN200xDN25 har OD 33,4 i STEP.
- Koordinatene i `components` er uendret for alle godkjente tegninger.
- Ingen synlige hull i nettleseren.

## 5f Plugg ytterst på en gren
Pluggen har pil på tegningen, men ikke mål. Den settes som punkt i den frie enden av løpet, bare når
pilen treffer inntil 16 pt utenfor nøyaktig én slik ende og siste del der er en plassert flens.
`length_mm` = null, `_lengthSource` = 'marker', flagg «Lengden er ikke oppgitt på tegningen».
Ellers mangler den som før. PASS: alle andre deler uendret, og tegninger der bare pluggen manglet
får 100 % på alle fire tallene.

## 5g Buet hjørne og infokort (bestilt av eier)
- Vinkelventil: hjørnet tegnes som bue i visning og STEP. Innløp, senterlinjer og utløp er uendret.
  Buen er bare form (halve korteste ben) og er ikke et mål. PASS: ett sammenhengende legeme.
- Infokort i målmodus: klikk på delen åpner. Ny klikk på delen, klikk utenfor, ×, Esc eller «Mål AV»
  lukker. Bare ett låst kort om gangen. Støtter og plugger følger samme regel, uten fast etikett.
- Kortet på en oppdelt del viser hele delens mål, ikke målet på biten.

## 5h Isolasjon som gjennomsiktig lag (bestilt av eier)
- Tykkelsen kommer bare fra tegningens tittelfelt. Ventiler og flenser bruker enhetslistens tykkelse, så en
  markert enhet med annen klasse uten oppgitt tykkelse får null, ikke noe lag, og nevnes ved bryteren.
- Støtter får ikke lag. Uten lest tittelfelt endres ingenting.
- Laget tegnes utenpå delen i samme målestokk som røret og kan slås av og på. STEP er uendret.
- PASS: kjent tykkelse gir lag på alle rørdeler, ukjent gir null, prosenttall og STEP er som før.

## 5i «Ny»-knapp (bestilt av eier)
- Vises ved «Velg tegninger» når noe er lest inn, og er sperret mens lesing pågår. Spør før noe tømmes.
- Tømmer tegninger, MTO, enheter og 3D-modell. AI-nøkkel og innstillinger beholdes.
- Et lagret prosjekt lukkes først, så det ikke overskrives. PASS: «Avbryt» endrer ingenting, tellerne er
  borte etter «OK», neste PDF viser bare egne sider, og det lagrede prosjektet kan åpnes igjen med alt i.

## 5j Skjult pakning og avgreining på ventil (bestilt av eier)
- Pakning: en ventil mellom to flenser med samme størrelse har målt åpning (1–10 mm) på bare én side.
  Materiallisten har minst to pakninger på én rad i den størrelsen, og flensene er like lange (±1,5 mm),
  begge målt. Da ligger den andre pakningen i ventillengden: ventilen kortes med samme åpning og flagges.
  Er ett av kravene ikke oppfylt, endres ingenting.
- Avgreining: en ventil med to størrelser, der den minste er høyst halvparten, har en avgreining. Den flagges
  i 3D-tabellen og i Enheter. Sikkerhetsventiler (innløp x utløp) unntas. Ingenting tegnes.
- PASS: alle andre deler og endepunkter er uendret, prosenttallene er som før.

## 5k Kundens markeringer på skannede ark
- «VLV- 99-X» og «VLV-99-X» er samme tag og blir én enhet, også på tvers av P&ID og isometri.
- Flere tagger i samme boks gir én enhet hver.
- «Insulation class change to PG» betyr klasse PG. Står det «verify» i boksen, flagges enheten.
- PASS: ingen doble enheter, klassen er «PG», og arkene med tekstlag gir samme enheter som før.

## 5l Skannede PDF-er ble blanke
- pdf.js trenger sine wasm-dekodere (JBIG2/CCITT, JPEG2000). De serveres fra egen app på /pdfjs/, i samme
  versjon som biblioteket, og brukes av alle som åpner PDF.
- Sperre: har utsnittene nesten ikke blekk, sendes de ikke til AI. Brukeren får beskjed.
- PASS: skannede ark vises i forhåndsvisning og i utsnittene til AI, også i ferdig bygget app.
  Ark med tekstlag gir samme resultat som før. En blank side gir feilmelding og ingen AI-kall.
- Rørlengde i antallskolonnen: et rør med helt antall på 50 eller mer er en lengde i mm (total for raden), ikke
  et antall. Mangler lengden, flyttes tallet dit og raden flagges. Har raden en annen lengde, flagges bare
  uenigheten. `length_ambiguous` konverteres aldri. PASS: 777 / null gir 1 stk. og 777 mm med flagg.

## 5m Kontroll av AI-lest materialliste
AI skriver av raden. Koden kontrollerer den mot seg selv, også når to lesninger er enige.
- Komponent bestemmes av samme regler som for PDF med tekst (ELB = Bend, «Pipe Support» = Support, RTJ = Gasket).
  Klemme og nav i en mekanisk kobling er ikke støtter.
- Størrelsen først i beskrivelsen er avskrift. Er størrelsesfeltet et annet, brukes avskriften og raden flagges.
- Rør: vekt og lengde gir en veggtykkelse. Tynnere enn S-5S for
  størrelsen, eller over 25 % av OD, er umulig, og raden flagges.
- Antall ulikt antall posisjonsnumre flagges når resten av listen har ett nummer per del (ikke bolter og rør).
- Tittelfeltet sendes i tre utsnitt i stedet for ett. «Enig 2/2» vises ikke lenger som godkjent.
- PASS: feilene over oppdages i test, korrekte rader får ingen flagg, ark med tekstlag er uendret.

## 5n 3D-bygging kunne bli stående
- Tidsgrensen gjelder til hele AI-svaret er mottatt, ikke bare til tjenesten begynner å svare.
- Ekstrasøket etter manglende deler er et tillegg: 45 sekunder, ingen gjentakelse. Feiler det, vises modellen likevel.
- Ekstrasøket oppgir antallet som mangler (sto som «undefined»).
- Klemme og nav modelleres ikke i AI-ruten og etterlyses derfor ikke. De står fortsatt i materiallisten.
- Bolter har ingen rørstørrelse: tallet først i boltraden er lengden og skal ikke gi OD.
- OCR er støtte og får 30 sekunder. Er den sperret eller treg, bygges modellen uten.
- PASS: et svar som starter, men aldri blir ferdig, stopper på tidsgrensen, og 3D-modellen vises.

## 5o Mål fra tegningen går foran standardmål i AI-ruten
Årsak: `placeShortOffset` bruker alltid standardlengde, også når AI har lest et mål. `buildRouteFromGraph`,
plasseringsfunksjonene og de frosne filene endres ikke. Koordinatene beregnes før, i `routePlacement.js`,
og `buildRouteFromGraph` bruker ferdige koordinater slik den allerede gjør for PCF.
- Lest lengde på ventil, flens, reduksjon m.m. brukes som den er. Runde tall godtas når måltallet er avskrevet.
- Olet og T-stykke uten mål ligger i grenpunktet og tar ingen lengde av hovedrøret.
- Flens uten eget mål ligger inni nabodelens mål (rør eller ventil i samme retning). Totalmålet beholdes.
  Rett etter et bend finnes alltid et mål fra hjørnet. Er det ikke lest, flagges flensen.
- Andre deler uten lest mål får standardlengde som før, men flagges, og modellen får ikke grønn melding.
- AI skriver av koordinatene ved endene. Koden sammenligner avstanden mellom dem med modellen. Avvik over 30 mm
  varsles med retning og størrelse. Ingenting flyttes automatisk.
- Flenssymboler som svarer til klemme og nav i materiallisten er ikke «ikke i MTO».
- Isolasjon slås opp på type og størrelse når delen mangler tag. Ulik eller ukjent tykkelse gir null, aldri linjens.
- PASS (oppdiktet rute): 700 + 400 + ventil 900 ender på 2000, gren på 700, flens inni målet, utelatt mål på 150
  oppdages av koordinatene, ventil med ukjent tykkelse vises uten isolasjon, 11 ISOGEN-ark uendret.

## 5p Bendmål, støtteplass, fall og kundens isolasjonsmerknad
- Et eget mål fra sveis til hjørne står på bendet. Koden lager et rørstykke av det foran hjørnet. Selve bendet tar
  fortsatt ingen lengde. Bare avskrevne måltall brukes.
- Støtte med eget mål fra starten av røret (`offset_mm`) deler røret i to. Totalmålet er uendret.
- `fall` («1:100») gjelder rørets egen retning. Koden regner høyden. Loddrette rør påvirkes ikke.
- «Class insul. X+HT» leses som klasse med varmekabel. Tykkelse gjettes ikke ut fra klassenavnet.
- Er det én ventiltag og én ventil uten tag på samme ark, er det samme enhet, med merknad om hvorfor.
- Lesing av materialliste bruker lav tenketid på nyere modeller (det er slik de er målt). Avviser modellen valget,
  prøves det uten.
- PASS (oppdiktet): 2010 med støtte på 1500 og bendmål 90 gir hjørne på 2100, støtte på 1500, 21 mm fall.

## 5q Store ark: ikke kutt svaret, og sjekk svaret mot seg selv
- Grensen for svarlengde heves (32 000 for listen, 40 000 for ruten) og tidsgrensen følger med. Avviser modellen
  grensen, prøves 16 000. Har kontoen for lite kreditt til hele grensen, brukes det den dekker, minst 4 000.
- Blir svaret likevel kuttet, beholdes prosessdata som er ferdig skrevet, og siste rad flagges.
- Overstrøkne rader tas ikke med. Posisjonene nevnes i en melding.
- Posisjonsnumre som mangler i rekken, eller står på flere rader, flagges på raden.
- «T EQ» og «T RED» er T-stykker, V-CHECK/V-GATE/V-BLOCK er ventiler, FIT NIP er nippel.
- Kundens flenstag «…-F48» får størrelse fra pos 48 også når raden er et nav.
- 3D: når endene ikke stemmer med koordinatene, eller mål mangler, får AI ett nytt forsøk med beskjed om HVOR
  det ikke stemmer, aldri hvor mye. Svaret brukes bare når det har færre avvik og koordinatene er de samme.
  Endrede mål flagges.
- PASS: kuttet svar beholder prosessdata, hull i rekken flagges, andre forsøk som er dårligere forkastes, 399 rader
  fra tekstlaget uendret.

## 5r Si hvor målet mangler
- Stemmer en ende ikke, mens en annen ende på samme rute stemmer, oppgis T-stykket feilen ligger etter.
- Rør uten lest mål nevnes for seg: de har null lengde i modellen, så delene etter dem står for tett.
- Ble andre gjennomgang bedre, men endene eller et rør fortsatt er feil, får AI ett siste forsøk. Aldri flere enn to.
- Lengdeprosenten legger til T-stykkenes byggemål (ASME B16.9), fordi tegningen måler tvers gjennom dem og MTO bare
  teller kuttet rør. Gjelder bare T-stykker uten egen lengde i modellen og størrelser som finnes i standarden.
- Røret som deles av en støtte, står rett etter hverandre i tabellen.
- PASS: manglende stykke etter T nr. 2 meldes der, tredje kall bare når andre hjalp, lengdeprosent 100 for et rør med
  T-stykker der alt er riktig, og uendret prosent for ruter lest direkte fra PDF eller PCF.

## 5s Ikke mist arbeid, støttenumre og blindnav, små grener
- Lastes samme fil opp igjen, beholdes AI-lest liste og prosessdata når siden ikke har egen tekst. Bruker får beskjed om det.
- Nettleseren advarer før siden lukkes når noe er lest og ikke noe prosjekt er åpent.
- Støttens nummer i kodekolonnen leses som tag. Varekoder er ikke tagger. «BL HUB» blir Blindnav, og etterlyses som nav ikke i 3D.
- Ruten kan inneholde Nipple, Plug og Hose Coupling. Et mål etter hjørnet av et bend er et eget rørstykke.
- Har bendet eget mål inn mot hjørnet, og neste del er en ventil, reduksjon eller nippel, mangler målet ut fra hjørnet: flagges.
- PASS: liste og prosessdata overlever ny opplasting i nettleseren, lukkevarsel bare uten prosjekt, tag på støtte gir én enhet
  med det nummeret, manglende mål etter bend meldes og er borte når målet er med.

## 5t T-stykker uten gren og avgreininger oppå hverandre
- Gjelder ruter lest med AI. Et T-stykke uten noe på grenen meldes med antall, og raden flagges.
- T-stykke og T-stykke, eller T-stykke og olet, på samme punkt er umulig: et mål mellom dem mangler. Det samme gjelder
  to olet-er i samme retning. Meldes og flagges. To olet-er i ulik retning er lov.
- AI får se på nytt på disse stedene. Ingenting flyttes eller legges til av koden.
- PASS: riktig rute gir ingen melding, manglende grener og sammenfallende avgreininger meldes selv om endene stemmer.

## 5u Rett en lengde i 3D-tabellen, og modellen følger med
- Endres lengden på rør, ventil, flens, reduksjon, nippel, brilleblind eller dryppring, flyttes enden av delen og alt etter
  den like mye som lengden ble endret. Resten av ruten står stille. Tom eller ugyldig lengde flytter ingenting.
- Endrer brukeren koordinater på samme rad selv, gjelder de, og koden flytter ingenting for den raden.
- Kilden på raden blir `manual`, og varsler om lengden fjernes. Kontrollen mot koordinater, T-stykker og manglende mål
  regnes på nytt etter endringen.
- PASS: ett feillest mål rettes i tabellen i nettleseren, enden flyttes, meldingen forsvinner, andre grener er uendret.

## 5v OCR som uavhengig kontroll av materiallisten
- OCR (tesseract.js) kjøres i nettleseren samtidig med AI på materiallisten. Motor og språkfil følger med appen.
- Hver AI-rad pares med en OCR-linje etter beskrivelsen, i rekkefølge. Er både antall (lengde for rør) og størrelse likt,
  merkes raden «Kontrollert». Er størrelsen lik og antallet ulikt, eller omvendt, flagges raden med begge tall.
- Er linjen utydelig eller ikke funnet, skjer ingenting: raden er verken bekreftet eller flagget.
- Under 60 % treff på arket: OCR er ikke til å stole på der. Ingen rader flagges, og brukeren får beskjed.
- En tydelig OCR-linje som ingen AI-rad passer til, meldes som mulig manglende rad.
- OCR retter aldri et tall. Endres raden etterpå, gjelder ikke merket lenger. Feiler OCR, går lesingen videre.
- PASS: riktig liste gir ingen falske flagg på tre skannede ark, feil antall/størrelse og utelatt rad oppdages, og
  kontrollen virker i nettleseren uten andre nettsider.

## 5w Lange rør, skrå rør, støtter på rekke og høyder underveis
- Et rørmål under 10 mm eller over 10 000 mm godtas når AI har skrevet av akkurat det tallet (opptil 60 000). Ellers som før.
- Skrått rør: AI skriver av målene i det skraverte feltet som `skew`, f.eks. {"N":120,"DOWN":120}. Koden regner lengde og
  retning. Passer ikke det skrevne målet med feltet (over 1 % og 5 mm), flagges røret.
- Støtte målt fra forrige støtte: `offset_from` = id-en til den. Koden legger sammen.
- Koordinater kan være delvise (bare EL ved et bend). Hver akse som er oppgitt, kontrolleres. Referansen må ha alle tre.
- «PIPE NIPPLE» er nippel. «WN. FLG», «WELD NECK FLANGE» og «BLIND FLG» gir samme navn i begge lesninger.
- Rør med null eller negativ lengde i listen flagges.
- Rettes en lengde i en modell uten lagrede koordinater, sier meldingen at modellen må bygges på nytt, i stedet for å bli stående.
- PASS: 13 500 mm beholdes, skrå rør havner riktig og gir gyldig STEP, bare-EL avslører feil høyde, 399 rader uendret.

## 5x Finn stedet feilen ligger, bendvinkler og lagreknapp
- Hvert kontrollpunkt regnes fra forrige kontrollpunkt på samme rute, akse for akse. Samme feil meldes bare én gang, med
  målene som er lest på strekket. Stemmer et punkt igjen mot utgangspunktet, meldes det ikke.
- Retningen inn i og ut av et bend må gi 45 eller 90 grader (± 5). Ellers flagges bendet. Er antall 45°-bend i modellen et
  annet enn i materiallisten («ELB 45»), meldes det.
- Støtte som henger på et rør uten eget mål, flagges: plasseringen er ukjent.
- Funnene sendes til AI i ny gjennomgang. Koden retter ingen mål og ingen retninger selv.
- «Lagre»-knapp øverst på alle sider når noe er lest og ikke lagret. Oppretter prosjekt med navnet brukeren skriver.
- PASS: én feil gir én melding, riktig modell gir ingen nye meldinger, umulig bend oppdages, knappen lagrer og listen er der
  etter ny lasting av siden.

## 5y Zoom mot musepekeren (frossen fil, godkjent av bruker)
- `Viewer3D.jsx`: kun `zoomToCursor` på OrbitControls. Ingenting annet i filen endres.
- PASS: rulling over en ende langt fra midten bringer kameraet dit, og visningen starter og nullstilles som før.

## 5z Regn ut manglende mål fra koordinatene når bare ett svar er mulig
- Gjelder bare AI-lest rute med koordinater på tegningen. Koden gjetter aldri: finnes det mer enn ett mulig svar, skjer ingenting.
- Rett strekk: mangler det lengde i én akse mellom to kontrollerte punkter, og bare ett rett rør går den veien, legges
  differansen til. Kravet er at røret sto uten mål, eller at enda et kontrollpunkt bak røret viser samme differanse.
  Aldri når en ventil, flens eller et skrått rør har utstrekning i samme akse på strekket. Bare tillegg, aldri fratrekk.
- Skrått rør: tallene beholdes, men retningene prøves mot koordinatene. Bendene i begge ender må bli 45 eller 90 grader. Endres
  bare hvis én løsning gir færrest avvik, og færre enn AI-ens lesing (ved likhet: færrest endrede sider).
- Alt som er regnet ut, har `_lengthSource: "coordinates"` eller `_computedSkew`, flagges i tabellen og meldes over modellen.
- Størrelse uten tommetegn («3x3», «3x1/2») tolkes som tommer når første tall er samme rør som delen henger på.
- PASS: manglende mål på rette strekk og feil skråretning finnes på konstruerte ruter, flertydige avvik står urørt, én feil
  høyde på tegningen flytter ingenting.

## 6a Kontroll mot kapplengder (AI-lest rute)
- Et rett strekk mellom to hjørner, minus standardmål for bend og T-stykke (ASME B16.9), skal være kapplengden i materiallisten.
- Strekk med ukjent standardmål, olet-gren eller ulest mål vurderes ikke. Ett strekk kan være inntil tre rader på rad (skjøt).
- Åpning per rør: 0–8 mm. Fast monteringstillegg (50/100/150/200 mm) brukes bare når minst to rader til da går opp.
- Kontrollen gjelder bare når minst 5 strekk kan vurderes og minst 70 % passer. Ellers sies ingenting (listen har ikke kapplengder).
- Strekk som ikke passer i noen best mulig fordeling, flagges. Strekk som passer, merkes «Kontrollert».
- Sier koordinatene hvor mye som mangler, men flere rør kan ha det, avgjør kapplengdene hvilket. Bare når nøyaktig ett rør gir
  bedre samsvar enn før. Kapplengder alene endrer aldri et mål.
- PASS: manglende mål havner på riktig rør, uklart svar endrer ingenting, liste med summerte rør gir ingen flagg.

## 6b PCF-eksport i vanlig format (frossen fil, godkjent av bruker)
- `PCFEksport.jsx`: bare eksporten byttes, til `services/pcfExport.js`. Hode med enheter, ett END-POINT per ende med rørstørrelse,
  ELBOW/TEE/OLET med CENTRE-POINT, BRANCH1-POINT og SKEY.
- Bend og T-stykker som er punkter i modellen, får standardmål, og naborørene kortes like mye. Finnes ikke målet, advares det.
- PASS: filen kan leses tilbake av appens egen ISOGEN-leser med samme ender, bendvinkler og størrelser, og alt henger sammen.

## 6c Sidetype og linjenummer
- Tittelen «P&ID - NAVN» gir sidetype P&ID når arket ikke er en isometri. Henvisninger til en P&ID gjør det ikke.
- Linjenummer leses under etiketten, ellers rett til høyre. Tekst uten tall er aldri et linjenummer. Rørklasse settes ikke fra det siste feltet da.
- PASS: P&ID-ark er ikke huket av for AI, enhetene får linjenummer, tidligere tegninger leses likt.

## 6d Små grener, nipler og flens ved ventil
- Nippel med ett posisjonsnummer og helt tall på 50 eller mer i antallskolonnen: tallet er lengden i mm, antall 1 (samme regel som rør).
- Flens uten eget mål mellom ventil og rør tar plass fra røret, aldri fra ventilen. Et mål som spenner over nippel og flens, deles mellom dem.
- Størrelser uten tommetegn tolkes også når delen foran selv manglet tommetegn.
- Prosessdata viser siden som sist ble lest med AI. Digitale filer viser første side som før.
- AI-instruksen: les hvert mål på små grener, og sett delene i rekkefølge fra hovedrøret.
- PASS: ventilen beholder lest mål i 3D, sluttpunktet er uendret, 100 i antallskolonnen gir ikke «99 mangler».

## 6e PCF som kan brukes: flenser, pakninger, koordinater og materiale
- Flens uten eget mål får lengden til like flenser på samme tegning når minst to er lest og er enige (±2 mm). Mål fra hjørnet av et bend trekkes for standardbendet. Ellers standardmål som før.
- Ventil som materiallisten sier har sveiseender (BE, BW, SW) kan ikke ha flens på seg. Slutter grenen med ett rørstykke eller en nippel, flyttes flensene til enden og flagges. Ellers flyttes ingenting.
- Flere flensskjøter i modellen enn pakninger i listen for samme størrelse varsles, og AI får se på stedet på nytt.
- Pakninger får plass bare når koordinatene viser det: samme tykkelse (1,5–5 mm) i alle retninger med skjøt, minst to skjøter, ikke flere skjøter enn listen har pakninger. Ellers utelates de.
- PCF: pakning skrives som GASKET, nippel som PIPE. Koordinatene er de ekte når tegningen har dem. Linjenummer, rørklasse, revisjon, beskrivelse, materiale og varekode hentes fra listen bare når ett svar er mulig.
- 3D-visning og tabell beholder lokale koordinater.
- PASS: sluttpunktet treffer koordinatene, PCF leses inn igjen uten løse deler, tegninger uten koordinater får ingen pakning, eldre tegninger er uendret.

## 6f Feil funnet på tre nye skannede tegninger
- Mål på feil side av et bend: flyttes bare når enden ellers ikke stemmer, nøyaktig ett rør kan flyttes, og alle koordinater da stemmer. Flagges.
- Flenslengde: regnes ut fra kapplengdene når minst to rette strekk i samme størrelse gir samme svar (±2 mm) og ikke noe annet svar passer like godt. Er det flere strekk enn to, må alle eller minst tre være enige.
- Kapplengde som bare passer med monteringstillegg (50–200 mm): ikke meldt når alle endene stemmer med koordinatene. Ellers meldt som før. En flens på en nippel er målet minus nippelens lengde i listen.
- En flens tar plass fra målet på sin egen side av flensskjøten. En blindflens ytterst ligger utenfor målet, og anslått lengde flagges.
- Pakning: tykkelsen kan stå i listen («1.5MM»). Ellers som 6e, men én uteglemt sveiseåpning (2 mm) per retning tåles når bare én tykkelse er mulig.
- Gjennomføring kan ha eget mål som en støtte. Målet kan gå til enden av røret. Uten mål er plasseringen usikker og flagges.
- Samme avvik ved flere ender er én melding. Gjennomføring og fotplate er ikke avvik mot listen. To skrivemåter av samme del er ikke uenighet.
- Viewer3D.jsx (frosset, åpnet for dette etter ønske fra bruker): bakken er matt, uten gjenskinn. Ingenting annet endres der.
- PASS: rute med 300 mm på feil side av et bend treffer koordinatene, flenser får lengden kapplengdene krever, eldre tegninger er uendret.

## 6g Feil funnet på tre nye resultater
- Regresjon fra 6f: `fall_direction` var omdøpt ved et uhell. Fall mot rørretningen skal gi stigning. Egen test.
- Overgang uten tommetegn («8x6») tolkes når røret foran er lik én av de to størrelsene.
- Flens på grenrør (NIPPO FLG) har størrelsen til grenen, både i modellen, listen og PCF.
- Spectacle blind lest som flens får riktig navn når listen mangler nøyaktig én, modellen har nøyaktig én flens for mye, og bare én er 40 mm eller tynnere.
- Ett mål over overgang og flens: flensen er målet minus standardlengden på overgangen (ASME B16.9), når verken like flenser eller kapplengder gir svar.
- Nøyaktig én flens har standardlengde, og alle ender etter den er like langt unna langs flensen: lengden regnes ut fra koordinatene og flagges. AI får likevel se etter målet først. Ellers røres ingenting.
- Støtte eller gjennomføring uten mål gir én ny gjennomgang. PCF utelater støtter uten kjent plass og sier fra. Står støtten mellom to målte rør, er den med.
- Pakning: står det siste punktet på en flens eller ventil, kan pakningen utenfor være med i koordinaten. Brukes bare når listen har nok pakninger, og alle retninger da gir samme tykkelse.
- PCF: bend får varekode fra raden med samme vinkel (45 eller 90).
- PASS: hvert punkt har test med oppdiktede tall, eldre tegninger er uendret.

## 6h STEP med ekte former (godkjent av bruker)
- Ny fil `services/stepSolids.js`. `stepExport.js` er fortsatt frosset og urørt. Appens STEP-knapp bruker den nye.
- Bend er ekte bue med standardradius, og naborørene kortes like mye (samme beregning som PCF). T-stykke er løp og gren.
- Overgang er kjegle mellom de to ytterdiametrene. Flens har skive og hals etter ASME B16.5 for størrelse og trykklasse.
- Trykklassen hentes bare fra listen, når ett svar er mulig. Uten trykklasse tegnes flensen med rørets diameter, og det varsles. Aldri et anslag.
- Støtte, gjennomføring, olet og andre deler uten lengde er merker og er ikke med i filen.
- Lokale koordinater beholdes. Ventil har rørets diameter, fordi ventilhuset ikke er målt på tegningen.
- PASS: et uavhengig CAD-bibliotek leser filen, alle legemer er lukkede og gyldige, volum og ytre mål stemmer med fasit.

## 6i Mål på feil side av bend, brilleblind, plugg og ventilflenser
- Inntil tre rør etter hverandre kan flyttes til andre siden av et bend, også ved to bend samtidig. Kravet er at alle koordinatene da stemmer, og at bare én løsning finnes. En løsning med ett bend går foran. To bend krever minst to avvik. Rekkefølgen fra hjørnet beholdes, og en sveiseåpning blir aldri liggende alene inntil bendet. Raden flagges.
- Mangler listen en flens, men har en brilleblind i samme størrelse: en umålt flens ytterst mot en annen flens er brilleblinden. Bare når nøyaktig én passer. Tykkelsen kan regnes ut fra koordinatene som for flens, høyst 40 mm.
- Ventil med sveise- eller gjengeender i listen og plugg rett etter: en umålt flens mellom dem fjernes, og ventilen flagges. En enslig flens der har ingen motflens.
- Brilleblindens tykkelse regnes ut når alle andre koordinater stemmer innen 5 mm. Svaret må være 6–40 mm og flagges.
- Nipoflange lest som olet + rør + flens: røret er nipoflangen når listen har nøyaktig én nipoflange, modellen har nøyaktig én olet for mye og én flens for lite i størrelsen, og bare én gren har dette mønsteret. Raden flagges.
- STEP: ventil mot en flens får skive etter B16.5 i den enden. Ventilhus, spindel og ratt står ikke på tegningen og tegnes ikke.
- PASS: hvert punkt har test med oppdiktede tall, flertydige tilfeller røres ikke, eldre tegninger er uendret, og ventilen er et gyldig legeme i et uavhengig CAD-bibliotek.

## 6j Støttemål, vis på tegningen og ventilmål (godkjent av bruker)
- Mangler støtter eller gjennomføringer mål etter vanlig gjennomgang, stilles ett eget spørsmål om bare dem. Svaret endrer bare mål og plass på de merkene, aldri rør. Det brukes bare når færre merker mangler plass og ingenting annet blir dårligere. Feiler kallet, beholdes modellen.
- En støtte kan stå på et bend uten mål. Bendet må være naboen til røret støtten står på.
- Modellvisningen lister radene som må kontrolleres. Klikk viser tegningen, zoomet til stedet. AI peker ut stedene i ett kall, først når brukeren klikker. Plassen merkes «omtrent», og punkter utenfor bildet forkastes. Uten svar vises hele tegningen.
- «Stemmer» tar bort merket når mennesket har kontrollert raden. Rader uten lest mål kan ikke godkjennes slik, der må målet skrives inn. Det gjelder også standardmål. Tykkelsen på en ytterste flens kan godkjennes, den flytter ingenting.
- Mål til en støtte eller gjennomføring kan skrives inn fra start eller ende av det rette strekket. Flere mål kan legges sammen med pluss. Utenfor strekket avvises det.
- Ventilmål fra datablad (husdiameter, høyde fra senter, diameter på ratt eller aktuator, retning) skrives inn av brukeren og gir en enkel omhylling i STEP. Tomt felt tegnes ikke. Høyde uten retning, eller retning langs røret, varsles.
- Et støttemål som er lengre enn røret, gir ukjent plass og ikke enden av røret.
- Deler lest direkte fra strekene i PDF-en eller fra en PCF beholder lengde og koordinater. De skal ikke plasseres på nytt med standardmål.
- PASS: hvert punkt har test med oppdiktede tall, hele løypen er kjørt i nettleseren, og STEP med ventilmål er gyldig i et uavhengig CAD-bibliotek.

## 6k Prøvesett med fasit og test av hele løypen
- `testdata/fasit`: seks oppdiktede tegninger som ekte PDF, med håndregnet fasit i `fasit.json`. Fasiten skal aldri lages av appen.
  1. Rett rør med to bend. 2. T-stykke og weldolet. 3. Lang ventil med flenser og pakninger. 4. Skrått rør og fall. 5. Støtter og gjennomføring målt fra hver sin ende. 6. Et mål mangler.
- Automatisk test: PDF-filen leses, ruten bygges, og PCF og STEP skrives. PCF leses inn igjen og kontrolleres mot fasiten. AI-svaret er en fast, riktig avlesning, så testen måler appen og ikke AI-modellen.
- Koordinaten i enden av et rør med støtte eller gjennomføring gjelder enden av hele røret, ikke det første stykket. Et riktig lest rør skal ikke gi avvik.
- `pdfjs-dist` oppdateres til en versjon uten kjent sårbarhet. `xlsx` har ingen rettelse på npm og står åpent.
- Dokumentasjonen beskriver dagens app. Revisjonsgrunnlaget ligger i `docs/REVISJON.md`.
- PASS: listen, alle punkter og lengder stemmer innen 1 mm, og kapplengder ved flens innen 3 mm. Tegning 6 gir varsel og ingen oppdiktet lengde. Kundetegningene gir samme resultat som før.

## 6l Støttemål som ble kastet eller meldt feil
- En støtte eller gjennomføring mellom to rør i samme retning, der begge målene er lest og er over 10 mm, står på et målt punkt. Den skal ikke meldes som uten mål. Gjelder bare når neste rør henger på merket.
- Et merke uten eget mål som henger på et annet merke, meldes. Det samme gjelder en gjennomføring som henger på et bend.
- Entydige svar på støttespørsmålet brukes: «1200 mm» som tekst, mål regnet fra delen rett før eller etter røret i stedet for fra et merke, begge mål når de til sammen er rørets lengde, og et kort nabostykke oppgitt som rør. Tvetydige svar brukes ikke.
- Mangler plassen fortsatt, finner AI stedet, og spørsmålet stilles én gang til med et nytt utsnitt rundt hvert merke, høyst fire. Feiler noe av dette, beholdes modellen.
- Har AI lest et tall som ikke kunne brukes, står tallet på raden, så mennesket kan plassere merket.
- Rør flyttes aldri av dette.
- PASS: hvert punkt har test med oppdiktede tall, prøvesettet og kundetegningene er uendret bortsett fra falske meldinger, og løypen er kjørt i nettleseren.
- Kjent begrensning: har AI delt et rør ved en sveis med lest mål og hengt en støtte der uten mål, blir ikke det meldt.

## 6m Ett mål mangler samtidig som mål ligger på feil side av et bend
- Finnes ingen flytting ved bend som alene får koordinatene til å stemme, prøves flytting pluss nøyaktig ett utregnet mål. Brukes bare når alle koordinater da stemmer og bare én løsning finnes. Alt flagges.
- Starter strekket med en sveiseåpning (5 mm eller mindre) rett etter et T-stykke, og det som mangler er T-stykkets eget mål fra ASME B16.9 (innen 3 mm), settes målet inn mellom T-stykket og åpningen.
- Er det ukjent hvor på strekket det utregnede målet hører til, meldes støtter og gjennomføringer på strekket som usikre.
- PASS: oppdiktet rute med to flyttinger og manglende T-mål blir riktig, tvetydig rute røres ikke, prøvesettet og kundetegningene er uendret.

## 6n Excel-filer leses isolert
- Excel- og CSV-filer åpnes i en egen bakgrunnsprosess (Web Worker) som stenges etter hver fil. Bare rader med verdier kommer tilbake til appen.
- Prosessen stoppes etter 20 sekunder. Filer over 20 MB avvises. Begge deler gir en norsk melding.
- Ingen kode i siden selv åpner filer med `xlsx`. Der brukes pakken bare til å lage filer.
- `npm audit` melder fortsatt fra om pakken. Isoleringen gjelder skaden en ondsinnet fil kan gjøre.
- PASS: eksport og import gir samme rader i nettleseren, en fil som henger stoppes, og en fil som forsøker å endre felles objekter påvirker ikke siden.

## 6o Stille feil skal fram
- Et strekk som bare passer med monteringstillegg, er uten melding bare når hvert rør på det ligger mellom to punkter med koordinater i rørets retning. At andre ender stemmer, er ikke nok.
- Er alle strekk i en størrelse kontrollert og passer, men en kapplengde i samme størrelse ikke kan brukes av noe strekk, mangler et rør i modellen. Det meldes med størrelse og lengde. Kan ett strekk i størrelsen ikke kontrolleres, eller har listen en støttefot (trunnion, base plate, sko) i størrelsen, sies ingenting.
- Begge deler sendes også med når AI ser på nytt. Kapplengder endrer fortsatt aldri et mål.
- Et rundt tall AI har skrevet av fra tegningen, og som står på et strekk der kapplengden passer, skal ikke meldes som mulig gjettet.
- PASS: måleprøven med én AI-feil om gangen gir færre stille feil, riktige ruter får ingen nye meldinger, og kundetegningene er uendret.

## 6p Appen tåler at den oppdateres mens den er åpen
- 3D-visningen og zip-pakken hentes i bakgrunnen når siden er åpnet, så en ny utlegging ikke fjerner filer som trengs senere.
- Kan 3D-visningen likevel ikke åpnes, vises en forklaring med knapp for å laste siden på nytt. Tabell, meldinger og nedlasting virker fortsatt.
- En uventet feil ellers i appen gir samme type forklaring, aldri tom skjerm.
- PASS: i produksjonsbygget, der 3D-filen gir 404, vises forklaringen, tabellen står og prosjektet er lagret. Forsvinner filen etter at siden er åpnet, virker 3D-visningen som før.

## 6q Støttespørsmålet stiller det AI kan se
- AI oppgir tallet (`mm`), delen i den andre enden av målelinjen (`from`) og rekkefølgen langs røret (`order`). Koden avgjør om målet går fra starten eller slutten av røret.
- `from` kan være nabodelen foran eller bak røret, røret selv bare når det er entydig, starten av ruten, eller et annet merke. Korte stykker (5 mm eller mindre) regnes som en del av enden.
- Er målet tatt fra et annet merke, fortsetter det videre bort fra enden det merket er målt fra. Er det i strid med oppgitt rekkefølge, eller havner merket utenfor røret, plasseres det ikke.
- De gamle feltene brukes fortsatt når AI svarer med dem. Brukes ikke svaret, viser raden både tallet og hvor AI mener det er målt fra.
- Nipoflange lest som olet, rør og flens kjennes også igjen når røret er koblet til oletten uten grenmerke.
- PASS: alle entydige svarformer gir samme plass, tvetydige gir ingen plass, og prøvesettet og kundetegningene er uendret.

# Rettelser etter de tre uavhengige kontrollene (6r–6z)
Felles krav: hvert gjenskapt tilfelle får en test med oppdiktede tall som feiler på `ee66be9`. Prøvesettet i `testdata/fasit` skal gi samme punkter, lengder og varsler som før.
Frosne filer som åpnes her: `PCFEksport.jsx` (varsler, bekreftelse, dødt importfelt ut) og `ResultsPanel.jsx` (bare teksten «ASME Standard validert»). `Viewer3D.jsx`, `PipeComponent.jsx` og `stepExport.js` røres ikke.

## 6r Grønt betyr kontrollert
- Nytt: `modelCheck.js`. Samme kontroll brukes etter bygging, etter PCF-import og etter hver retting i tabellen.
- Deler telles begge veier per type og størrelse. Flere i modellen enn i listen er et avvik.
- Rør sammenlignes per størrelse med kappet lengde (bend og T-stykke trukket fra). Toleranse: 30 mm + 8 mm per rør, og mer der standarden ikke er entydig (DN20-bend, olet uten høyde). Kan en størrelse ikke regnes ut, står det at den ikke er kontrollert.
- Hull og deler som ikke henger på noe, regnes fra koordinatene hver gang.
- Status: `safe` bare når listen finnes, alt er sammenlignet, ingenting avviker og ingen rad er åpen. Uten liste: `unchecked`, med egen tekst.
- PASS: DN80 1800 mot DN100 613, 4 flenser mot 2, og slettet overgang gir avvik. Riktig modell gir `safe`.

## 6s Retting i tabellen følger modellen
- Ny rad får egen id, kobling og blank lengde. Skrevet lengde gir koordinater. Uten lengde flagges raden.
- Endret lengde regnes fra lengden delen faktisk har i modellen. Endret retning eller koordinat flytter det som henger på. Flens som tar plass fra røret ved siden av, flytter bare skillet mellom dem.
- Støtte plassert for hånd beholder avstanden den ble målt med.
- PASS: 750 → 750 i PCF. «8x6» rettet til 152 → 152. Støtte 500 fra start står på 500 når røret blir 500 lengre.

## 6t Bend og standardmål
- To bend med for kort avstand, og rør kortere enn bendet, skal tegnes i STEP uten hull. Enden flyttes aldri forbi naboen.
- Ventil eller annen målt del som kortes av et bend, meldes med begge tall. Alle slike meldinger vises både for PCF og STEP.
- Kort radius (SR), 3D og 5D leses fra beskrivelsen. 3D og 5D meldes, fordi rette ender på bendet er ukjent.
- Umålt flens får lengde etter B16.5 når listen gir én klasse og sveiseflens. Ellers flagges anslaget på raden. Lengde overføres aldri mellom ulike klasser.
- Lengde anslås aldri for en størrelse som ikke står i tabellen. Da er den null og flagges. Overgang og T-stykke bruker samme tabell som PCF.
- PASS: DN80 WN CL300 → 78, CL600 → 83, ingen hull i STEP, og hvert anslag er meldt.

## 6u Ingenting gjettes eller overskrives stille
- Manglende retning følger delen foran når den henger rett på. Ellers er retningen ukjent og flagges.
- To `START` blir to rørløp, og det meldes. Like id-er skilles og flagges. Ringkobling brytes og flagges. Id-er er alltid tekst.
- Del med lest mål som ikke er støtte, gjennomføring, olet, bend eller instrument, beholder lengden. Instrument med mål flagges.
- Måltekst leses som helt tall: «1 200», «1200 mm» og «1,200» er 1200. «1200+300» er 1500 og flagges. Annen tekst overstyrer ikke lengden.
- Ukjente størrelser (DN380, DN320, DN30) og «BOS» beholdes som lest og flagges.
- PASS: hvert tilfelle har test.

## 6v Varsler der filen lastes ned
- PCF leses inn igjen før nedlasting og sammenlignes med modellen: antall deler per type, rørlengde per størrelse, hull og løse rørløp.
- PCF-siden viser modellens avvik og filens varsler. Er noe åpent, må brukeren krysse av før nedlasting. STEP, ZIP, JSON og CSV av modellen spør på samme måte.
- PASS: åpent avvik gir sperret knapp til det er krysset av. Uten avvik lastes filen ned direkte.

## 6w Flere faner
- Aktivt prosjekt gjelder bare fanen det er åpnet i. Er prosjektet endret eller slettet i en annen fane, lagres ingenting, og brukeren får beskjed.
- PASS: to faner med hvert sitt prosjekt blander ikke data. Samme prosjekt i to faner overskriver ikke.

## 6x Lengder i listen
- Kolonnenavn sier om lengden er total eller per stykk og i hvilken enhet. «1 800», «1800 mm» og «2,5 m» leses. Tekst som ikke kan leses, og «1.800», gir tom lengde og flagg.
- Uten opplysning i kolonnenavnet ganges fortsatt med antall, men raden flagges. AI-rad med antall over 1 og lengde settes til usikker.
- Usikker, manglende, null eller negativ rørlengde flagges. Raden kan rettes eller godkjennes i listen.
- PASS: 3 × 600 → 1800 med flagg, «Total lengde (mm)» 1800 → 1800 uten flagg, «Lengde pr stk (mm)» 600 × 3 → 1800 uten flagg.

## 6y Kapplengdene er ikke sterkere bevis enn de er
- Et strekk er funnet i listen bare når det må ha en egen kapplengde. Er det flere like strekk enn rør i listen, meldes det, og ingen av dem merkes.
- Strekk som bare passer med tillegg, merkes ikke. Da sies det heller ikke at rør er til overs i den størrelsen.
- Rader med antall over 1 brukes når lengden per stykk er kjent. Ellers trekkes ingen slutning for størrelsen.
- Passer for få strekk, står det at listen ikke kunne brukes. Merket heter «Lengden finnes i listen».
- PASS: 7 × 1000 mot 5 gir 0 merker og én melding.

## 6z Øvrige rettelser
- `closure.js`: mangler et mål også i motsatt retning, regnes ingenting ut. Største restavvik vises.
- PCF: eksentrisk overgang, kryss med begge grener, sveis, pakning mellom rør og hver ende av overgangen bevares inn og ut. Ventil uten SKEY meldes.
- Støtte: motstridende svar fra AI brukes ikke. Støtte på skrått rør flagges. Pakninger som er i listen, men ikke i modellen, meldes.
- AI-svar: tekst rundt svaret tåles, og avkuttet svar merkes som avkuttet uansett hva tjenesten sier.
- Prosjektfil med feil type avvises. Full lagring gir melding.
- STEP: sier at rør er massive. Ventilhus tegnes også på kort ventil.
- Uten AI: ulik høyde i et løp uten fallmerke meldes.
- Navn: «PIPE SUPPORT» er støtte, «STEEL …» er ikke T-stykke, «PIP» er rør.
- CSV kan ikke starte en formel. PDF har grense på størrelse og antall sider. Siden får en innholdsregel (CSP). Nøkkelen kan velges bort fra varig lagring.
- `testdata/gammel-dialekt.pcf` (ny, oppdiktet) erstatter den gamle PCF-prøvefilen, og to navn i kommentarer fjernes.
- PASS: hvert punkt har test, hele løypen er kjørt i nettleseren, og STEP er gyldig i et uavhengig CAD-bibliotek.


# Fase 7: ordbok per kunde
Kundene bruker egne ord og koder (for eksempel «PG 10»). Brukeren vet ikke alltid hva de betyr første gang. Ordboken er menneskets forklaring. Koden gjetter aldri en.

## 7a Ordene
- Et ord har tekst, betydning, en deltype (valgfri) og gjelder én kunde eller alle. Kundens ord går foran ordet som gjelder alle.
- Et ord kan lagres uten betydning. Da står det som «ikke forklart ennå» til noen vet det.
- Ordboken ligger i nettleseren, på tvers av prosjekter. Den kan lastes ned og hentes inn. Ved innhenting endres aldri en forklaring som finnes fra før. Avvikene nevnes.
- Kunden velges i hvert prosjekt. Et nytt ark starter uten kunde, så ord fra forrige kunde aldri brukes i det skjulte.
- Treff er hele ord, uten hensyn til store bokstaver, mellomrom og bindestrek. «PG 10» er «PG10», men ikke «PG 100» eller «PG 10.5». Lengste ord vinner.

## 7b Virkningen i materiallisten
- Rad med ukjent komponent flagges «Ukjent komponenttype», også når den er lest med AI.
- Er ordet forklart med deltype, får raden den typen, og flagget fjernes. Endres eller slettes forklaringen, følger radene med, også i et prosjekt som åpnes senere.
- Er raden alt lest som en annen kjent del, endres den ikke. Uenigheten flagges. To ord som er like lange og sier hver sin type, flagges også.
- En komponent som er rettet for hånd, går foran ordboken.
- Blir raden et rør, gjelder de vanlige reglene for rørlengde.
- Modellen må bygges på nytt for å ta med endringen, og det sies.

## 7c AI
- Forklarte ord sendes med til AI ved lesing av liste og rute. Kundenavnet sendes ikke. AI skal fortsatt skrive av teksten ordrett.
- Svarer AI med et ukjent delnavn i ruten, brukes ordboken på samme måte.

## 7d Sikkerhetskopi
- Prosjektkopien tar med ordene prosjektet bruker, så den kan åpnes på en annen maskin uten at radene mister typen.

PASS: hvert punkt i 7a til 7d har test. I nettleseren: ukjent ord, lagre uten forklaring, forklar senere, listen endres, bytt kunde, nytt prosjekt for samme kunde husker ordet.


# Fase 8: færre stille lesefeil, uten flere AI-kall
Etter tre uavhengige gjennomganger av 9ee164a. Dette er hullene i vanlig kode. Egne AI-kall for mål, en annen modell som kontrollør og strekelesing av skann er IKKE med her. De krever måling med ekte AI først.

## 8a Hele tegningen blir sendt
- Siden tegnes grovt opp og undersøkes. Ligger det lange skrå streker (rundt 30°) til høyre for eller under den vanlige tegneflaten, utvides utsnittene dit, med flere nærbilder, så skarpheten på et liggende ark er den samme. Brukeren får beskjed.
- Ligger strekene der materiallisten pleier å stå, er oppsettet ukjent. Da leses listen fra hele arket, og OCR-kontrollen sies å mangle.
- Starter tabellen lenger til venstre (lang loddrett linje), følger utsnittet for listen og OCR med.
- Brukeren kan velge «Hele arket» selv. Vanlig ark gir nøyaktig samme utsnitt som før.
- Svak blyant på hvitt ark regnes som blekk. Visningen under kontroll bruker samme flate som AI fikk.

## 8b Mål og usikkerhet
- Lengde uten avskrevet måltall flagges, med mindre tallet finnes i PDF-teksten eller kapplengden passer.
- Avskrevet måltall uten lengde brukes, og flagges.
- Rundt tall som er skrevet av og finnes i PDF-teksten, er ikke en gjetning.
- Måltall fra PDF-teksten beholdes selv om listen har en ukjent overskrift, når minst tre skrå måltall finnes. Mål under 10 mm flagges ikke som ukjente, fordi listen over måltall ikke har dem.
- Oppgir AI selv lav sikkerhet (under 0,5) på en del, flagges den.
- Avvik mot koordinatene fra 8 til 30 mm meldes som et åpent punkt. Det utløser ikke et nytt AI-kall.
- Overgang, T-stykke og olet sammenlignes også på den minste størrelsen når listen oppgir den.

## 8c Ny gjennomgang
- Flere deler enn listen teller som feil når koden avgjør om den nye gjennomgangen er bedre.
- Endret retning, størrelse, kobling, skrå mål eller fall flagges, ikke bare endret lengde. Uten liste meldes deler som forsvant.
- Etterlysning får id-ene på delene som finnes. Kandidater uten kjent del foran teller ikke med i antallet.

## 8d To lesninger og OCR
- Rader uten posisjonsnummer pares med den likeste raden. Trykklasse, schedule og vekt sammenlignes når begge har lest dem. Tvil i én av lesningene følger med, uansett hvilken som kom først.
- Advarsler om urimelig lengde settes på riktig rad, også uten posisjonsnummer.
- OCR-kontrollen godtar lister med DN-størrelser.

## 8e Grønt betyr kontrollert
- En rute lest med AI blir bare grønn når hvert rør ligger mellom to punkter med koordinater, eller er godkjent av et menneske. Ellers står det hvilke rør som ikke er kontrollert, og nedlasting krever bekreftelse.

## 8f Måling og modell
- `npm run feilprove` teller feil uten varsel på fasit-avlesningene. En test låser tallene, så de ikke kan bli dårligere i det stille.
- Finnes AI-modellen ikke lenger hos OpenRouter, får brukeren beskjed om å velge en annen.

Resultat i feilprøven (feil uten nytt varsel, før → etter): med liste og koordinater 80 av 169 → 30 av 154, bare liste 97 av 171 → 64 av 154, uten begge 142 av 171 → 94 av 154. Gale modeller som ble grønne: 16 → 1. Nevneren går ned fordi koden nå retter 15–17 av feilene selv.

PASS: hvert punkt har test. Feil uten varsel går ned i feilprøven, og riktige avlesninger får ikke flere merkede rader. I nettleseren: streker utenfor flaten blir med i bildene som sendes, og vanlig ark gir samme fem bilder.


# Fase 9: GPT-6.1 Terra som standardmodell
Eieren av appen har valgt GPT Terra. Gemini 2.5 Flash Image fases ut.
- Ny standard er `openai/gpt-6.1-terra`, satt på ett sted (`models.js`).
- Nettlesere og prosjekter som har den gamle standarden lagret, går over til Terra. Andre valg røres ikke.
- OpenAI-modeller fra GPT-5 og nyere får ikke `temperature`, fordi de ikke støtter den sammen med tenketid. Bildene sendes med `detail: auto`, så utsnittene ikke krympes. Andre modeller får det samme som før.
- PASS: test av alle punktene, og i nettleseren sendes kallet til Terra også når den gamle standarden er lagret. Lesekvaliteten er IKKE målt her, det krever ekte AI-kall.


# Fase 10: funn fra de oppdiktede prøvetegningene

## 10a Mål som allerede har en del med
- Et mål på et rør kan gå til midten av en ventil eller overgang, eller til ytterkanten av flensen eller pluggen i enden. Har delen også eget mål, blir den lagt til to ganger.
- Koden prøver bare disse tolkningene: delen ligger utenom målet (som før), målet går til midten av delene mellom to rør, målet tar med hver sin flens, eller målet går helt til den frie enden.
- Røret kortes bare når to uavhengige kilder er enige: kapplengdene i materiallisten passer, og alle koordinatpunktene som påvirkes stemmer (5 mm). Uten endringen må minst ett av dem være feil. Er flere tolkninger mulige, endres ingenting, og varslene er som før.
- En overgang uten lest mål kan brukes med standardlengden når samme bevis finnes.
- En sveiseåpning (5 mm eller mindre) som er talt med to ganger, tas ut av rørene på hver side bare når koordinatene da stemmer nøyaktig, og verken modellen eller listen har flenser eller pakninger som kan forklare avviket.
- Tallet som er lest beholdes i `dimension_text`. Raden merkes ikke, men «Om målene i modellen» sier hva som er gjort.
- buildRouteFromGraph og placere-funksjonene røres ikke.

## 10b Mål med desimaler
- «1234.567» er et desimaltall når det står fire sifre eller mer foran skilletegnet. «1.234» er fortsatt 1234.
- Skrå måltall med desimaler i PDF-teksten tas med i listen over måltall, og en lengde avrundet til hel mm regnes som samme mål.
- En lengde i materiallisten på minst 50 mm med desimaler er ikke mistenkelig når to AI-lesninger ga samme tall, eller OCR har bekreftet det. Ellers flagges den som før.

## 10c Kjenner igjen flere isometrier
- Står det ISOMETRIC på siden sammen med en materialliste (beskrivelse og antall) eller koordinater, er den en rørisometri. P&ID, varmekabel og test går foran.
- En PDF med én side uten tekst behandles som et bilde. PDF-er med flere sider uten tekst er fortsatt ukjente, så ingen sider leses med AI uten at brukeren velger dem.

PASS: tester for hvert punkt, også at ingenting endres når bevisene mangler eller er tvetydige. De åtte prøvetegningene gir fasitens endepunkter med riktig avlesning (nr. 8 skal varsle). Feilprøven blir ikke dårligere, og kundetegningene gir samme modell som før.

## 10d Lengder i materiallisten for andre deler enn rør
- AI skriver av lengden også for flenser, ventiler, overganger og plugger når listen har en egen lengdekolonne. Mål i beskrivelsen (som boltemål) er ikke lengder. Står det flere like deler på raden, vet vi ikke om tallet er per stykk, og det brukes ikke.
- Er målet på delen ikke lest på tegningen, brukes lengden i listen (`_lengthSource: "MTO"`), når alle radene av samme type og størrelse oppgir samme lengde. Raden merkes ikke, men «Om målene i modellen» sier hvor tallet kommer fra.
- En flens uten eget mål ligger fortsatt inne i målet til naboen. En ventil eller overgang legges utenom, og 10a avgjør om målet har den med.
- En plugg får lengde bare når 10a viser at målet på røret har den med. Ellers er den et merke som før.
- Er delen lest på tegningen med et annet mål enn i listen (over 1 mm), flagges den. Modellen bruker tegningen.
- PASS: prøvetegningene 02, 03, 04 og 07 gir fasitens endepunkter uten merkede flenser og ventiler også når AI ikke leser målene på delene. Lister uten slike lengder gir samme modell som før.

## 10e Ny gjennomgang melder bare det AI leste ulikt
- 10a deler rørene ved støttene tidligere enn før. Delingen ble derfor meldt som endringer i ny gjennomgang.
- Sammenligningen bruker nå avlesningene slik de var før koden delte eller kortet rørene. Det gjelder også deler som forsvant.
- En støtte eller gjennomføring på samme rør er ikke flyttet selv om koblingen er skrevet som gren.
- PASS: får støttene mål først i ny gjennomgang, merkes ingen rør, støtter eller bend som endret. En lengde, retning eller del AI leste ulikt, flagges som før.

## 10f Støtter målt fra forrige støtte forbi et T-stykke
- Målet fra forrige støtte følges videre langs samme rette linje, også forbi T-stykke, olet og sveis. Støtten settes på røret der målet slutter.
- Det krever ett sikkert neste rør i samme retning, og at alle rørene på veien har lengde. Går linjen gjennom bend, flens, ventil eller et T-stykke med eget mål, er plassen ukjent og flagges som før.
- Sier AI at støtten står på et annet rør enn der målet slutter, er svaret motstridende. Da er plassen ukjent. Det gjelder både første lesning og det egne spørsmålet om støtter.

## 10g Sveiseåpning i materiallisten
- «Field Fit Weld Gap», «Field Weld», «Weld Gap» og «FFW» er en kjent radtype, og raden merkes ikke som ukjent.
- Åpningen er et rør på 5 mm eller mindre i modellen. Raden i listen telles derfor ikke som en egen del, og etterlyses ikke hos AI. Har modellen færre åpninger enn listen, står det under «Om målene i modellen».
- Leser AI åpningen som en egen del med lengde inntil 5 mm, blir den et slikt rør.
- PASS: prøvetegning 06 gir støtter på 500, 1000 og 2250, én sveiseåpning og ingen avvik. Motstridende støttemål flagges. Kundetegningene er uendret.
