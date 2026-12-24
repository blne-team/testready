<script setup lang="ts">
import { nextTick, ref, useId } from 'vue'
import { useRoute } from 'vue-router'
import { Check } from '@lucide/vue'
import type { AccountSignInMethods } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { Label } from '@/ui/components/label'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Separator } from '@/ui/components/separator'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import PageHeader from '@/ui/PageHeader.vue'
import { accents, themes, useTheme, type AccentColor, type Theme } from '@/ui/theme'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import SignInMethods from './SignInMethods.vue'
import { accountApi } from './api'

/**
 * What belongs to the person whatever organization they are in: how they sign in, and how the site looks on this device
 * (its theme and accent; the interface language is chosen from the header).
 */
const i18n = useI18nStore()
const route = useRoute()
const id = useId()
const { theme, accent } = useTheme()
const methods = ref<AccountSignInMethods>()
const loading = useRequestTask()

function load() {
  return loading.run(async signal => {
    const loaded = await accountApi.signInMethods(signal)
    if (signal.aborted) return
    methods.value = loaded
    // The sign-in section appears once it loads, after the router's scroll to a linked section.
    await nextTick()
    if (route.hash) document.getElementById(route.hash.slice(1))?.scrollIntoView()
  }, 'settingsLoadError')
}
void load()
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-8">
    <PageHeader :title="i18n.t('settingsTitle')" />
    <LoadingState v-if="loading.busy.value && !methods" />
    <WorkspaceNotice v-if="loading.message.value" tone="error" :text="i18n.t(loading.message.value)">
      <Button variant="outline" size="sm" :disabled="loading.busy.value" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>

    <SignInMethods v-if="methods" v-model:passkeys="methods.passkeys" v-model:identities="methods.identities" />

    <section id="appearance" class="scroll-mt-[calc(var(--site-header-height)+1rem)] space-y-3" :aria-labelledby="`${id}-appearance`">
      <h2 :id="`${id}-appearance`" class="text-lg font-semibold">{{ i18n.t('settingsAppearanceHeading') }}</h2>
      <Card class="gap-0 py-0">
        <CardContent class="flex flex-wrap items-center justify-between gap-4 py-5">
          <span :id="`${id}-theme`" class="text-sm font-medium">{{ i18n.t('settingsTheme') }}</span>
          <!-- Full width on a phone, where each choice shrinks and its label wraps, so every locale's labels fit. -->
          <ToggleGroup type="single" variant="outline" :model-value="theme" :aria-labelledby="`${id}-theme`" class="w-full sm:w-fit"
            @update:model-value="value => value && (theme = value as Theme)">
            <ToggleGroupItem v-for="option in themes" :key="option.value" :value="option.value"
              class="h-auto min-h-9 flex-auto shrink py-1.5 whitespace-normal sm:flex-none data-[state=on]:bg-secondary data-[state=on]:text-secondary-foreground">
              <component :is="option.icon" aria-hidden="true" />{{ i18n.t(option.label) }}
            </ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
        <Separator />
        <CardContent class="space-y-4 py-5">
          <span :id="`${id}-accent`" class="text-sm font-medium">{{ i18n.t('settingsAccentColor') }}</span>
          <RadioGroup :model-value="accent" class="flex flex-wrap gap-4" :aria-labelledby="`${id}-accent`"
            @update:model-value="value => accent = value as AccentColor">
            <div v-for="option in accents" :key="option.value" class="flex w-20 flex-col items-center gap-2">
              <RadioGroupItem :id="`${id}-accent-${option.value}`" :value="option.value" :data-accent="option.value"
                class="grid size-10 place-items-center border-2 border-background bg-accent-source shadow-sm ring-offset-2 ring-offset-background data-[state=checked]:ring-2 data-[state=checked]:ring-foreground dark:bg-accent-source">
                <Check class="size-5 text-accent-source-foreground" aria-hidden="true" />
              </RadioGroupItem>
              <Label :for="`${id}-accent-${option.value}`" class="text-center text-xs font-normal text-muted-foreground">{{ i18n.t(option.label) }}</Label>
            </div>
          </RadioGroup>
        </CardContent>
      </Card>
    </section>

  </div>
</template>
