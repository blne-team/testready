<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import type { LearnerSet } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import LockedBadge from '@/ui/notices/LockedBadge.vue'
import RowList from '@/ui/lists/RowList.vue'
import { Badge } from '@/ui/components/badge'

/** Practice sets, wherever they are listed: what waits in each, and what the learner has not finished. `course` names where each is from. */
defineProps<{ sets: readonly LearnerSet[]; course?: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <RowList>
    <li v-for="set in sets" :key="set.id">
      <ListRow :to="{ name: 'practice-set', params: { setId: set.id } }">
        <ContentName>{{ set.title }}</ContentName>
        <template #detail><span class="tabular-nums">
          <template v-if="course"><ContentName>{{ set.collection.title }}</ContentName> · </template>{{ i18n.t('catalogQuestionCount', set.questionCount) }}<template v-if="set.running"> · {{ i18n.t('savedAnswered', { answered: set.running.answered, total: set.running.questionCount }) }}</template>
        </span></template>
        <template #end>
          <LockedBadge v-if="set.locked" />
          <Badge v-else-if="set.mistakeCount" class="bg-attention text-attention-foreground">{{ i18n.t('practiceMistakeCount', { n: set.mistakeCount }) }}</Badge>
          <ChevronRight class="size-5 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
        </template>
      </ListRow>
    </li>
  </RowList>
</template>
