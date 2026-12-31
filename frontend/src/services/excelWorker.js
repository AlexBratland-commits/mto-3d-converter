import { openWorkbook, sheetRows } from "./excelRows.js";

self.onmessage = ({ data }) => {
  try { self.postMessage({ rows: sheetRows(openWorkbook(data), data.prefer) }); }
  catch { self.postMessage({ failed: true }); }
};
