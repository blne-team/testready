import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './app/router'
import { useI18nStore } from './i18n/store'
import './assets/main.css'
import './assets/fonts.css'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)
// The interface language's bundle loads before the app mounts, so every message is in that language from the start; a
// bundle that cannot be fetched mounts the app in English with a retry notice.
void useI18nStore(pinia).ready.then(() => app.mount('#app'))
