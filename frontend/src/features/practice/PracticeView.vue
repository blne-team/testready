<script setup lang="ts">
import { onMounted } from 'vue'
import { ChevronRight, Lock } from '@lucide/vue'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/grouped'
import { Badge } from '@/ui/components/badge'
import { practiceApi } from './api'
import ContentName from '@/ui/ContentName.vue'

/** The practice sets a learner can work on, by collection: what waits in each, and what they have not finished. */
const i18n = useI18nStore()
const sets = usePagedList('items', practiceApi.sets)
onMounted(sets.load)
</script>

<template>
  <PageFrame :title="i18n.t('savedPracticeTitle')">
    <PagedRows v-slot="{ rows }" :list="sets" :empty="{ title: 'practiceEmpty', detail: 'practiceEmptyDetail' }">
      <PageSection v-for="{ group, rows: listed } in grouped(rows, set => set.collection)" :key="group.id">
        <template #title><ContentName>{{ group.title }}</ContentName></template>
        <RowList>
          <li v-for="set in listed" :key="set.id">
            <ListRow :to="{ name: 'practice-set', params: { setId: set.id } }">
              <ContentName>{{ set.title }}</ContentName>
              <template #detail><span class="tabular-nums">
                {{ i18n.t('catalogQuestionCount', set.questionCount) }}<template v-if="set.running"> · {{ i18n.t('savedAnswered', { answered: set.running.answered, total: set.running.questionCount }) }}</template>
              </span></template>
              <template #end>
                <Badge v-if="set.paid" variant="secondary"><Lock aria-hidden="true" />{{ i18n.t('paidContentBadge') }}</Badge>
                <Badge v-else-if="set.mistakeCount" class="bg-attention text-attention-foreground">{{ i18n.t('practiceMistakeCount', { n: set.mistakeCount }) }}</Badge>
                <ChevronRight class="size-5 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
              </template>
            </ListRow>
          </li>
        </RowList>
      </PageSection>
    </PagedRows>
  </PageFrame>
</template>
