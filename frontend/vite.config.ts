import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import prefixSelector from 'postcss-prefix-selector'
import vue from '@vitejs/plugin-vue'
import { viteStaticCopy } from 'vite-plugin-static-copy'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { localeDirection, sourceLocale } from '@testready/shared'
import { product } from './src/app/shell/product.ts'
import { en } from './src/i18n/en.ts'
import { ocrFolder, ocrLanguages } from './src/ui/documents/ocrFiles.ts'

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** The folder of an installed package, resolved from `from` (this config, or the package that depends on it). */
const packageFolder = (name: string, from = createRequire(import.meta.url)) => dirname(from.resolve(`${name}/package.json`))
const tesseract = packageFolder('tesseract.js')
/** The LSTM cores of tesseract.js-core the site serves; its worker picks the fastest the browser runs (relaxed SIMD, SIMD, none). */
const ocrCores = ['tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']
/** The trained data of each language package the site serves: LSTM only, integer-quantized from Tesseract's best. */
const ocrModels = '4.0.0_best_int'
/**
 * Text recognition's files, served by the site from `ocrFolder` (`src/ui/documents/ocrFiles.ts`): tesseract.js's worker, its LSTM
 * cores and every content language's trained data. A browser fetches them only when someone recognizes a scanned page.
 */
export const ocrFiles = [
  `${tesseract}/dist/worker.min.js`,
  ...ocrCores.map(core => `${packageFolder('tesseract.js-core', createRequire(`${tesseract}/`))}/${core}`),
  ...Object.values(ocrLanguages).map(code => `${packageFolder(`@tesseract.js-data/${code}`)}/${ocrModels}/${code}.traineddata.gz`),
]

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    viteStaticCopy({ targets: ocrFiles.map(src => ({ src, dest: ocrFolder, rename: { stripBase: true } })) }),
    {
      name: 'testready-metadata',
      transformIndexHtml(html) {
        // The static page is in the source locale; the app switches to the visitor's language when it starts.
        const locale = sourceLocale
        const name = en.appName
        const title = `${name} · ${en.appSubtitle}`
        const description = en.appDescription

        return html
          .replaceAll('%PRODUCT_LOCALE%', () => escapeHtml(locale))
          .replaceAll('%PRODUCT_DIRECTION%', () => localeDirection(locale))
          .replaceAll('%PRODUCT_TITLE%', () => escapeHtml(title))
          .replaceAll('%PRODUCT_NAME%', () => escapeHtml(name))
          .replaceAll('%PRODUCT_DESCRIPTION%', () => escapeHtml(description))
          .replaceAll('%PRODUCT_LOGO%', () => escapeHtml(product.logo))
      },
    },
  ],
  // vue-i18n's build flags: the Composition API only, without global components or devtools, and its message compiler,
  // which compiles messages to an AST it evaluates (no `eval`, so the site's Content-Security-Policy needs no unsafe-eval).
  define: {
    __VUE_I18N_LEGACY_API__: false,
    __VUE_I18N_FULL_INSTALL__: false,
    __INTLIFY_PROD_DEVTOOLS__: false,
    __INTLIFY_DROP_MESSAGE_COMPILER__: false,
  },
  css: {
    postcss: {
      // highlight.js's dark style applies under the dark theme (`.dark` on <html>), its light style everywhere else.
      plugins: [prefixSelector({ prefix: '.dark', includeFiles: [/highlight\.js[\\/]styles[\\/]github-dark\.css$/] })],
    },
  },
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
  },
  clearScreen: false,
  server: {
    port: 5273,
    strictPort: true,
  },
})
