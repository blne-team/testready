<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AreaLayout from '@/app/AreaLayout.vue'
import { placeKey } from '@/app/place'
import CitationSheet from '@/tutor/CitationSheet.vue'
import { provideCitationSheet } from '@/tutor/citations'
import { useI18nStore } from '@/i18n/store'
import LearningBreadcrumb from './LearningBreadcrumb.vue'
import LearningLoadNotice from './LearningLoadNotice.vue'
import LearningSidebar from './LearningSidebar.vue'
import { provideLearningOverview, useLearningAccess } from './learningContext'
import { overviewRoute } from './routes'
import { useLearningStore } from './store'
import { useLearningResource } from './useLearningResource'

const props = defineProps<{ learningId: string }>()
const route = useRoute()
const i18n = useI18nStore()
provideCitationSheet()
const store = useLearningStore()
const { canUseBoards } = useLearningAccess()
// A learning opened before shows at once while it reloads; a failed reload replaces it with the reason.
const { failure, message, load } = useLearningResource(signal => store.loadOverview(props.learningId, signal))
const overview = computed(() => message.value ? undefined : store.overview(props.learningId))
provideLearningOverview(overview)

const study = computed(() => route.meta.layout === 'study')
const lectureId = computed(() => route.params.lectureId as string | undefined)
const boardId = computed(() => route.params.boardId as string | undefined)
/** The material the reader shows: one the learning cites, or one of the learner's own. */
const readMaterial = computed(() => route.name === 'learning-material' ? (overview.value?.sections.find(item => item.materialId === route.params.materialId)
  ?? overview.value?.materials.find(item => item.id === route.params.materialId))?.title : undefined)
const subpage = computed(() => route.name === 'learning-records' ? i18n.t('learningRecords') : readMaterial.value)
/**
 * A subpage's trail leads back to its learning; the overview has none, since its heading and the sidebar's name it, and the
 * sidebar links back to Learning.
 */
const trail = computed(() => overview.value ? [{ label: overview.value.title, to: overviewRoute(props.learningId), lang: i18n.contentLocale }] : [])
</script>

<template>
  <AreaLayout :label="i18n.t('learningTitle')" :collapsed="study" :fill="study">
    <template #sidebar>
      <LearningSidebar :overview="overview" :learning-id="learningId" :lecture-id="lectureId" :board-id="boardId"
        :can-use-boards="canUseBoards" />
    </template>
    <template v-if="!study" #toolbar>
      <LearningBreadcrumb v-if="subpage" :trail="trail" :current="subpage"
        :current-lang="route.name === 'learning-records' ? undefined : i18n.contentLocale" />
    </template>
    <LearningLoadNotice v-if="!overview"
      :unavailable="failure?.status === 404" :message="message" @retry="load" />
    <div v-else :class="study ? 'flex min-h-0 flex-1 flex-col' : 'mx-auto w-full max-w-6xl'">
      <!-- A lecture, board or the overview keeps its page, and its tutor, while one of its conversations opens or closes. -->
      <RouterView :key="placeKey(route)" />
    </div>
    <CitationSheet />
  </AreaLayout>
</template>
