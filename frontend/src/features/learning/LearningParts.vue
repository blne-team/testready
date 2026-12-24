<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LearningOverview, PaidContent } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import PageSection from '@/ui/PageSection.vue'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'
import CheckpointResults from './CheckpointResults.vue'
import MistakesPanel from './MistakesPanel.vue'
import { nextLecture } from './outline'
import LearningPath from './path/LearningPath.vue'

/**
 * A learning as the learner works through it, on its own page or its course's: its path, what they got wrong and how their
 * checkpoints went. The slot is for what stands beside the path.
 */
const props = defineProps<{ overview: LearningOverview }>()
const i18n = useI18nStore()
/** The paid content the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)
const next = computed(() => nextLecture(props.overview))
</script>

<template>
  <div class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_17rem] lg:grid-rows-[auto_1fr]">
    <!-- Before the path, which can be long, wherever they do not stand side by side. -->
    <MistakesPanel class="lg:col-start-2" :learning-id="overview.id" :count="overview.mistakes" />
    <div class="grid min-w-0 gap-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
      <PageSection :title="i18n.t('learningPath')">
        <LearningPath :overview="overview" :here="next?.id" @paid="paid = overview.paid" />
      </PageSection>
      <CheckpointResults v-if="overview.attempts.length" :overview="overview" />
    </div>
    <div v-if="$slots.default" class="grid min-w-0 gap-8 lg:col-start-2"><slot /></div>
    <PaidContentDialog v-model="paid" />
  </div>
</template>
