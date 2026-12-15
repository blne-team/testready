<script setup lang="ts">
import { computed } from 'vue'
import { useWindowSize } from '@vueuse/core'
import { History } from '@lucide/vue'
import SidebarToggle from '@/app/SidebarToggle.vue'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'
import type { LearningConversation } from './conversations/useLearningConversation'

/** The board presents the conversation. Its header toggles the active thread without losing the draft. */
const props = defineProps<{ canAsk: boolean; tutor: LearningConversation }>()
defineSlots<{ title: () => unknown; actions?: () => unknown; toolbar?: () => unknown; board: () => unknown }>()
const { conversation, tutorOpen } = props.tutor
const i18n = useI18nStore()
// Some keyboards shrink only the visual viewport. Leave their height below the board and its controls.
const { height: layoutHeight } = useWindowSize()
const { height: visibleHeight } = useWindowSize({ type: 'visual' })
const keyboard = computed(() => `${Math.max(0, layoutHeight.value - visibleHeight.value)}px`)
</script>

<template>
  <div class="study flex h-full min-h-0 flex-1 flex-col">
    <header class="flex h-12 shrink-0 items-center gap-1 border-b bg-background px-2 sm:px-3">
      <SidebarToggle />
      <div class="min-w-0 flex-1 px-1"><slot name="title" /></div>
      <slot name="actions" />
      <Button v-if="canAsk || conversation.openId.value" :variant="tutorOpen ? 'secondary' : 'ghost'" size="sm"
        class="pointer-coarse:size-11 sm:pointer-coarse:w-auto" :aria-expanded="tutorOpen" :aria-label="i18n.t('boardTutorHistory')"
        :title="i18n.t('boardTutorHistory')" @click="tutorOpen = !tutorOpen">
        <History aria-hidden="true" /><span class="hidden sm:inline">{{ i18n.t('boardTutorHistory') }}</span>
      </Button>
    </header>
    <slot name="toolbar" />
    <slot name="board" />
  </div>
</template>

<style scoped>
.study { padding-bottom: v-bind(keyboard); }
</style>
