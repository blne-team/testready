<script setup lang="ts">
import { toRef } from 'vue'
import { MessageCircleQuestion } from '@lucide/vue'
import type { BoardObjectOf } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { useTaughtPlayback } from '../board/useTaughtPlayback'
import LessonPageView from '../lesson/LessonPageView.vue'
import LessonPlayer from '../lesson/LessonPlayer.vue'
import { textLanguage } from '../objects/language'

const props = defineProps<{ item: BoardObjectOf<'lesson', 'board'>; canAsk: boolean; proposed: boolean }>()
const emit = defineEmits<{ ask: [step: number, total: number] }>()
const i18n = useI18nStore()
const { playback, page } = useTaughtPlayback(toRef(props, 'item'), props.proposed)
function ask() {
  if (!props.canAsk || !playback.applied.value) return
  playback.settle()
  emit('ask', playback.applied.value, playback.total.value)
}
</script>

<template>
  <div class="min-w-0">
    <LessonPageView v-bind="textLanguage(item.lang)" :page="page" :board="playback.board.value" :selected="[]" @select="ask" />
    <LessonPlayer :playback="playback" :lang="item.lang" contained />
    <Button v-if="canAsk" :disabled="!playback.applied.value" variant="outline" size="sm" class="mt-1 pointer-coarse:h-11" @click="ask">
      <MessageCircleQuestion aria-hidden="true" />{{ i18n.t('boardAskStep') }}
    </Button>
  </div>
</template>
