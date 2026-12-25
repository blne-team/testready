<script setup lang="ts">
import { computed } from 'vue'
import type { Course } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

/** How much there is in a course for the person, leaving out what there is none of. */
const props = defineProps<{ counts: Course['counts'] }>()
const i18n = useI18nStore()
const words = { lectures: 'weekLectures', sets: 'courseSets', exams: 'courseExams', materials: 'courseMaterials' } as const
const said = computed(() => (Object.keys(words) as (keyof typeof words)[]).filter(kind => props.counts[kind]).map(kind => i18n.t(words[kind], props.counts[kind])).join(' · '))
</script>

<template><p class="text-muted-foreground tabular-nums">{{ said || i18n.t('courseNothing') }}</p></template>
