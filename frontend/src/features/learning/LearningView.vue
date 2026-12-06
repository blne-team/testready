<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AreaLayout from '@/app/AreaLayout.vue'
import { useI18nStore } from '@/i18n/store'
import LearningBreadcrumb from './LearningBreadcrumb.vue'
import LearningLoadNotice from './LearningLoadNotice.vue'
import LearningSidebar from './LearningSidebar.vue'
import { materialKey } from './materialKey'
import { provideLearningOverview, useLearningAccess } from './learningContext'
import { overviewRoute } from './routes'
import { useLearningStore } from './store'
import { useLearningResource } from './useLearningResource'

const props = defineProps<{ learningId: string }>()
const route = useRoute()
const i18n = useI18nStore()
const store = useLearningStore()
const { canUseBoards, canAsk } = useLearningAccess()
// A learning opened before shows at once while it reloads; a failed reload replaces it with the reason.
const { failure, message, load } = useLearningResource(signal => store.loadOverview(props.learningId, signal))
const overview = computed(() => message.value ? undefined : store.overview(props.learningId))
provideLearningOverview(overview)

const study = computed(() => route.meta.layout === 'study')
const lectureId = computed(() => route.params.lectureId as string | undefined)
const boardId = computed(() => route.params.boardId as string | undefined)
const readMaterial = computed(() => {
  if (route.name === 'learning-material') return overview.value?.sections.find(item => materialKey(item) === route.params.key)?.title
  if (route.name === 'learning-own-material') return overview.value?.materials.find(item => item.id === route.params.id)?.title
})
const subpage = computed(() => route.name === 'learning-records' ? i18n.t('learningCheckpointResults') : readMaterial.value)
const trail = computed(() => [
  { label: i18n.t('learningTitle'), to: { name: 'learning' } },
  ...(subpage.value && overview.value ? [{ label: overview.value.title, to: overviewRoute(props.learningId), lang: i18n.contentLocale }] : []),
])
const childKey = computed(() => lectureId.value ?? boardId.value ??
  (route.name === 'learning-chat' ? 'chat' : route.path))
</script>

<template>
  <AreaLayout :label="i18n.t('learningTitle')" :collapsed="study" :fill="study">
    <template #sidebar>
      <LearningSidebar :overview="overview" :learning-id="learningId" :lecture-id="lectureId" :board-id="boardId"
        :can-use-boards="canUseBoards" :can-ask="canAsk" />
    </template>
    <template v-if="!study" #toolbar>
      <LearningBreadcrumb :trail="trail" :current="subpage ?? overview?.title ?? i18n.t('learningTitle')"
        :current-lang="route.name === 'learning-records' ? undefined : i18n.contentLocale" />
    </template>
    <LearningLoadNotice v-if="!overview"
      :unavailable="failure?.status === 404" :message="message" @retry="load" />
    <div v-else :class="study ? 'flex min-h-0 flex-1 flex-col' : 'mx-auto w-full max-w-6xl'">
      <RouterView :key="childKey" />
    </div>
  </AreaLayout>
</template>
