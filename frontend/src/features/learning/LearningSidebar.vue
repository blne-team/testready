<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Plus } from '@lucide/vue'
import type { LearningOverview, OwnMaterial, PaidContent } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { SidebarGroup, SidebarGroupAction, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/ui/components/sidebar'
import AddMaterialDialog from './materials/AddMaterialDialog.vue'
import LectureOutlineEntry from './LectureOutlineEntry.vue'
import OutlineTree from './OutlineTree.vue'
import NewBoardDialog from './boards/NewBoardDialog.vue'
import { latestCompletedCheckpoints } from './records/checkpointResults'
import { useLearningStore } from './store'
import { boardRoute, lectureRoute, materialRoute, overviewRoute, recordsRoute } from './routes'
import { domainIcons as domain } from '@/ui/domainIcons'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'
import { learnerOutline } from './outline'

const props = defineProps<{
  learningId: string; overview?: LearningOverview; lectureId?: string; boardId?: string
  canUseBoards: boolean
}>()
const i18n = useI18nStore()
const sidebar = useSidebar()
const route = useRoute()
const router = useRouter()
const overviews = useLearningStore()
const naming = ref(false)
const addingMaterial = ref(false)

const checkpoints = computed(() => latestCompletedCheckpoints(props.overview?.attempts ?? []))
const outline = computed(() => props.overview && learnerOutline(props.overview))
/** The paid content the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)
const sidebarHome = computed(() => route.name === 'learning-overview')

/** A material the learner just added opens, and the phone's sidebar sheet makes way for it. */
function openAdded(material: OwnMaterial) {
  overviews.saveMaterial(props.learningId, material)
  sidebar.setOpenMobile(false)
  void router.push(materialRoute(props.learningId, { materialId: material.id, revision: 0 }))
}

/** Whether the reader shows the material at `revision`, at `sectionId` when one is given. */
const reading = (materialId: string, revision: number, sectionId?: string) => route.name === 'learning-material'
  && route.params.materialId === materialId && route.params.revision === String(revision) && (!sectionId || route.params.sectionId === sectionId)
</script>

<template>
  <SidebarGroup>
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton as-child size="sm" class="text-muted-foreground" :tooltip="i18n.t('learningTitle')">
          <RouterLink :to="{ name: 'learning' }"><ArrowLeft class="rtl:rotate-180" aria-hidden="true" /><span>{{ i18n.t('learningTitle') }}</span></RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem v-if="overview">
        <SidebarMenuButton as-child :is-active="sidebarHome" :tooltip="overview.title"
          class="h-auto min-h-10 items-start py-2 group-data-[collapsible=icon]:items-center">
          <RouterLink :to="overviewRoute(overview.id)" :aria-current="sidebarHome ? 'page' : undefined">
            <domain.learning class="mt-0.5 group-data-[collapsible=icon]:mt-0" aria-hidden="true" />
            <h2 class="line-clamp-3 min-w-0 flex-1 text-base leading-snug font-semibold wrap-anywhere group-data-[collapsible=icon]:sr-only"
              v-bind="i18n.content">{{ overview.title }}</h2>
          </RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem v-if="overview">
        <SidebarMenuButton as-child :is-active="route.name === 'learning-records'" :tooltip="i18n.t('learningRecords')">
          <RouterLink :to="recordsRoute(learningId)"><domain.checkpointResults aria-hidden="true" /><span>{{ i18n.t('learningRecords') }}</span></RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  </SidebarGroup>

  <template v-if="overview">
    <SidebarGroup v-if="outline?.modules.length" :aria-label="i18n.t('learningOutline')">
      <SidebarGroupLabel>{{ i18n.t('learningOutline') }}</SidebarGroupLabel>
      <OutlineTree v-if="outline" :modules="outline.modules" :lectures="outline.lectures" sidebar>
        <template #lecture="{ lecture }">
          <SidebarMenuButton v-if="lecture.access === 'upcoming'" disabled
            class="h-auto min-h-8 items-start py-1.5 group-data-[collapsible=icon]:items-center">
            <LectureOutlineEntry :title="lecture.title" :completed="false" access="upcoming" compact />
          </SidebarMenuButton>
          <SidebarMenuButton v-else-if="lecture.access === 'paid' && overview.paid" :tooltip="lecture.title"
            class="h-auto min-h-8 items-start py-1.5 group-data-[collapsible=icon]:items-center" @click="paid = overview.paid">
            <LectureOutlineEntry :title="lecture.title" :completed="false" access="paid" compact />
          </SidebarMenuButton>
          <SidebarMenuButton v-else as-child :is-active="lectureId === lecture.id" :tooltip="lecture.title"
            class="h-auto min-h-8 items-start py-1.5 group-data-[collapsible=icon]:items-center">
            <RouterLink :to="lectureRoute(overview.id, lecture.id)" :aria-current="lectureId === lecture.id ? 'page' : undefined">
              <LectureOutlineEntry :title="lecture.title" :completed="lecture.completed" :checkpoint="checkpoints.get(lecture.id)" compact />
            </RouterLink>
          </SidebarMenuButton>
        </template>
      </OutlineTree>
    </SidebarGroup>

    <SidebarGroup v-if="canUseBoards">
      <SidebarGroupLabel>{{ i18n.t('learningBoards') }}</SidebarGroupLabel>
      <SidebarGroupAction as="button" type="button" :aria-label="i18n.t('boardNew')" :title="i18n.t('boardNew')" @click="naming = true"><Plus aria-hidden="true" /></SidebarGroupAction>
      <SidebarMenu>
        <SidebarMenuItem v-for="board in overview.boards" :key="board.id">
          <SidebarMenuButton as-child :is-active="boardId === board.id" :tooltip="board.title">
            <RouterLink :to="boardRoute(overview.id, board.id)"><domain.board aria-hidden="true" /><span dir="auto">{{ board.title }}</span></RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <p v-if="!overview.boards.length" class="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{{ i18n.t('boardEmpty') }}</p>
    </SidebarGroup>

    <SidebarGroup v-if="canUseBoards || overview.sections.length || overview.materials.length">
      <SidebarGroupLabel>{{ i18n.t('boardMaterials') }}</SidebarGroupLabel>
      <SidebarGroupAction v-if="canUseBoards" as="button" type="button" :aria-label="i18n.t('learningMaterialAdd')" :title="i18n.t('learningMaterialAdd')" @click="addingMaterial = true"><Plus aria-hidden="true" /></SidebarGroupAction>
      <SidebarMenu>
        <SidebarMenuItem v-for="item in overview.sections" :key="`${item.materialId}:${item.id}`">
          <SidebarMenuButton as-child :is-active="reading(item.materialId, item.revision, item.id)" :tooltip="[item.title, item.locator].filter(Boolean).join(' · ')">
            <RouterLink :to="materialRoute(learningId, item, item.id)" v-bind="i18n.content">
              <domain.material aria-hidden="true" /><span>{{ [item.title, item.locator].filter(Boolean).join(' · ') }}</span>
            </RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem v-for="source in overview.materials" :key="source.id">
          <SidebarMenuButton as-child :is-active="reading(source.id, 0)" :tooltip="source.title">
            <RouterLink :to="materialRoute(learningId, { materialId: source.id, revision: 0 })"><domain.material aria-hidden="true" /><span dir="auto">{{ source.title }}</span></RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <p v-if="!overview.sections.length && !overview.materials.length" class="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{{ i18n.t('learningNoSources') }}</p>
    </SidebarGroup>

    <NewBoardDialog v-if="canUseBoards" v-model:open="naming" :learning-id="overview.id" />
    <AddMaterialDialog v-if="canUseBoards" v-model:open="addingMaterial" :learning-id="overview.id"
      @added="openAdded" />
    <PaidContentDialog v-model="paid" />
  </template>
</template>
