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
// A saved or browser language other than English loads its bundle first, so the interface never flashes in English.
void useI18nStore(pinia).ready.then(() => app.mount('#app'))
