<script setup lang="ts">
import { Check, Plus } from '@lucide/vue'
import { ref } from 'vue'
import type { Course } from '@testready/shared'
import { useHomeChoice } from '@/app/content/homeChoice'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'

/** Whether a course is on the person's Home, which they change at once. */
const props = defineProps<{ course: Pick<Course, 'id' | 'title' | 'home'> }>()
const i18n = useI18nStore()
const home = useHomeChoice()
const busy = ref(false)

async function choose() {
  busy.value = true
  await home.choose(props.course.id, !props.course.home)
  busy.value = false
}
</script>

<template>
  <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="busy" :aria-pressed="course.home" @click="choose">
    <component :is="course.home ? Check : Plus" aria-hidden="true" />{{ i18n.t(course.home ? 'courseOnHome' : 'courseAdd') }}<span class="sr-only">: {{ course.title }}</span>
  </Button>
</template>
