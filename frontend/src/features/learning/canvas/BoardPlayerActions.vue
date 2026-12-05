<script setup lang="ts">
import { MessageCircleQuestion, NotebookPen, StickyNote } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'

defineProps<{ canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean; notes: number }>()
const emit = defineEmits<{ note: []; reveal: []; ask: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <div v-if="canAnnotate || showAsk || notes" class="flex shrink-0 items-center gap-1">
    <Button v-if="canAnnotate" variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasAddNote')" :title="i18n.t('canvasAddNote')" @click="emit('note')">
      <StickyNote aria-hidden="true" />
    </Button>
    <Button v-if="notes" variant="ghost" size="sm" class="gap-1 px-1.5 tabular-nums" :aria-label="i18n.t('canvasRevealNotes', { n: notes })"
      :title="i18n.t('canvasRevealNotes', { n: notes })" @click="emit('reveal')">
      <NotebookPen aria-hidden="true" />{{ notes }}
    </Button>
    <Button v-if="showAsk" variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasAskSlide')" :disabled="!canAsk" :title="i18n.t('canvasAskSlide')" @click="emit('ask')">
      <MessageCircleQuestion aria-hidden="true" />
    </Button>
  </div>
</template>
