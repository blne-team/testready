<script setup lang="ts">
import type { StudiedLearning } from '@testready/shared'
import ListRow from '@/ui/lists/ListRow.vue'
import { useI18nStore } from '@/i18n/store'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import ContentName from '@/ui/text/ContentName.vue'

/** A learning in a list: where it is from, and how far the learner is. */
defineProps<{ learning: StudiedLearning }>()
const i18n = useI18nStore()
</script>

<template>
  <ListRow :to="{ name: 'learning', params: { learningId: learning.id } }">
    <ContentName>{{ learning.title }}</ContentName>
    <template #detail><template v-if="learning.owned">{{ i18n.t('learningMadeByYou') }}</template><ContentName v-else>{{ learning.collectionTitle }}</ContentName></template>
    <template v-if="learning.lectures" #end>
      <span class="grid w-full gap-1.5 sm:w-52">
        <ProgressBar :value="learning.completed" :max="learning.lectures" :label="i18n.t('learningProgress')" />
        <span class="text-xs text-muted-foreground tabular-nums">{{ i18n.t('learningLectureCount', { done: learning.completed }, learning.lectures) }}</span>
      </span>
    </template>
  </ListRow>
</template>
