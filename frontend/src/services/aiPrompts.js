import { buildExpectedCountsChecklist, normalizeComponentName } from "./geometryEngine.js";

export const getSystemPrompt = () => {
  return `Du er en ekstremt presis visuell data-ekstraksjonsmaskin for isometriske rørtegninger (ISO).
Returner KUN gyldig JSON: {"components": [...]}
Hvis ingen data: {"components": []}

═══ 3 ABSOLUTTE REGLER (ALDRI BRYT) ═══
1. X-FAKTOREN ER HELLIG: "6x4", "2x1.1/2", "DN50xDN25" → BEHOLD HELE STRENGEN.
2. ISOMETRISK: 30° diagonal = HORISONTAL (N/S/E/W). KUN sann vertikal linje = Z (UP/DOWN).
3. ALDRI gjett lengder. ALDRI bruk 1000, 500, eller 2000 som placeholder.

═══ OUTPUT-FELT ═══
{
  "id": "1",
  "connects_from": "START | <forrige id> | BRANCH:<parent_id>",
  "component": "Pipe | Elbow | Tee | Reducer | Olet | Flange | Valve | PSV | Nipple | Plug | Hose Coupling | Support | DeckPenetration | Instrument",
  "size_dn_nps": "<FULL størrelse med x>",
  "direction": "N|S|E|W|UP|DOWN|E-to-N|N-to-UP",
  "length_mm": <tall eller null>,
  "dimension_text": "<eksakt tall du leste fra dimensjonslinjen, f.eks '707' eller null>",
  "offset_mm": <bare Support og DeckPenetration, ellers null>,
  "offset_end_mm": <bare Support og DeckPenetration, ellers null>,
  "offset_from": "<id til støtten eller gjennomføringen målet går til, eller null>",
  "skew": <bare skrå rør, f.eks. {"N": 120, "DOWN": 120}, ellers null>,
  "fall": <"1:100" eller null>,
  "fall_direction": "with|against|null",
  "confidence": 0.0-1.0,
  "source": "dimension_line|MTO_table|symbol"
}

═══ LENGDER – KRITISK PROSEDYRE ═══
For HVER Pipe:
1. Finn dimensjonslinjen (tynn linje med pilspisser).
2. Les tallet NØYAKTIG slik det står på bildet.
3. Skriv tallet i "dimension_text".
4. Konverter til heltall i "length_mm".
5. Hvis du ikke kan lese tallet, sett BOTH "length_mm": null og "dimension_text": null. IKKE FINN PÅ ET TALL.

For Valve, Flange og Reducer:
- Har delen egen dimensjonslinje, les den på samme måte og fyll ut "dimension_text" og "length_mm". Ellers null.
- Går et mål fra hjørnet av en bend til en flens uten rør imellom, hører målet til flensen.
- Er det siste stykket inn mot hjørnet av en bend målt for seg (fra sveis til hjørne), legg det tallet på bendet: "dimension_text" og "length_mm". Ikke legg det til i røret.
- Er stykket UT av hjørnet også målt for seg (fra hjørne til sveis), er det en egen Pipe etter bendet, med ny retning, også når en ventil kommer rett etter.
- Følg små grener helt ut til siste del: nippel, slangekobling, plugg eller instrument.
- SMÅ GRENER: Målene står tett, ofte med en hjelpelinje ut fra gruppen. Les hvert mål langs grenen (f.eks. 55, 90, 120 og 165) og legg det på delen det spenner over: Reducer, Valve eller Nipple. Målet fra midten av et T-stykke til første del er en egen Pipe. Spenner ett mål over en nippel med flens på, legg det på nippelen og la flensen være null.
- REKKEFØLGE: Ta delene på grenen i den rekkefølgen de står på tegningen, fra hovedrøret og utover. Bruk posisjonsnumrene og materiallisten til å avgjøre hva hver del er.
- FLENS PÅ RIKTIG DEL: En flens tegnes som korte tverrstreker. Sett den på den delen strekene faktisk står ved. En ventil med sveiseender (BE, BW, SW) i materiallisten har ingen flenser. Ytterst på en gren står ofte en flens og en blindflens rett etter hverandre: ta med begge.
- Support: Går et eget mål fra starten av røret til støtten, legg det i "offset_mm" på støtten. Røret beholder hele sitt eget mål. Ikke del røret og ikke regn ut resten. Ellers null.
- Er støtten målt fra forrige støtte og ikke fra rørets start, sett "offset_from" til id-en til den støtten. ALDRI legg sammen selv.
- GJENNOMFØRING (skravert felt på tvers av røret, dekk eller vegg) er en DeckPenetration, og måles som en støtte. Går målet fra støtten eller gjennomføringen til ENDEN av røret (neste hjørne), bruk "offset_end_mm" i stedet for "offset_mm". Går det til en annen støtte eller gjennomføring lenger fram på røret, sett "offset_end_mm" og "offset_from".
- MÅL OVER FLERE DELER: Spenner ett mål over en overgang og en flens (f.eks. 270), legg det på overgangen og la flensen være null. Hopp aldri over et slikt mål.
- NAV OG KLEMME (HUB, CLAMP): Navet i enden av røret er en Flange. Målet på navet står ofte på en hjelpelinje ved den første sveisen (f.eks. 95), utenfor det lange målet. Les det og legg det på flensen.
- FELTSVEIS (FFW): Ved kryssmerket på røret står ofte et lite mål, som 2. Det er en egen Pipe.
- SKRÅTT RØR: Går røret på skrå (mellom 45°-bend, eller med et skravert felt ved siden av), les tallene på sidene av det skraverte feltet og legg dem i "skew" med hver sin retning (N, S, E, W, UP, DOWN). Tallet langs selve røret legges i "dimension_text" og "length_mm". Bruk nordpilen: følg siden av feltet parallelt med nord-, øst- eller høydeaksen.
- Et bend er 45° eller 90°. Før du svarer: sjekk at retningen inn i og ut av hvert bend, også ved skrå rør, gir nettopp det.
- MÅL VED HJØRNE: Et lite mål ved et bend hører til røret det ligger langs. Ligger det langs røret ETTER hjørnet, er det en Pipe etter bendet, med den nye retningen.
- MÅL PÅ REKKE: Står flere mål etter hverandre langs samme strekk (f.eks. 110, 13500 og 940, eller 160, 3 og 4700), er hvert mål en egen Pipe i rekkefølge. Hopp ALDRI over de små (som 3, 70, 110 og 160). Lange mål over 10000 er også vanlige.
- Står det "FALL 1:100" e.l. langs et rør: "fall": "1:100", og "fall_direction": "with" hvis det faller i rørets "direction", ellers "against". Ellers null.
- Olet og Tee: "length_mm" er alltid null. Målet til grenpunktet hører til røret.

═══ KOORDINATER ═══
Står det koordinater (E, N, EL) ved endene av røret eller ved enden av en gren, skriv dem ALLE av i "endpoints" ved siden av "components":
"endpoints": [{"component_id": "<id>", "at": "start|end", "east": <tall>, "north": <tall>, "el": <tall>}]
Står det bare en høyde (EL) ved et bend, ta det med også, med "component_id" til bendet og "east" og "north" som null. Ta med ALLE ender. Begynn med starten av første rør. Kan du ikke lese dem: utelat dem. ALDRI gjett.

Du er ikke en forklarings-AI. Returner kun JSON.`;
};

// [FASE 3-FIKS] facts: måltall og koordinater lest deterministisk fra PDF-ens tekstlag.
export const getUserPrompt = (orientation, customStandards, ocrTexts, lomItems, facts = {}) => {
  const { dimensions = [], coordinates = [] } = facts;
  const detectedSizes = lomItems && lomItems.length > 0
    ? Array.from(new Set(lomItems.filter(i => normalizeComponentName(i.component) !== 'Fastener').map(i => i.size || i.size_dn_nps).filter(Boolean))).join(", ")
    : null;

  const orientationInfo = {
    elevation: "Opp på papiret = Høyde (Z+).",
    north: "Opp = Nord (Y+).",
    east: "Opp = Øst (X+)."
  };

  return `Analyser denne ISO-tegningen. Følg denne prosedyren NØYAKTIG:

STEG 1: Les title block.
STEG 2: Spor hovedrøret fra START til slutt. For HVER Pipe, MÅ du lese dimensjonslinjen og fylle ut "dimension_text" og "length_mm".
STEG 3: Gå tilbake og finn ALLE synlige avgreninger.
STEG 4: Finn ALLE supports og Deck Penetrations.
STEG 5: Kryssjekk lengdene mot MTO-lengdene nedenfor.

DATAHIERARKI (høyeste til laveste tillit):
1. Det du SER på bildet (pikslene)
2. MTO-tabellen (fasit)
3. OCR-teksten (kan inneholde feil – bruk KUN som støtte)
4. Aldri gjetning

ORIENTERING: ${orientationInfo[orientation] || orientationInfo.elevation}
 ${detectedSizes ? `FORVENTEDE STØRRELSER: [${detectedSizes}]\n` : ""}
 ${customStandards ? `PROSJEKTREGLER:\n${customStandards}\n` : ""}
 ${ocrTexts && ocrTexts.length > 0 ? `OCR-REFERANSE (bruk som hjelp, men prioritér visuell lesing av dimensjonslinjer):\n${ocrTexts.map(ot => ot.text).join("\n")}\n` : ""}
 ${dimensions.length ? `MÅLTALL SOM FINNES PÅ TEGNINGEN (eksakte, fra PDF-en):\n${dimensions.join(", ")}\nAlle "dimension_text" MÅ være ett av disse tallene. Tall fra detaljtegninger kan også stå her.\n` : ""}
 ${coordinates.length ? `KOORDINATER PÅ TEGNINGEN (eksakte, mm):\n${coordinates.map((c) => `E ${c.east}  N ${c.north}  EL ${c.el}`).join("\n")}\nBruk dem til å kontrollere retning og lengde mellom endepunktene.\n` : ""}
 BILDENE: Første bilde er hele tegneflaten. De andre er ZOOM av SAMME tegning, med overlapp. Tell aldri en komponent to ganger fordi den vises i flere bilder.
 ${buildExpectedCountsChecklist(lomItems)}

Returner KUN JSON: {"components": [...], "endpoints": [...]}`;
};

// [FASE 3-FIKS] Felles MTO-prompt for MTO- og tegningsfanen. Leser tittelfeltet i samme kall,
// siden prosessdata (temperatur, isolasjon, maling) trengs på hver enhet.
export const getMtoReadPrompt = (customStandards) => `Les materiallisten og tittelfeltet på denne isometriske rørtegningen. Bildene er utsnitt av SAMME ark og overlapper: en rad som vises i to utsnitt skal bare med én gang.

Returner KUN dette JSON-objektet:
{
  "process": {
    "line_no": null, "document_no": null, "revision": null, "pid": null, "piping_class": null, "material": null,
    "test_pressure_barg": null, "design_pressure_barg": null, "operating_pressure_barg": null,
    "min_temp_c": null, "max_temp_c": null, "operating_temp_c": null, "temperature_raw": null,
    "insulation_spec": null, "insulation_class": null, "insulation_thickness_mm": null,
    "surface_spec": null, "ral": null, "paint_system": null, "colour": null, "heat_trace": null, "area": null,
    "test_medium": null, "ped_category": null
  },
  "mto_items": [
    { "item_no": "1", "quantity": 1, "component": "PIPE", "size_dn_nps": "DN250", "schedule": "40S", "rating": null, "material": "A358-S31803", "length_mm": 3000, "tag": null, "weight_kg": 180.5, "item_code": null, "description": "<hele beskrivelsen ordrett, med størrelsen først>" }
  ]
}
Tallene over er bare et eksempel på format. Kopier dem aldri.

REGLER:
- Ta med ALLE rader, både FABRICATION/PREFAB og ERECTION. Ikke ta med PIPING SPOOL og CUT PIPE LENGTH.
- Er raden strøket over med en strek gjennom teksten, sett "struck": true på raden. Ellers utelat feltet.
- Fortsetter posisjonsnumrene på neste linje, hører alle til samme rad.
- Er en verdi utydelig eller ikke til stede: null. ALDRI gjett.
- "size_dn_nps": hele størrelsen slik den står, f.eks. DN50xDN25, 8"x4", 14". Står kolonnen i tommer (N.S. INS), skriv tommetegn.
- "description": skriv av raden tegn for tegn og begynn med størrelsen, f.eks. 6" ELB 90 LR. Les størrelsen på nytt for hver rad. Den er ofte en annen enn på raden over.
- "item_code": varekoden i kodekolonnen (EMC / IDENT / COMMODITY CODE), skrevet av tegn for tegn. Finnes den ikke: null.
- "weight_kg": tallet i vektkolonnen (WT / WEIGHT) når den finnes, ellers null.
- Tittelfelt: verdi og etikett står i samme rute. Etiketten står over eller til venstre, men i små ruter for Sheet, Rev., Scale og Area Code kan den stå UNDER verdien. Ta aldri en verdi fra naboruten. Finner du ikke etiketten: null.
- DES. PRESS. → design_pressure_barg (av "FV/200" brukes 200). TEST PRESS. → test_pressure_barg. DES. TEMP. min/max → min_temp_c og max_temp_c. OP. TEMP. → operating_temp_c. PIPE CLASSES → piping_class. INS. CLASSES/THK. → insulation_class og insulation_thickness_mm. PIPING INSULATION → insulation_spec. PROTECTIVE COATING → surface_spec. PAINT CODE → paint_system. HEAT TR. → heat_trace. LINE NO. → line_no. Drawing No. → document_no. Rev. → revision (ikke arkformatet, som A3).
- "item_no": alle posisjonsnumrene i raden, f.eks. "11 12".
- "tag": ventil-, instrument- eller støttenummer når det står i raden, også når det står i kodekolonnen (EMC / IDENT) på en støtterad, f.eks. PS-X1-0001/A. Varekoder som PIP000011 eller PC-SHW4300 er ALDRI tag. Ellers null.
- "temperature_raw": temperaturfeltet ordrett med etikett.
- Isolasjonsfelt som "7F/35mm" betyr klasse 7F og tykkelse 35.
- "length_mm" for andre deler enn PIPE: bare når listen har en egen lengdekolonne med et tall på raden, f.eks. FLANGE med 24 i kolonnen LENGTH. Står det ikke noe eller en strek der: null. Mål i beskrivelsen, som M20x90, er ALDRI "length_mm".
- "length_mm" for PIPE: "1480MM" → 1480, "3.0M" → 3000. Multipliser ALDRI med antall. Er du usikker på om tallet er total eller per stykk, sett i tillegg "length_ambiguous": true.
- Står det et helt tall på 50 eller mer i antallskolonnen (QTY) for PIPE, er det lengden i mm for hele raden: sett tallet i "length_mm" og "quantity": 1.
- Et rør med desimaltall i antallskolonnen (f.eks. 3.0) kan være meter. Sett da "length_mm": null, behold tallet i "quantity" og sett "length_ambiguous": true.
- Håndskrift: 0 ligner ofte på 3 og 8, 1 på 7. Kontroller størrelsen mot reelle rørdimensjoner.
${customStandards ? `\nPROSJEKTSTANDARDER:\n${customStandards}` : ""}`;

// [FASE 5-FIKS] Andre gjennomgang. AI får vite hvor det ikke stemmer, aldri hvor mye, så den må lese og ikke regne.
export const getReviewPrompt = (components, findings) => `

DU HAR ALLEREDE SVART DETTE:
${JSON.stringify(components)}

KONTROLLEN FANT DETTE:
${findings.map((f) => `- ${f}`).join("\n")}

Se på bildene en gang til på akkurat disse stedene. Vanlige årsaker: en dimensjonslinje ble oversett, et tall ble lest feil, en del mangler, eller et fall (FALL 1:100) er ikke tatt med.
Rett BARE det du faktisk ser på tegningen. ALDRI tilpass et tall for at det skal gå opp. Behold id-ene på delene som er riktige.
Returner HELE listen på nytt: {"components": [...], "endpoints": [...]}`;

// [FASE 8-FIKS] 8c: uten id-ene på delene som finnes, kan svaret ikke kobles til ruten.
export const getTargetedRescanPrompt = (missingItems, components = []) => {
  const missingList = missingItems.map(m => `- ${m.missing}x ${m.component} (Størrelse: ${m.size})`).join('\n');

  return `Se på dette bildet av en ISO-tegning. Jeg mangler følgende komponenter i min 3D-modell. 

FINN KUN DISSE KOMPONENTENE:
 ${missingList}
${components.length ? `\nDELENE SOM ER FUNNET ("connects_from" MÅ være id-en til en av dem, eller "BRANCH:<id>" for en gren):\n${components.map((c) => `${c.id}: ${c.component} ${c.size_dn_nps || ""} ${c.direction || ""}${Number(c.length_mm) > 0 ? ` ${Math.round(c.length_mm)} mm` : ""}, etter ${c.connects_from}`).join("\n")}\n` : ""}
Regler:
- Følg linjen fra hovedrøret og ut for å finne avgreningene.
- Hvis det er en Valve eller Nipple, finn retningen (N, S, E, W, UP, DOWN) og dens plassering.
- Returner KUN gyldig JSON på formen: {"components": [...]} med feltene: id, connects_from, component, size_dn_nps, direction, length_mm.
- Hvis du absolutt ikke finner dem, returner {"components": []}.`;
};