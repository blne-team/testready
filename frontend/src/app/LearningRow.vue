<script setup lang="ts">
import type { StudiedLearning } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ProgressBar from '@/ui/ProgressBar.vue'
import ContentName from '@/ui/ContentName.vue'

/** A learning in a list: where it is from, and how far the learner is. */
defineProps<{ learning: StudiedLearning }>()
const i18n = useI18nStore()
</script>

<template>
  <RouterLink :to="{ name: 'learning', params: { learningId: learning.id } }"
    class="flex min-h-16 flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
    <span class="grid min-w-0 flex-1 basis-64 gap-0.5">
      <span class="font-medium wrap-anywhere"><ContentName>{{ learning.title }}</ContentName></span>
      <span class="text-sm text-muted-foreground"><template v-if="learning.owned">{{ i18n.t('learningMadeByYou') }}</template><ContentName v-else>{{ learning.collectionTitle }}</ContentName></span>
    </span>
    <span v-if="learning.lectures" class="grid w-full gap-1.5 sm:w-52">
      <ProgressBar :value="learning.completed" :max="learning.lectures" :label="i18n.t('learningProgress')" />
      <span class="text-xs text-muted-foreground tabular-nums">{{ i18n.t('learningLectureCount', { done: learning.completed }, learning.lectures) }}</span>
    </span>
  </RouterLink>
</template>
