import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import { fallbackLocale } from '@testready/shared/locales'
import { product } from './src/app/product'
import { getMessage, localeDirection } from './src/i18n/messages'

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    {
      name: 'testready-metadata',
      transformIndexHtml(html) {
        // The static page is in the fallback locale; the app switches to the visitor's language when it starts.
        const locale = fallbackLocale
        const name = getMessage(locale, 'appName')
        const title = `${name} · ${getMessage(locale, 'appSubtitle')}`
        const description = getMessage(locale, 'appDescription')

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
