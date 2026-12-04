<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { ExternalLink } from '@lucide/vue'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { Spinner } from '@/ui/components/spinner'
import { useI18nStore } from '@/i18n/store'

/** Reads a material in the app: its sections' text in a sheet over the page. */
defineProps<{ title?: string; details?: string; sections?: { locator: string; text: string }[]; sourceUrl?: string; lang?: string }>()
const open = defineModel<boolean>('open', { required: true })
const wide = useMediaQuery('(min-width: 64rem)')
const i18n = useI18nStore()
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent :side="wide ? 'right' : 'bottom'" class="gap-0 p-0" :class="wide ? 'w-full sm:max-w-xl' : 'h-[90dvh] rounded-t-xl'">
      <SheetHeader class="border-b pe-12" :lang="lang" dir="auto">
        <SheetTitle class="wrap-anywhere">{{ title }}</SheetTitle>
        <SheetDescription>{{ details || i18n.t('notebookMaterial') }}</SheetDescription>
      </SheetHeader>
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-sm leading-relaxed" :lang="lang" dir="auto">
        <p v-if="!sections" class="flex items-center gap-2 text-muted-foreground" role="status"><Spinner aria-hidden="true" />{{ i18n.t('learningLoading') }}</p>
        <section v-for="(section, index) in sections" :key="index" class="mb-5 last:mb-0">
          <h3 v-if="section.locator" class="mb-1 text-xs font-medium text-muted-foreground">{{ section.locator }}</h3>
          <p class="whitespace-pre-wrap wrap-anywhere">{{ section.text }}</p>
        </section>
        <a v-if="sourceUrl" :href="sourceUrl" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex items-center gap-1 text-primary underline underline-offset-2">
          {{ i18n.t('lessonOriginalSource') }}<ExternalLink class="size-3.5" aria-hidden="true" />
        </a>
      </div>
    </SheetContent>
  </Sheet>
</template>
