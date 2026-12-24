<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { StudiedLearning } from '@testready/shared'
import LearningRow from '@/app/LearningRow.vue'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/grouped'
import PageHeader from '@/ui/PageHeader.vue'
import { studyApi } from '../studyApi'

/** Everything the learner can study, by collection, and the learnings they made themselves. */
const i18n = useI18nStore()
const learnings = usePagedList('items', studyApi.learnings)
onMounted(learnings.load)
const own = computed(() => ({ id: 'own', title: i18n.t('learningOwn') }))
const groupOf = (learning: StudiedLearning) => learning.owned ? own.value : { id: learning.collectionId, title: learning.collectionTitle }
</script>

<template>
  <div class="grid gap-7">
    <PageHeader :title="i18n.t('learningPlural')" />
    <PagedRows v-slot="{ rows }" :list="learnings" :empty="{ title: 'learningEmptyTitle', detail: 'learningEmptyLibrary' }">
      <!-- What the learner made comes last, together, whichever collections it was made from. -->
      <section v-for="{ group, rows: listed } in grouped([...rows.filter(row => !row.owned), ...rows.filter(row => row.owned)], groupOf)" :key="group.id" class="grid gap-3">
        <h2 class="text-lg font-semibold"><bdi>{{ group.title }}</bdi></h2>
        <ul class="divide-y rounded-xl border"><li v-for="learning in listed" :key="learning.id"><LearningRow :learning="learning" /></li></ul>
      </section>
    </PagedRows>
  </div>
</template>
