/* [FASE 6-FIKS] 6n: En Excel-fil åpnes i en egen prosess som alltid stenges etterpå.
   En ondsinnet fil kan da verken endre siden eller få den til å henge. */
const MAX_BYTES = 20 * 1024 * 1024;
const LIMIT_MS = 20000;
const startWorker = () => new Worker(new URL("./excelWorker.js", import.meta.url), { type: "module" });

export async function readExcelRows(file, { prefer = "", start = startWorker, limitMs = LIMIT_MS } = {}) {
  if (file.size > MAX_BYTES) throw new Error("Filen er over 20 MB og kan ikke leses.");
  const input = /\.csv$/i.test(file.name || "") ? { text: await file.text(), prefer } : { buffer: await file.arrayBuffer(), prefer };
  const worker = start();
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const fail = () => reject(new Error("Filen kunne ikke leses. Er det en vanlig Excel- eller CSV-fil?"));
      timer = setTimeout(() => reject(new Error("Filen tok for lang tid å lese og ble stoppet.")), limitMs);
      worker.onerror = fail;
      worker.onmessage = ({ data }) => (Array.isArray(data?.rows) ? resolve(data.rows) : fail());
      worker.postMessage(input);
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
