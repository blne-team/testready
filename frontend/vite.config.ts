import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { availableParallelism } from 'node:os'
import { fileURLToPath, URL } from 'node:url'
import { localeDirection, sourceLocale } from '@testready/shared'
import { product } from './src/app/product'
import { en } from './src/i18n/en'

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/**
 * Rolldown and Tailwind's scanner share Rayon's native thread pool, which sizes itself to every core. On large machines
 * under load that pool corrupts memory while parsing (segmentation faults, bus errors, parse errors in valid files), so
 * the build caps it. Rayon reads the variable when it first builds the pool, which happens after the config loads.
 */
const nativeBuildThreads = 8
process.env.RAYON_NUM_THREADS ??= String(Math.min(nativeBuildThreads, availableParallelism()))

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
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
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      { find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' },
    ],
  },
  clearScreen: false,
  server: {
    port: 5273,
    strictPort: true,
  },
})
