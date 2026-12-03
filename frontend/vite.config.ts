import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import rootPackageJson from '../package.json'
import { product } from './src/config/product'
import { getMessage } from './src/i18n/messages'
import { localeDirection } from './src/i18n/locales'

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'testready-metadata',
      transformIndexHtml(html) {
        const locale = product.defaultLocale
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
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(rootPackageJson.version),
  },
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      { find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' },
    ],
  },
  build: {
    rollupOptions: {
      external: ['@tauri-apps/plugin-dialog'],
    },
  },
  clearScreen: false,
  server: {
    port: 5273,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_'],
})
