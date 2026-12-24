<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { learningPage, learningTrail } from '@/app/courses'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import PageFrame from '@/ui/PageFrame.vue'
import { useLearning } from './learningContext'
import LearningNext from './LearningNext.vue'
import LearningParts from './LearningParts.vue'
import { provideLecturePictures } from './lecturePictures'
import { placeOf } from './outline'

/** A learning path's own page, for a course that has several. The only path of a course is on the course's page, which its address leads to. */
const { overview, reload } = useLearning()
const i18n = useI18nStore()
const router = useRouter()
provideLecturePictures()
const place = computed(() => placeOf(overview.value))
onMounted(() => { if (place.value.alone) void router.replace(learningPage(place.value)) })
</script>

<template>
  <PageFrame v-if="!place.alone" :trail="learningTrail(place, i18n.t).slice(0, -1)" :title="overview.title" content>
    <template v-if="overview.owned" #above>{{ i18n.t('learningMadeByYou') }}</template>
    <template #below>
      <MarkdownText v-if="overview.description" :text="overview.description" class="max-w-prose" v-bind="i18n.content" />
      <LearningNext :overview="overview" />
    </template>
    <LearningParts :overview="overview" @opened="reload" />
  </PageFrame>
</template>
