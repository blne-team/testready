<script setup lang="ts">
import { computed } from 'vue'
import type { LearningOverview } from '@testready/shared'
import { scoreOf } from '@/app/attempts'
import PageSection from '@/ui/PageSection.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import ContentName from '@/ui/ContentName.vue'

/** The learner's latest checkpoint attempts in a learning, newest first. */
const props = defineProps<{ overview: LearningOverview }>()
const i18n = useI18nStore()
const titles = computed(() => new Map(props.overview.lectures.map(lecture => [lecture.id, lecture.title])))
</script>

<template>
  <PageSection :title="i18n.t('learningCheckpointResults')">
    <RowList>
      <li v-for="attempt in overview.attempts" :key="attempt.id">
        <ListRow>
          <ContentName>{{ titles.get(attempt.lectureId) }}</ContentName>
          <template #detail><span class="tabular-nums">
            {{ attempt.status === 'completed' ? i18n.t(scoreOf(attempt).key, scoreOf(attempt).named) : i18n.t('learningAnswered', { done: attempt.answered, total: attempt.questionCount }) }}
            · <time :datetime="new Date(attempt.updatedAt).toISOString()">{{ i18n.d(attempt.updatedAt, 'dateTime') }}</time>
          </span></template>
          <template #end>
            <Button variant="outline" size="sm" class="pointer-coarse:h-11" as-child>
              <RouterLink :to="{ name: 'attempt', params: { attemptId: attempt.id } }">{{ i18n.t(attempt.status === 'completed' ? 'savedReview' : 'savedResume') }}</RouterLink>
            </Button>
          </template>
        </ListRow>
      </li>
    </RowList>
  </PageSection>
</template>
