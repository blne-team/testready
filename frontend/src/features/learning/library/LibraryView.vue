<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { StudiedLearning } from '@testready/shared'
import { readLearnings } from '@/app/learnings'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/grouped'
import LearningRow from '../LearningRow.vue'

/** Everything the learner can study, by collection, and the learnings they made themselves. */
const i18n = useI18nStore()
const learnings = usePagedList('items', readLearnings)
onMounted(learnings.load)
const own = computed(() => ({ id: 'own', title: i18n.t('learningOwn') }))
const groupOf = (learning: StudiedLearning) => learning.owned ? own.value : { id: learning.collectionId, title: learning.collectionTitle }
</script>

<template>
  <PageFrame :title="i18n.t('learningPlural')">
    <PagedRows v-slot="{ rows }" :list="learnings" :empty="{ title: 'learningEmptyTitle', detail: 'learningEmptyLibrary' }">
      <!-- What the learner made comes last, together, whichever collections it was made from. -->
      <PageSection v-for="{ group, rows: listed } in grouped([...rows.filter(row => !row.owned), ...rows.filter(row => row.owned)], groupOf)" :key="group.id">
        <template #title><bdi>{{ group.title }}</bdi></template>
        <RowList><li v-for="learning in listed" :key="learning.id"><LearningRow :learning="learning" /></li></RowList>
      </PageSection>
    </PagedRows>
  </PageFrame>
</template>
