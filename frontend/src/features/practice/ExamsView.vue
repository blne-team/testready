<script setup lang="ts">
import { onMounted } from 'vue'
import { readList } from '@/app/courses'
import ExamRows from '@/app/ExamRows.vue'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/grouped'
import ContentName from '@/ui/ContentName.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import { Button } from '@/ui/components/button'

/** The exams of the courses on the learner's Home. Explore has the others. */
const i18n = useI18nStore()
const exams = usePagedList('items', readList('exams', { home: true }))
onMounted(exams.load)
</script>

<template>
  <PageFrame :title="i18n.t('navExams')" :description="i18n.t('examIntro')">
    <template #actions><Button variant="outline" as-child><RouterLink :to="{ name: 'explore', query: { kind: 'exams' } }">{{ i18n.t('exploreMore') }}</RouterLink></Button></template>
    <PagedRows v-slot="{ rows }" :list="exams" :empty="{ title: 'examEmpty', detail: 'courseItemsEmpty' }">
      <PageSection v-for="{ group, rows: listed } in grouped(rows, exam => exam.collection)" :key="group.id">
        <template #title><RouterLink class="hover:underline" :to="{ name: 'course', params: { courseId: group.id } }"><ContentName>{{ group.title }}</ContentName></RouterLink></template>
        <ExamRows :exams="listed" @changed="exams.load" />
      </PageSection>
    </PagedRows>
  </PageFrame>
</template>
