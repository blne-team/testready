<script setup lang="ts">
import { onMounted } from 'vue'
import type { AttemptSummary } from '@testready/shared'
import { scoreOf } from '@/app/attempts'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import PageHeader from '@/ui/PageHeader.vue'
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
  <div class="grid gap-7">
    <PageHeader :title="i18n.t('learningRecords')" />
    <PagedRows v-slot="{ rows }" :list="attempts" :empty="{ title: 'recordsEmpty', detail: 'savedEmpty' }">
      <ul class="divide-y rounded-xl border">
        <li v-for="attempt in rows" :key="attempt.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4">
          <div class="grid min-w-0 flex-1 basis-64 gap-1">
            <h2 class="font-medium wrap-anywhere"><ContentName>{{ attempt.title }}</ContentName></h2>
            <p class="text-sm text-muted-foreground tabular-nums">
              {{ i18n.t(sourceLabel(attempt.source)) }} · <time :datetime="new Date(attempt.updatedAt).toISOString()">{{ i18n.d(attempt.updatedAt, 'dateTime') }}</time>
            </p>
          </div>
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
        </li>
      </ul>
    </PagedRows>
  </div>
</template>
