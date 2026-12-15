<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink, RotateCw } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import SheetContent from '@/ui/SheetContent.vue'
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { Skeleton } from '@/ui/components/skeleton'
import { domainIcons as icon } from '@/ui/domainIcons'
import MaterialText from '@/ui/MaterialText.vue'
import { useI18nStore } from '@/i18n/store'
import { materialLanguage } from '@/ui/materialLanguage'
import { useCitationSheetState } from './citations'
import { useLayoutBreakpoints } from '@/ui/breakpoints'

/**
 * The section a citation names (a tutor reply's, or a board object's), opened beside the conversation and the board: a
 * side sheet at the inline start on wide screens, since the tutor sits at the inline end, and a bottom sheet on phones.
 * On wide screens the page stays usable while it is open. A collection material is in the site's content language; a
 * learner's own material has none.
 */
const i18n = useI18nStore()
const { shown, citation, section, busy, message, reader, close, retry } = useCitationSheetState()
const { tutorDock: wide } = useLayoutBreakpoints()
const details = computed(() => section.value && [section.value.edition, section.value.locator].filter(Boolean).join(' · '))
const language = computed(() => materialLanguage(section.value?.own))

function dismiss(open: boolean) {
  if (!open) close()
}
</script>

<template>
  <Sheet :open="shown" :modal="!wide" @update:open="dismiss">
    <SheetContent :side="wide ? 'left' : 'bottom'" class="gap-0 overflow-y-auto"
      :class="wide
        ? 'w-full sm:max-w-md rtl:data-[state=closed]:slide-out-to-right rtl:data-[state=open]:slide-in-from-right'
        : 'max-h-[85dvh] rounded-t-xl pb-[env(safe-area-inset-bottom)]'"
      @interact-outside="event => { if (wide) event.preventDefault() }">
      <template v-if="citation">
        <SheetHeader class="pe-10">
          <SheetTitle class="wrap-anywhere" v-bind="language">{{ section?.title ?? i18n.t('citationSheetTitle') }}</SheetTitle>
          <SheetDescription class="wrap-anywhere">
            <span v-if="citation.number !== undefined" class="sr-only">{{ i18n.t('citationSheetDescription', { number: citation.number }) }}</span>
            <span v-if="details" v-bind="language">{{ details }}</span>
          </SheetDescription>
        </SheetHeader>
        <div class="grid gap-4 px-4 pb-4">
          <div v-if="busy" class="grid gap-2" role="status" :aria-label="i18n.t('commonLoading')">
            <Skeleton class="h-4 w-full" />
            <Skeleton class="h-4 w-11/12" />
            <Skeleton class="h-4 w-4/5" />
          </div>
          <div v-else-if="message" class="grid justify-items-start gap-3" role="alert">
            <p class="text-sm text-muted-foreground">{{ i18n.t(message) }}</p>
            <Button variant="outline" size="sm" @click="retry"><RotateCw aria-hidden="true" />{{ i18n.t('commonRetry') }}</Button>
          </div>
          <template v-else-if="section">
            <!-- A section's text in its format, as the reader shows it. -->
            <MaterialText class="leading-relaxed" v-bind="language" :text="section.text" :format="section.format" />
            <div v-if="section.sourceUrl || reader" class="flex flex-wrap gap-2 border-t pt-3">
              <Button v-if="reader" variant="outline" size="sm" as-child>
                <RouterLink :to="reader" @click="close"><icon.material aria-hidden="true" />{{ i18n.t('citationOpenMaterial') }}</RouterLink>
              </Button>
              <Button v-if="section.sourceUrl" variant="ghost" size="sm" as-child>
                <a :href="section.sourceUrl" target="_blank" rel="noopener noreferrer">
                  {{ i18n.t('lectureOriginalSource') }}<ExternalLink aria-hidden="true" />
                </a>
              </Button>
            </div>
          </template>
        </div>
      </template>
    </SheetContent>
  </Sheet>
</template>
