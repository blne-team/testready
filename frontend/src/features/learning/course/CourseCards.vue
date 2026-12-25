<script setup lang="ts" generic="Listed extends Course">
import type { Course } from '@testready/shared'
import CourseCard from './CourseCard.vue'

/** Courses side by side, as many as fit. The slot says more of each. */
defineProps<{ courses: readonly Listed[]; own?: boolean }>()
defineSlots<{ default?: (props: { course: Listed }) => unknown }>()
</script>

<template>
  <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-x-5 gap-y-8">
    <li v-for="course in courses" :key="course.id"><CourseCard :course="course" :own="own"><slot :course="course" /></CourseCard></li>
  </ul>
</template>
