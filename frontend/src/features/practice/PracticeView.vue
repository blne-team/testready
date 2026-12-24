<script setup lang="ts">
import { onMounted } from 'vue'
import { readList } from '@/app/courses'
import SetRows from '@/app/SetRows.vue'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/grouped'
import ContentName from '@/ui/ContentName.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import { Button } from '@/ui/components/button'

/** The practice sets of the courses on the learner's Home. Explore has the others. */
const i18n = useI18nStore()
const sets = usePagedList('items', readList('sets', { home: true }))
onMounted(sets.load)
</script>

<template>
  <PageFrame :title="i18n.t('savedPracticeTitle')" :description="i18n.t('practiceIntro')">
    <template #actions><Button variant="outline" as-child><RouterLink :to="{ name: 'explore', query: { kind: 'sets' } }">{{ i18n.t('exploreMore') }}</RouterLink></Button></template>
    <PagedRows v-slot="{ rows }" :list="sets" :empty="{ title: 'practiceEmpty', detail: 'courseItemsEmpty' }">
      <PageSection v-for="{ group, rows: listed } in grouped(rows, set => set.collection)" :key="group.id">
        <template #title><RouterLink class="hover:underline" :to="{ name: 'course', params: { courseId: group.id } }"><ContentName>{{ group.title }}</ContentName></RouterLink></template>
        <SetRows :sets="listed" />
      </PageSection>
    </PagedRows>
  </PageFrame>
</template>
