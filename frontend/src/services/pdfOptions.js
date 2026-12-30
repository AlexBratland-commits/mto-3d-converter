/** [FASE 5-FIKS] Felles for alle som åpner en PDF. Dekoderne legges på /pdfjs/ av vite.config.js. */
export const pdfOptions = (data) => ({ data, wasmUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/`, window.location.origin).href });
