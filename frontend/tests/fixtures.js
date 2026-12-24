// Oppdiktede data. Kundetegninger skal aldri ligge i repoet.
const item = (x, y, str, w = str.length * 4, angle = 0) => ({ x, y, w, angle, str });

export function syntheticPage({ pipeWeight = "42.4" } = {}) {
  const items = [
    item(600, 50, "Pt No", 20), item(630, 50, "Component Description", 120), item(790, 50, "Weight", 25), item(850, 50, "Qty", 15), item(870, 50, "Art. code", 60),
    item(610, 60, "---- PREFAB MATERIALS ----", 100),
    item(600, 70, "1"), item(630, 70, '1000 8" PIP WT 8.18 A106 GR.B', 150), item(790, 70, `${pipeWeight} 111`, 40),
    item(600, 80, "2 3"), item(630, 80, '2 8" ELB 90 LR WT 8.18', 120), item(790, 80, "20.0 112", 40),
    item(600, 90, "4"), item(630, 90, '1 8"x4" RED CON', 100), item(790, 90, "9.0 113", 40),
    item(600, 100, "5"), item(630, 100, '1 8" VALVE GATE CL300', 110), item(790, 100, "90.0 99XV1234", 60),
    item(600, 110, "6"), item(630, 110, '2 8" FLG WN CL300', 100), item(790, 110, "30.0 114", 40),
    // Mål på tegneflaten: ett rotert tall lagret tegn for tegn, og ett vannrett.
    item(100, 300, "2", 4, -90), item(100, 295, "4", 4, -90), item(100, 290, "0", 4, -90), item(100, 285, "0", 4, -90),
    item(200, 300, "1500"),
    item(50, 400, "E 1000"), item(50, 408, "N 2000"), item(50, 416, "EL +3000"),
    item(600, 500, "REV", 12),
    item(600, 520, "Line Number", 60), item(600, 530, "99L0001-8-XX10", 60),
    item(700, 520, "Min / Max / Des / Oper", 90), item(700, 530, "-10/120/5/90", 50),
  ];
  return { width: 900, height: 600, items, annotations: [["99XV1234", "Klasse 5", "123456"]] };
}

/** 8": rør 1000 mot øst, 45°-bend R305, rør 500 mot nordøst. */
export function bendPcf({ bore = "200", unit = "MM" } = {}) {
  const t = 305 * Math.tan(Math.PI / 8), k = Math.SQRT1_2;
  const b1 = [1000, 0, 0], corner = [1000 + t, 0, 0], b2 = [1000 + t + t * k, t * k, 0], end = [b2[0] + 500 * k, b2[1] + 500 * k, 0];
  const p = (v) => v.map((n) => n.toFixed(4)).join("  ");
  return `ISOGEN-FILES           ISOGEN.FLS
UNITS-BORE             ${unit}
UNITS-CO-ORDS          MM
PIPELINE-REFERENCE     TEST-LINE-1
    PIPING-SPEC        XX10
    INSULATION-SPEC    TEST-H
PIPE
    END-POINT          ${p(b2)}  ${bore}
    END-POINT          ${p(end)}  ${bore}
    ITEM-CODE          P1
ELBOW
    END-POINT          ${p(b1)}  ${bore}
    END-POINT          ${p(b2)}  ${bore}
    CENTRE-POINT       ${p(corner)}
    SKEY               ELBW
    ANGLE              4500
PIPE
    END-POINT          0.0  0.0  0.0  ${bore}
    END-POINT          ${p(b1)}  ${bore}
    ITEM-CODE          P1
MATERIALS
ITEM-CODE              P1
    DESCRIPTION        PIPE SCH 40 A106 GR.B
`;
}

/** Rør med olet midt på, tee med gren, flens–pakning–flens–ventil og støtte. */
export const networkPcf = `UNITS-BORE INCH
UNITS-CO-ORDS MM
PIPELINE-REFERENCE TEST-LINE-2
PIPE
    END-POINT 0 0 0 8
    END-POINT 2000 0 0 8
OLET
    CENTRE-POINT 700 0 0
    BRANCH1-POINT 700 0 150 0.75
TEE
    END-POINT 2000 0 0 8
    END-POINT 2356 0 0 8
    CENTRE-POINT 2178 0 0
    BRANCH1-POINT 2178 178 0 4
PIPE
    END-POINT 2178 178 0 4
    END-POINT 2178 1178 0 4
FLANGE
    END-POINT 2356 0 0 8
    END-POINT 2458 0 0 8
GASKET
    END-POINT 2458 0 0 8
    END-POINT 2461 0 0 8
VALVE
    END-POINT 2461 0 0 8
    END-POINT 2880 0 0 8
    TAG 99XV1234
WELD
    END-POINT 2000 0 0 8
    END-POINT 2000 0 0 8
SUPPORT
    CO-ORDS 1500 0 0 8
    NAME TEST-SUP-1
`;
