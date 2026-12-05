<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Check, Download, Monitor, Moon, Sun } from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { Locale } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useTheme, type AccentColor, type Theme } from '@/app/useTheme'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { Label } from '@/ui/components/label'
import { NativeSelect } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Separator } from '@/ui/components/separator'
import { Switch } from '@/ui/components/switch'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import ConnectedAgents from './ConnectedAgents.vue'
import { accountApi } from './api'
import { useDataExport } from './useDataExport'

/**
 * The signed-in account's data and connected agents, plus how the site looks on this device.
 * Signed-out visitors see only Appearance.
 */
const i18n = useI18nStore()
const session = useHostedSession()
const route = useRoute()
const id = useId()
const { theme, accent, setTheme, setAccent } = useTheme()
const learningExport = useDataExport({
  page: async (cursor, signal) => {
    const page = await accountApi.learningExport(cursor, signal)
    return { accountId: page.accountId, rows: page.records, nextCursor: page.nextCursor }
  },
  file: 'testready-learning.json',
  document: (_accountId, records) => ({ records }),
})
const practiceExport = useDataExport({
  page: async (cursor, signal) => {
    const page = await accountApi.practiceExport(cursor, signal)
    return { accountId: page.accountId, rows: page.attempts, nextCursor: page.nextCursor }
  },
  file: 'testready-practice.json',
  // A page boundary can repeat an attempt that changed during the export; keep its latest copy.
  document: (userId, attempts) => ({ userId, attempts: [...new Map(attempts.map(attempt => [attempt.id, attempt])).values()] }),
})
/** How long to wait for the preference to save before the switch shows the server's value again. */
const preferenceTimeout = 15_000
const savingPreference = ref(false)
const preferenceFailed = ref(false)
/**
 * Turning saving off deletes the evaluation copies already kept for review, so it waits for confirmation; turning it on
 * applies at once. Learning chats and Practice Tutor history are not affected.
 */
const confirmingStop = ref(false)

// These sections may appear after the router's initial scroll, once the account has loaded.
watch(() => !!session.account, signedIn => {
  if (signedIn && route.hash) document.getElementById(route.hash.slice(1))?.scrollIntoView()
}, { flush: 'post' })

function requestSaveAiConversations(saveAiConversations: boolean) {
  if (saveAiConversations) void setSaveAiConversations(true)
  else confirmingStop.value = true
}

const themes = [
  { value: 'system', label: 'themeSystem', icon: Monitor },
  { value: 'light', label: 'themeLight', icon: Sun },
  { value: 'dark', label: 'themeDark', icon: Moon },
] as const satisfies readonly { value: Theme; label: string; icon: unknown }[]

/** Each accent's own primary colour, shown as its swatch whatever accent or theme is active. */
const accents = [
  { value: 'blue', label: 'accentBlue', swatch: 'bg-[#266CFF] dark:bg-[#266CFF]' },
  { value: 'green', label: 'accentGreen', swatch: 'bg-[#2E7D4F] dark:bg-[#2E7D4F]' },
  { value: 'coral', label: 'accentCoral', swatch: 'bg-[#E05642] dark:bg-[#E05642]' },
  { value: 'purple', label: 'accentPurple', swatch: 'bg-[#8A49E2] dark:bg-[#8A49E2]' },
  { value: 'amber', label: 'accentAmber', swatch: 'bg-[#BD8900] dark:bg-[#BD8900]' },
] as const satisfies readonly { value: AccentColor; label: string; swatch: string }[]

async function setSaveAiConversations(saveAiConversations: boolean) {
  savingPreference.value = true
  preferenceFailed.value = false
  try {
    await accountApi.updatePreferences({ saveAiConversations }, AbortSignal.timeout(preferenceTimeout))
    confirmingStop.value = false
    toast.success(i18n.t(saveAiConversations ? 'settingsSavingOn' : 'settingsSavingOff'))
  } catch (error) {
    session.handleDenied(error)
    preferenceFailed.value = true
  } finally {
    // The switch always shows the preference the server holds.
    await session.refresh().catch(() => {})
    savingPreference.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-8">
    <PageHeader :title="i18n.t('settingsTitle')" />
    <WorkspaceNotice v-if="!session.account && session.account !== undefined" :text="i18n.t('settingsSignedOut')" />

    <section v-if="session.account" id="privacy-data" class="scroll-mt-[calc(var(--site-header-height)+1rem)] space-y-3" :aria-labelledby="`${id}-privacy`">
      <h2 :id="`${id}-privacy`" class="text-lg font-semibold">{{ i18n.t('settingsPrivacyHeading') }}</h2>
      <Card class="gap-0 py-0">
        <CardContent class="flex items-start justify-between gap-4 py-5">
          <div class="space-y-1">
            <Label :for="`${id}-save-ai`" class="leading-snug">{{ i18n.t('settingsSaveAiConversations') }}</Label>
            <p :id="`${id}-save-ai-hint`" class="text-sm text-muted-foreground">
              {{ i18n.t('settingsSaveAiConversationsHint', { days: session.account.aiTraceRetentionDays }) }}
            </p>
            <p v-if="preferenceFailed" class="text-sm text-destructive" role="alert">{{ i18n.t('workspaceSessionError') }}</p>
          </div>
          <Switch :id="`${id}-save-ai`" class="pointer-coarse:h-7 pointer-coarse:w-12 pointer-coarse:[&>span]:size-6" :model-value="session.account.preferences.saveAiConversations" :disabled="savingPreference"
            :aria-describedby="`${id}-save-ai-hint`" @update:model-value="requestSaveAiConversations" />
        </CardContent>
        <Separator />
        <CardContent class="flex flex-wrap items-center justify-between gap-4 py-5">
          <div class="space-y-1">
            <h3 class="text-sm font-medium">{{ i18n.t('settingsDownloadHeading') }}</h3>
            <p class="text-sm text-muted-foreground">{{ i18n.t('settingsDownloadHint') }}</p>
            <p v-if="learningExport.failed.value" class="text-sm text-destructive" role="alert">{{ i18n.t('learningExportError') }}</p>
            <p v-if="practiceExport.failed.value" class="text-sm text-destructive" role="alert">{{ i18n.t('practiceExportError') }}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <Button variant="outline" :disabled="learningExport.exporting.value" @click="learningExport.download">
              <Download aria-hidden="true" />{{ i18n.t(learningExport.exporting.value ? 'settingsDownloading' : 'learningExport') }}
            </Button>
            <Button variant="outline" :disabled="practiceExport.exporting.value" @click="practiceExport.download">
              <Download aria-hidden="true" />{{ i18n.t(practiceExport.exporting.value ? 'settingsDownloading' : 'practiceExport') }}
            </Button>
          </div>
        </CardContent>
      </Card>
      <ConfirmAction v-model:open="confirmingStop" :title="i18n.t('settingsStopSavingTitle')"
        :description="i18n.t('settingsStopSavingDescription')" :confirm-label="i18n.t('settingsStopSavingConfirm')"
        :busy="savingPreference" :error="preferenceFailed ? i18n.t('workspaceSessionError') : null"
        destructive @confirm="setSaveAiConversations(false)" />
    </section>

    <ConnectedAgents v-if="session.account" :key="session.account.id" />

    <section id="appearance" class="scroll-mt-[calc(var(--site-header-height)+1rem)] space-y-3" :aria-labelledby="`${id}-appearance`">
      <h2 :id="`${id}-appearance`" class="text-lg font-semibold">{{ i18n.t('settingsAppearanceHeading') }}</h2>
      <Card class="gap-0 py-0">
        <CardContent class="flex flex-wrap items-center justify-between gap-4 py-5">
          <Label :for="`${id}-language`">{{ i18n.t('settingsLanguage') }}</Label>
          <NativeSelect :id="`${id}-language`" :model-value="i18n.locale" class="w-56" :disabled="i18n.availableLocales.length < 2"
            @update:model-value="i18n.setLocale($event as Locale)">
            <option v-for="option in i18n.availableLocales" :key="option.code" :value="option.code" :lang="option.code">{{ option.nativeName }}</option>
          </NativeSelect>
        </CardContent>
        <Separator />
        <CardContent class="flex flex-wrap items-center justify-between gap-4 py-5">
          <span :id="`${id}-theme`" class="text-sm font-medium">{{ i18n.t('settingsTheme') }}</span>
          <ToggleGroup type="single" variant="outline" :model-value="theme" :aria-labelledby="`${id}-theme`"
            @update:model-value="value => value && setTheme(value as Theme)">
            <ToggleGroupItem v-for="option in themes" :key="option.value" :value="option.value"
              class="data-[state=on]:bg-secondary data-[state=on]:text-secondary-foreground">
              <component :is="option.icon" aria-hidden="true" />{{ i18n.t(option.label) }}
            </ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
        <Separator />
        <CardContent class="space-y-4 py-5">
          <span :id="`${id}-accent`" class="text-sm font-medium">{{ i18n.t('settingsAccentColor') }}</span>
          <RadioGroup :model-value="accent" class="flex flex-wrap gap-4" :aria-labelledby="`${id}-accent`"
            @update:model-value="value => setAccent(value as AccentColor)">
            <div v-for="option in accents" :key="option.value" class="flex w-20 flex-col items-center gap-2">
              <RadioGroupItem :id="`${id}-accent-${option.value}`" :value="option.value"
                :class="[option.swatch, 'grid size-10 place-items-center border-2 border-background shadow-sm ring-offset-2 ring-offset-background data-[state=checked]:ring-2 data-[state=checked]:ring-foreground']">
                <Check class="size-5 text-white" aria-hidden="true" />
              </RadioGroupItem>
              <Label :for="`${id}-accent-${option.value}`" class="text-center text-xs font-normal text-muted-foreground">{{ i18n.t(option.label) }}</Label>
            </div>
          </RadioGroup>
        </CardContent>
      </Card>
    </section>

  </div>
</template>
