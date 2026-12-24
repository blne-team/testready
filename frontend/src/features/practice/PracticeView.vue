<script setup lang="ts">
import { onMounted } from 'vue'
import { ChevronRight, Lock } from '@lucide/vue'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/grouped'
import PageHeader from '@/ui/PageHeader.vue'
import { Badge } from '@/ui/components/badge'
import { practiceApi } from './api'
import ContentName from '@/ui/ContentName.vue'

/** The practice sets a learner can work on, by collection: what waits in each, and what they have not finished. */
const i18n = useI18nStore()
const sets = usePagedList('items', practiceApi.sets)
onMounted(sets.load)
</script>

<template>
  <div class="grid gap-7">
    <PageHeader :title="i18n.t('savedPracticeTitle')" />
    <PagedRows v-slot="{ rows }" :list="sets" :empty="{ title: 'practiceEmpty', detail: 'practiceEmptyDetail' }">
      <section v-for="{ group, rows: listed } in grouped(rows, set => set.collection)" :key="group.id" class="grid gap-3">
        <h2 class="text-lg font-semibold"><ContentName>{{ group.title }}</ContentName></h2>
        <ul class="divide-y rounded-xl border">
          <li v-for="set in listed" :key="set.id">
            <RouterLink :to="{ name: 'practice-set', params: { setId: set.id } }"
              class="flex min-h-16 items-center gap-4 px-4 py-3 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <span class="grid min-w-0 flex-1 gap-1">
                <span class="font-medium wrap-anywhere"><ContentName>{{ set.title }}</ContentName></span>
                <span class="text-sm text-muted-foreground tabular-nums">
                  {{ i18n.t('catalogQuestionCount', set.questionCount) }}<template v-if="set.running"> · {{ i18n.t('savedAnswered', { answered: set.running.answered, total: set.running.questionCount }) }}</template>
                </span>
              </span>
              <Badge v-if="set.paid" variant="secondary"><Lock aria-hidden="true" />{{ i18n.t('paidContentBadge') }}</Badge>
              <Badge v-else-if="set.mistakeCount" class="bg-attention text-attention-foreground">{{ i18n.t('practiceMistakeCount', { n: set.mistakeCount }) }}</Badge>
              <ChevronRight class="size-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </section>
    </PagedRows>
  </div>
</template>
