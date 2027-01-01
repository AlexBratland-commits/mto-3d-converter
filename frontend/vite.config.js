import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// [FASE 5-FIKS] pdf.js henter bildedekoderne ved navn. Uten dem blir skannede ark blanke.
// De tas rett fra pakken, så versjonen alltid er den samme som biblioteket.
function pdfDecoders() {
  const dir = join(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'wasm')
  const files = readdirSync(dir).filter((f) => /^(jbig2|openjpeg|qcms).*\.(wasm|js)$/.test(f))
  return {
    name: 'pdf-decoders',
    configureServer(server) {
      server.middlewares.use('/pdfjs/', (req, res, next) => {
        const name = req.url.split('?')[0].replace(/^\//, '')
        if (!files.includes(name)) return next()
        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
        res.end(readFileSync(join(dir, name)))
      })
    },
    generateBundle() {
      files.forEach((f) => this.emitFile({ type: 'asset', fileName: `pdfjs/${f}`, source: readFileSync(join(dir, f)) }))
    },
  }
}

// [FASE 5-FIKS] OCR-motoren og språkfilen følger med appen, så kundens nettverk ikke kan sperre dem.
function ocrFiles() {
  const pkg = (name) => dirname(createRequire(import.meta.url).resolve(`${name}/package.json`))
  const files = new Map([
    ['worker.min.js', join(pkg('tesseract.js'), 'dist/worker.min.js')],
    ['eng.traineddata.gz', join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz')],
    ...['', '-simd', '-relaxedsimd'].map((v) => [`tesseract-core${v}-lstm.wasm.js`, join(pkg('tesseract.js-core'), `tesseract-core${v}-lstm.wasm.js`)]),
  ])
  return {
    name: 'ocr-files',
    configureServer(server) {
      server.middlewares.use('/ocr/', (req, res, next) => {
        const file = files.get(req.url.split('?')[0].replace(/^\//, ''))
        if (!file) return next()
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(readFileSync(file))
      })
    },
    generateBundle() {
      files.forEach((file, name) => this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: readFileSync(file) }))
    },
  }
}

// [FASE 6-FIKS] 6z: siden får bare hente fra seg selv og OpenRouter. Settes i bygget, for utviklingsserveren trenger egne skript.
function contentPolicy() {
  const rules = [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' blob:", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self' https://openrouter.ai data: blob:", "object-src 'none'", "base-uri 'self'", "form-action 'none'",
  ]
  return {
    name: 'content-policy', apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: rules.join('; ') }, injectTo: 'head-prepend' }],
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pdfDecoders(),
    ocrFiles(),
    contentPolicy(),
  ],
})
