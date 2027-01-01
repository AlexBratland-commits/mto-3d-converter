/* ================================================================
   [FASE 4a] Henter streker fra en PDF-side med posisjon, tykkelse og type.
   Resultat i samme koordinatsystem som tekstlaget (PDF-punkter, y nedover).
   ================================================================ */

export async function readPageStrokes(page, { OPS, Util }) {
  const { fnArray, argsArray } = await page.getOperatorList();
  let state = { m: page.getViewport({ scale: 1 }).transform, width: 1, dash: false };
  const stack = [], strokes = [];
  const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const FILL = new Set([OPS.fill, OPS.eoFill]);

  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    if (fn === OPS.save) stack.push(state);
    else if (fn === OPS.restore) state = stack.pop() || state;
    else if (fn === OPS.transform) state = { ...state, m: Util.transform(state.m, args) };
    else if (fn === OPS.setLineWidth) state = { ...state, width: args[0] };
    else if (fn === OPS.setDash) state = { ...state, dash: !!args[0]?.length };
    else if (fn === OPS.constructPath) {
      const data = args[1]?.[0];
      const fill = FILL.has(args[0]);
      if (!data || (!fill && !STROKE.has(args[0]))) return;
      const { m, width, dash } = state;
      const at = (j) => [m[0] * data[j] + m[2] * data[j + 1] + m[4], m[1] * data[j] + m[3] * data[j + 1] + m[5]];
      const w = width * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      let pts = null, curved = false;
      const flush = () => { if (pts && pts.length > 1) strokes.push({ pts, w, dash, fill, curved }); };
      // pdf.js: 0 = flytt, 1 = linje, 2 = kubisk, 3 = kvadratisk, 4 = lukk
      for (let j = 0; j < data.length;) {
        const op = data[j++];
        if (op !== 0 && !pts) pts = op === 4 ? [] : [at(j + (op === 2 ? 4 : op === 3 ? 2 : 0))]; // [FASE 6-FIKS] 6z: en strek uten startpunkt skal ikke stoppe lesingen
        if (op === 0) { flush(); curved = false; pts = [at(j)]; j += 2; }
        else if (op === 1) { pts.push(at(j)); j += 2; }
        else if (op === 2) { curved = true; pts.push(at(j + 4)); j += 6; }
        else if (op === 3) { curved = true; pts.push(at(j + 2)); j += 4; }
        else if (pts.length) pts.push(pts[0]);
      }
      flush();
    }
  });
  return strokes;
}
