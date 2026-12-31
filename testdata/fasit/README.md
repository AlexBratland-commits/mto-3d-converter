# Prøvesett med fasit

Seks oppdiktede tegninger. Ingen navn, tall eller koordinater kommer fra et anlegg.

| Fil | Prøver |
|---|---|
| `1-to-bend.pdf` | Retning, bend og kapplengder. Kan bygges uten AI |
| `2-t-stykke-og-olet.pdf` | Grener og standardmål på T-stykke |
| `3-lang-ventil.pdf` | Lest ventillengde, flenser og 3 mm pakninger |
| `4-skraatt-og-fall.pdf` | 45° i planet og fall 1:100 |
| `5-stotter.pdf` | Støtter målt fra hver sin ende, og en gjennomføring. Ruten kan bygges uten AI |
| `6-mangler-maal.pdf` | Et mål mangler. Riktig svar er et varsel, ikke et tall |

`fasit.json` er regnet for hånd, ikke laget av appen:

- `punkter`: enden av delen i mm fra startpunktet, som [øst, nord, høyde]. Nøkkelen er id-en i `avlesning`.
- `rorlengder_ferdig_kappet`: rørlengdene i PCF-filen, i samme rekkefølge som på tegningen.
  Målet fra hjørne til hjørne minus bend (ASME B16.9 LR: DN200 305, DN150 229, DN80 51 ved 45°), T-stykke (B16.9: 143 langs røret, 124 ut i grenen) og flens (B16.5 WN DN100 CL300: 84).
- `kapp_toleranse_mm`: listen sier ikke hvor stor sveiseåpningen er, så skillet mellom flens og rør kan avvike inntil 3 mm. Totalmålet skal likevel stemme innen 1 mm.
- `mto`: [posisjon, type, størrelse, antall, lengde].
- `avlesning`: det en riktig lesing av tegningen gir. Den automatiske testen bruker den i stedet for AI, og måler derfor regningen i appen, ikke AI-modellen.

For å måle en AI-modell: last opp PDF-en i appen, trykk «Bygg 3D med AI» og sammenlign med `punkter`.
