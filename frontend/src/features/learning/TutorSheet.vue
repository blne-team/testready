<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { useI18nStore } from '@/i18n/store'

/** Holds the tutor for a course or notebook page: beside the page on wide screens, from the bottom on phones. */
const open = defineModel<boolean>('open', { required: true })
const wide = useMediaQuery('(min-width: 64rem)')
const i18n = useI18nStore()
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent :side="wide ? 'right' : 'bottom'" class="gap-0 overflow-hidden p-0 [&>button]:hidden"
      :class="wide ? 'w-full sm:max-w-xl' : 'h-[90dvh] rounded-t-xl'">
      <SheetHeader class="sr-only">
        <SheetTitle>{{ i18n.t('workspaceTutorTitle') }}</SheetTitle>
        <SheetDescription>{{ i18n.t('workspaceTutorConversation') }}</SheetDescription>
      </SheetHeader>
      <slot />
    </SheetContent>
  </Sheet>
</template>
