<script setup lang="ts">
import { courseList } from '@/app/content/courses'
import { useList } from '@/app/requests/data'
import ExamRows from '@/app/content/ExamRows.vue'
import PagedRows from '@/app/requests/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import { grouped } from '@/ui/lists/grouped'
import ContentName from '@/ui/text/ContentName.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import PageSection from '@/ui/page/PageSection.vue'
import { Button } from '@/ui/components/button'

/** The exams of the courses on the learner's Home. Explore has the others. */
const i18n = useI18nStore()
const exams = useList(() => courseList('exams', { home: true }))
</script>

<template>
  <PageFrame :title="i18n.t('navExams')" :description="i18n.t('examIntro')">
    <template #actions><Button variant="outline" as-child><RouterLink :to="{ name: 'explore', query: { kind: 'exams' } }">{{ i18n.t('exploreMore') }}</RouterLink></Button></template>
    <PagedRows v-slot="{ rows }" :list="exams" :empty="{ title: 'examEmpty', detail: 'courseItemsEmpty' }">
      <PageSection v-for="{ group, rows: listed } in grouped(rows, exam => exam.collection)" :key="group.id">
        <template #title><RouterLink class="hover:underline" :to="{ name: 'course', params: { courseId: group.id } }"><ContentName>{{ group.title }}</ContentName></RouterLink></template>
        <ExamRows :exams="listed" />
      </PageSection>
    </PagedRows>
  </PageFrame>
</template>
