<script setup lang="ts">
import { computed } from 'vue'
import { learningLimits, type LearningOverview } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { latestCompletedCheckpoints } from '../overview/checkpointResults'
import { learnerOutline, syllabusModules } from '../overview/outline'
import PathModule from './PathModule.vue'

/**
 * A learning as one path through its modules, with the learner's place on it. A long one opens at the module they are in,
 * and the rest are a line each.
 */
const props = defineProps<{ overview: LearningOverview; here?: string }>()
const emit = defineEmits<{ locked: [lecture: string] }>()
const i18n = useI18nStore()
const checkpoints = computed(() => latestCompletedCheckpoints(props.overview.attempts))
/** Every module with its lectures, numbered from 1 through the whole learning. */
const modules = computed(() => {
  const outline = learnerOutline(props.overview)
  let number = 0
  return syllabusModules(outline.modules, outline.lectures).map(module => ({ ...module, lectures: module.lectures.map(lecture => ({ ...lecture, number: ++number })) })).filter(module => module.lectures.length)
})
const short = computed(() => modules.value.reduce((sum, module) => sum + module.lectures.length, 0) <= learningLimits.pathWhole)
const at = computed(() => Math.max(0, modules.value.findIndex(module => module.lectures.some(lecture => lecture.id === props.here))))
</script>

<template>
  <p v-if="!modules.length" class="text-sm text-muted-foreground">{{ i18n.t('learningOutlineEmpty') }}</p>
  <div v-else class="grid gap-3">
    <PathModule v-for="(module, index) in modules" :key="module.id" :learning-id="overview.id" :module="module" :here="here" :checkpoints="checkpoints" :start-open="short || index === at" @locked="emit('locked', $event)" />
  </div>
</template>
