<script setup lang="ts">
import { computed } from 'vue'
import type { AssistantChange } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import ChangeCard from './ChangeCard.vue'
import { useAssistant } from '../useAssistant'

/** What an answer changed, a card each, and taking all of it back: the last first, since what was made later may lie in what was made before. */
const props = defineProps<{ changes: readonly AssistantChange[]; writing?: boolean }>()
const i18n = useI18nStore()
const assistant = useAssistant()
const undoable = computed(() => props.changes.filter(change => change.undo).reverse())
const message = computed(() => assistant.refused(props.changes, true))
</script>

<template>
  <div class="grid gap-2">
    <ul class="grid gap-2" :aria-label="i18n.t('assistantChanges')"><li v-for="change in changes" :key="change.id"><ChangeCard :change="change" /></li></ul>
    <Button v-if="!writing && undoable.length > 1" type="button" variant="ghost" size="sm" class="justify-self-end pointer-coarse:h-11" :disabled="assistant.busy" @click="assistant.settle({ changes: undoable, how: 'undo' })">{{ i18n.t('changeUndoAll') }}</Button>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
  </div>
</template>
