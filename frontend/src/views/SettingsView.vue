<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18nStore } from '@/stores/i18n'
import { product } from '@/config/product'
import { useTheme, type Theme, type AccentColor } from '@/composables/useTheme'
import { useDesktopUpdater } from '@/composables/useDesktopUpdater'
import { isTauri, isMobileDevice, isDesktopTauri } from '@/utils/platform'
import BaseSelect from '@/components/common/BaseSelect.vue'
import type { LearningExportPage, LearningExportRecord } from '@exameow/shared'
import { hostedRequest } from '@/api/hosted'
import { useHostedSession } from '@/stores/hostedSession'
import {
  ArrowLeftIcon,
  LanguageIcon,
  SunIcon,
  ArrowPathIcon,
  CheckIcon,
  SwatchIcon,
  SparklesIcon,
} from '@heroicons/vue/24/outline'

const router = useRouter()
const i18n = useI18nStore()
const session = useHostedSession()
const learningExportController = new AbortController()
const exportingLearning = ref(false)
const learningExportFailed = ref(false)
onUnmounted(() => learningExportController.abort())

async function downloadLearning() {
  const owner = session.account?.id
  if (!owner || exportingLearning.value) return
  exportingLearning.value = true
  learningExportFailed.value = false
  const { signal } = learningExportController
  try {
    const records: LearningExportRecord[] = []
    let cursor: string | null = null
    do {
      const query = cursor ? `?${new URLSearchParams({ cursor })}` : ''
      const page: LearningExportPage = await hostedRequest(`/learning/export${query}`, signal)
      if (signal.aborted) return
      if (page.accountId !== owner || session.account?.id !== owner) throw new Error('Account changed')
      records.push(...page.records)
      cursor = page.nextCursor
    } while (cursor)
    const url = URL.createObjectURL(new Blob([JSON.stringify({ records }, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'testready-learning.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    if (!signal.aborted) learningExportFailed.value = true
  } finally {
    exportingLearning.value = false
  }
}
const { theme, accent, setTheme, setAccent } = useTheme()
const version = import.meta.env.VITE_APP_VERSION

const themeOptions: { value: Theme; key: 'themeSystem' | 'themeLight' | 'themeDark' }[] = [
  { value: 'system', key: 'themeSystem' },
  { value: 'light', key: 'themeLight' },
  { value: 'dark', key: 'themeDark' },
]

const accentOptions: {
  value: AccentColor
  key: 'accentBlue' | 'accentGreen' | 'accentCoral' | 'accentPurple' | 'accentAmber'
  primary: string
  container: string
}[] = [
  { value: 'blue', key: 'accentBlue', primary: '#266CFF', container: '#DBE1FF' },
  { value: 'green', key: 'accentGreen', primary: '#2E7D4F', container: '#C6F6D5' },
  { value: 'coral', key: 'accentCoral', primary: '#E05642', container: '#FFDBD6' },
  { value: 'purple', key: 'accentPurple', primary: '#8A49E2', container: '#EDDDFF' },
  { value: 'amber', key: 'accentAmber', primary: '#BD8900', container: '#FFDF96' },
]

// Mobile OTA
const showOta = product.nativeUpdates && isTauri() && isMobileDevice()
const otaBundle = ref('')
const otaMessage = ref('')
const otaBusy = ref(false)

// Desktop updater
const showDesktopUpdate = product.nativeUpdates && isDesktopTauri()
const updater = useDesktopUpdater()

onMounted(async () => {
  if (!showOta) return
  try {
    const { tauriApi } = await import('@/api/bridge')
    const cur = await tauriApi.otaCurrent()
    otaBundle.value = cur.status === 'ota' && cur.version ? `v${cur.version}` : i18n.t('otaBuiltin')
  } catch {}
})

async function handleOtaCheck() {
  if (otaBusy.value) return
  otaBusy.value = true
  otaMessage.value = i18n.t('otaChecking')
  try {
    const { tauriApi } = await import('@/api/bridge')
    const r = await tauriApi.otaDownload()
    if (r.status === 'staged' || r.status === 'alreadyStaged') {
      otaMessage.value = i18n.t('otaStaged', { version: r.version ?? '' })
    } else if (r.status === 'shellTooOld') {
      otaMessage.value = i18n.t('otaShellTooOld', { version: r.version ?? '' })
    } else if (r.status === 'upToDate' || r.status === 'downloading') {
      otaMessage.value = i18n.t('otaUpToDate')
    } else {
      otaMessage.value = i18n.t('otaFailed') + (r.error ? `: ${r.error}` : '')
    }
  } catch (e: any) {
    otaMessage.value = i18n.t('otaFailed') + ': ' + (e?.message ?? String(e))
  } finally {
    otaBusy.value = false
  }
}
</script>

<template>
  <div>
    <div class="flex items-center gap-2 mb-6">
      <button class="btn-icon" type="button" :aria-label="i18n.t('btnBack')" @click="router.push('/exams')">
        <ArrowLeftIcon class="w-5 h-5 rtl:rotate-180" />
      </button>
      <h1 class="text-display-sm">{{ i18n.t('settingsTitle') }}</h1>
    </div>
    <section v-if="session.account" class="card-filled mb-4 grid justify-items-start gap-3 p-5">
      <h2 class="font-medium">{{ i18n.t('learningExportHeading') }}</h2>
      <button class="btn-outlined" type="button" :disabled="exportingLearning" @click="downloadLearning">
        {{ i18n.t(exportingLearning ? 'savedLoading' : 'learningExport') }}
      </button>
      <p v-if="learningExportFailed" class="text-sm" role="alert">{{ i18n.t('learningExportError') }}</p>
    </section>

    <!-- Language -->
    <div class="card-filled p-5 mb-4">
      <label class="text-label-md flex items-center justify-center gap-1.5 mb-4" style="color: rgb(var(--md-on-surface-variant))">
        <LanguageIcon class="w-4 h-4" />
        {{ i18n.t('settingsLanguage') }}
      </label>
      <div class="max-w-[280px] mx-auto">
        <BaseSelect
          :model-value="i18n.locale"
          :label="i18n.t('settingsLanguage')"
          :options="i18n.supportedLocales.map(l => ({ value: l.code, label: l.nativeName }))"
          @update:model-value="i18n.setLocale($event)"
        />
      </div>
    </div>

    <!-- Theme Mode & Pixel Accent Palette -->
    <div class="card-filled p-5 sm:p-6 mb-4">
      <div class="flex items-center justify-between gap-4 mb-5">
        <label class="text-label-md font-semibold flex items-center gap-2" style="color: rgb(var(--md-on-surface-variant))">
          <SunIcon class="w-4 h-4" />
          {{ i18n.t('settingsTheme') }}
        </label>
        <div class="w-[160px]">
          <BaseSelect
            :model-value="theme"
            :label="i18n.t('settingsTheme')"
            :options="themeOptions.map(o => ({ value: o.value, label: i18n.t(o.key) }))"
            @update:model-value="setTheme($event)"
          />
        </div>
      </div>

      <div class="divider my-5" />

      <!-- Material You Dynamic Accent Palette Picker -->
      <div>
        <label class="text-label-sm font-bold flex items-center gap-2 mb-4" style="color: rgb(var(--md-on-surface))">
          <SwatchIcon class="w-5 h-5 shrink-0" style="color: rgb(var(--md-primary))" />
          {{ i18n.t('settingsAccentColor') }}
        </label>

        <!-- Pixel Live UI Preview Widget -->
        <div class="p-4 sm:p-5 rounded-[28px] border border-[rgb(var(--md-outline-variant)/0.3)] bg-[rgb(var(--md-surface-container))] mb-5 overflow-hidden transition-all duration-300 shadow-inner">
          <div class="flex flex-wrap items-center justify-center gap-3">
            <button class="btn-filled !h-9 text-xs !px-4 gap-1.5 shadow-sm pointer-events-none">
              <SparklesIcon class="w-4 h-4" />
              <span>{{ i18n.t('appName') }}</span>
            </button>
            <div class="chip-filter chip-filter-active !h-9 !px-3.5 text-xs font-semibold !rounded-full pointer-events-none shadow-xs">
              <span>{{ i18n.t('typeSingle') }}</span>
            </div>
            <span
              class="inline-flex items-center px-3.5 h-7 rounded-full text-xs font-bold pointer-events-none"
              :style="{ backgroundColor: 'rgb(var(--md-primary-container))', color: 'rgb(var(--md-on-primary-container))' }"
            >
              {{ i18n.t('diffMedium') }}
            </span>
          </div>
        </div>

        <!-- 5 Dual-Tone Material You Color Wheels -->
        <div class="grid grid-cols-5 gap-1.5 sm:gap-3">
          <button
            v-for="a in accentOptions"
            :key="a.value"
            class="group relative flex flex-col items-center justify-center gap-1.5 p-2 sm:p-3.5 rounded-2xl sm:rounded-[24px] border transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] active:scale-95 cursor-pointer"
            :style="{
              backgroundColor: accent === a.value ? 'rgb(var(--md-surface-container-highest))' : 'rgb(var(--md-surface-container-low))',
              borderColor: accent === a.value ? 'rgb(var(--md-primary))' : 'rgb(var(--md-outline-variant)/0.3)',
              boxShadow: accent === a.value ? '0 4px 16px rgba(var(--md-primary) / 0.18)' : 'none',
            }"
            :title="i18n.t(a.key)"
            :aria-pressed="accent === a.value"
            @click="setAccent(a.value)"
          >
            <!-- Dual-Tone Concentric Circle Swatch -->
            <div
              class="w-9 h-9 sm:w-12 sm:h-12 rounded-full relative flex items-center justify-center transition-transform duration-300 group-hover:scale-105 shadow-md overflow-hidden shrink-0"
              :style="{ backgroundColor: a.primary }"
            >
              <div
                class="w-4 h-4 sm:w-6 sm:h-6 rounded-full flex items-center justify-center shadow-xs"
                :style="{ backgroundColor: a.container }"
              >
                <CheckIcon v-if="accent === a.value" class="w-3 h-3 sm:w-4 sm:h-4 text-black stroke-[3]" />
              </div>
            </div>

            <!-- Hide text label on mobile, show on sm desktop screens -->
            <span
              class="hidden sm:block text-xs font-bold tracking-tight truncate w-full text-center"
              :style="{ color: accent === a.value ? 'rgb(var(--md-primary))' : 'rgb(var(--md-on-surface-variant))' }"
            >
              {{ i18n.t(a.key) }}
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- Version update -->
    <div v-if="showDesktopUpdate || showOta" class="card-filled p-5 mb-4 text-center">
      <label class="text-label-md flex items-center justify-center gap-1.5 mb-1" style="color: rgb(var(--md-on-surface-variant))">
        <ArrowPathIcon class="w-4 h-4" />
        {{ i18n.t('settingsUpdate') }}
      </label>
      <p class="text-body-sm mb-4" style="color: rgb(var(--md-on-surface-variant))">
        {{ i18n.t('settingsCurrentVersion') }}: v{{ version }}<template v-if="showOta && otaBundle"> · {{ i18n.t('otaCurrentBundle') }}: {{ otaBundle }}</template>
      </p>

      <!-- Desktop -->
      <div v-if="showDesktopUpdate" class="flex flex-col items-center gap-3">
        <div class="flex items-center justify-center gap-3">
          <button
            class="btn-outlined text-sm !px-5"
            :disabled="updater.stage.value === 'downloading'"
            @click="updater.checkForUpdate(true)"
          >
            <ArrowPathIcon class="w-4 h-4" />
            {{ i18n.t('updateCheckBtn') }}
          </button>
          <button
            v-if="updater.stage.value === 'available'"
            class="btn-filled text-sm !px-5"
            @click="updater.startUpdate"
          >
            {{ i18n.t('updateNow') }}
          </button>
          <button
            v-else-if="updater.stage.value === 'ready'"
            class="btn-filled text-sm !px-5"
            @click="updater.restart"
          >
            {{ i18n.t('updateRestart') }}
          </button>
        </div>
        <div class="text-body-sm" style="color: rgb(var(--md-on-surface-variant))">
          <template v-if="updater.stage.value === 'available'">
            {{ i18n.t('updateAvailableTitle', { version: updater.version.value }) }}
          </template>
          <template v-else-if="updater.stage.value === 'downloading'">
            {{ i18n.t('updateDownloading') }} {{ updater.progress.value }}%
          </template>
          <template v-else-if="updater.stage.value === 'ready'">{{ i18n.t('updateReady') }}</template>
          <template v-else-if="updater.stage.value === 'upToDate'">{{ i18n.t('updateUpToDate') }}</template>
          <template v-else-if="updater.stage.value === 'failed'">
            <span style="color: rgb(var(--md-error))">{{ i18n.t('updateFailed') }}</span>
            <span v-if="updater.error.value" class="block text-xs mt-1 break-all">{{ updater.error.value }}</span>
          </template>
        </div>
      </div>

      <!-- Mobile OTA -->
      <div v-else-if="showOta" class="flex flex-col items-center gap-3">
        <button class="btn-outlined text-sm !px-5" :disabled="otaBusy" @click="handleOtaCheck">
          <ArrowPathIcon class="w-4 h-4" />
          {{ i18n.t('otaCheckUpdate') }}
        </button>
        <p v-if="otaMessage" class="text-body-sm" style="color: rgb(var(--md-on-surface-variant))">{{ otaMessage }}</p>
      </div>
    </div>
  </div>
</template>
