<script setup lang="ts">
import { onMounted } from 'vue'
import type { AttemptSummary } from '@testready/shared'
import { scoreOf } from '@/app/attempts'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import PageFrame from '@/ui/PageFrame.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { practiceApi } from './api'
import { sourceLabel } from './attemptSource'
import { examOf } from './useAttempt'
import ContentName from '@/ui/ContentName.vue'

/** Everything the learner has practised and taken here, last changed first. It stays when what it came from closes. */
const i18n = useI18nStore()
const attempts = usePagedList('items', practiceApi.history)
onMounted(attempts.load)
function score(attempt: AttemptSummary) {
  const { key, named } = scoreOf(attempt, !!examOf(attempt.source))
  return i18n.t(key, named)
}
</script>

<template>
  <PageFrame :title="i18n.t('learningRecords')">
    <PagedRows v-slot="{ rows }" :list="attempts" :empty="{ title: 'recordsEmpty', detail: 'savedEmpty' }">
      <RowList>
        <li v-for="attempt in rows" :key="attempt.id">
          <ListRow>
            <h2><ContentName>{{ attempt.title }}</ContentName></h2>
            <template #detail><span class="tabular-nums">{{ i18n.t(sourceLabel(attempt.source)) }} · <time :datetime="new Date(attempt.updatedAt).toISOString()">{{ i18n.d(attempt.updatedAt, 'dateTime') }}</time></span></template>
            <template #end>
              <p class="text-sm tabular-nums">
                <template v-if="attempt.status === 'in_progress'">{{ i18n.t('savedAnswered', { answered: attempt.answered, total: attempt.questionCount }) }}</template>
                <template v-else>
                  <span v-if="examOf(attempt.source)" class="font-medium" :class="examOf(attempt.source)!.passed ? 'text-primary' : 'text-destructive'">{{ i18n.t(examOf(attempt.source)!.passed ? 'examPassed' : 'examFailed') }} · </span>
                  {{ score(attempt) }}
                </template>
              </p>
              <Button v-if="attempt.canOpen" size="sm" class="pointer-coarse:h-11" :variant="attempt.status === 'in_progress' ? 'default' : 'outline'" as-child>
                <RouterLink :to="{ name: 'attempt', params: { attemptId: attempt.id } }">{{ i18n.t(attempt.status === 'in_progress' ? 'savedResume' : 'savedReview') }}</RouterLink>
              </Button>
              <span v-else class="text-sm text-muted-foreground">{{ i18n.t('recordsClosed') }}</span>
            </template>
          </ListRow>
        </li>
      </RowList>
    </PagedRows>
  </PageFrame>
</template>
