<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BookOpen, Check, ChevronDown, ClipboardList, FileText, LayoutTemplate, LibraryBig, MessagesSquare, Pencil, Plus, SquarePen } from '@lucide/vue'
import { newId, type LearnerMaterialSummary, type LearningOverview } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { SidebarGroup, SidebarGroupAction, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/ui/components/sidebar'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import AddMaterialDialog from './AddMaterialDialog.vue'
import ChatList from './ChatList.vue'
import RenameDialog from './RenameDialog.vue'
import { learning } from './api'
import { inSyllabusOrder } from './outline'
import { materialKey } from './materialKey'
import { useLearningStore } from './store'
import { boardRoute, chatPageRoute, editorRoute, lectureRoute, materialRoute, ownMaterialRoute, overviewRoute, recordsRoute } from './routes'

const props = defineProps<{
  learningId: string; overview?: LearningOverview; lectureId?: string; boardId?: string
  canUseBoards: boolean; canAsk: boolean
}>()
const i18n = useI18nStore()
const sidebar = useSidebar()
const route = useRoute()
const router = useRouter()
const overviews = useLearningStore()
const saving = useRequestTask()
const chatList = useRequestTask()
const naming = ref(false)
const addingMaterial = ref(false)
const chatsOpen = ref(false)
const chatPage = computed(() => overviews.chatList(props.learningId))
const nextChat = computed(() => chatPage.value?.next)
const loadedChats = ref(false)
const loadingMore = ref(false)
let newBoardId: string | undefined

const modules = computed(() => inSyllabusOrder(props.overview?.modules ?? []).map(module => ({
  ...module, lectures: inSyllabusOrder(props.overview?.lectures.filter(lecture => lecture.moduleId === module.id) ?? []),
})))
const lectureNames = computed(() => new Map(props.overview?.lectures.map(lecture => [lecture.id, lecture.title])))
const sidebarHome = computed(() => route.name === 'learning-overview')

function saveBoard(title: string) {
  void saving.run(async signal => {
    newBoardId ??= newId()
    const { board } = await learning.createBoard(props.learningId, newBoardId, title, signal)
    if (!signal.aborted) {
      overviews.saveBoard(props.learningId, board)
      newBoardId = undefined
      naming.value = false
      await router.push(boardRoute(props.learningId, board.id))
    }
  }, undefined, 'boardCreateError')
}

function loadChats(more = false) {
  loadingMore.value = more
  void chatList.run(async signal => {
    await overviews.loadChats(props.learningId, more ? nextChat.value : undefined, signal)
    if (!signal.aborted) loadedChats.value = true
  })
}

function toggleChats() {
  chatsOpen.value = !chatsOpen.value
  if (chatsOpen.value && !loadedChats.value) loadChats()
}


/** A material the learner just added opens, and the phone's sidebar sheet makes way for it. */
function openAdded(material: LearnerMaterialSummary) {
  overviews.saveMaterial(props.learningId, material)
  sidebar.setOpenMobile(false)
  void router.push(ownMaterialRoute(props.learningId, material.id))
}
</script>

<template>
  <SidebarGroup>
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton as-child :tooltip="i18n.t('learningTitle')">
          <RouterLink :to="{ name: 'learning' }">
            <LibraryBig aria-hidden="true" /><span>{{ i18n.t('learningTitle') }}</span>
          </RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem v-if="overview">
        <SidebarMenuButton as-child :is-active="sidebarHome" :tooltip="overview.title">
          <RouterLink :to="overviewRoute(overview.id)" :aria-current-value="sidebarHome ? 'page' : 'false'" v-bind="i18n.content"><BookOpen aria-hidden="true" /><span>{{ overview.title }}</span></RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem v-if="overview?.canEdit">
        <SidebarMenuButton as-child :tooltip="i18n.t('learningEdit')">
          <RouterLink :to="editorRoute(learningId, !overview.owned)"><Pencil aria-hidden="true" /><span>{{ i18n.t('learningEdit') }}</span></RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem v-if="overview">
        <SidebarMenuButton as-child :is-active="route.name === 'learning-records'" :tooltip="i18n.t('learningCheckpointResults')">
          <RouterLink :to="recordsRoute(learningId)"><ClipboardList aria-hidden="true" /><span>{{ i18n.t('learningCheckpointResults') }}</span></RouterLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  </SidebarGroup>

  <template v-if="overview">
    <SidebarGroup v-if="modules.length" :aria-label="i18n.t('learningOutline')">
      <SidebarGroupLabel>{{ i18n.t('learningOutline') }}</SidebarGroupLabel>
      <div v-for="module in modules" :key="module.id">
        <h3 class="px-2 py-1 text-xs font-semibold text-sidebar-foreground group-data-[collapsible=icon]:hidden"
          v-bind="i18n.content">{{ module.title }}</h3>
        <SidebarMenu>
          <SidebarMenuItem v-for="lecture in module.lectures" :key="lecture.id">
            <SidebarMenuButton as-child :is-active="lectureId === lecture.id" :tooltip="lecture.title">
              <RouterLink :to="lectureRoute(overview.id, lecture.id)" :aria-current="lectureId === lecture.id ? 'page' : undefined">
                <Check v-if="lecture.completed" class="text-primary" role="img" :aria-label="i18n.t('lectureCompleted')" />
                <FileText v-else aria-hidden="true" />
                <span class="min-w-0 flex-1 truncate" v-bind="i18n.content">{{ lecture.title }}</span>
                <span v-if="lecture.quizzes" class="shrink-0 text-xs tabular-nums text-muted-foreground group-data-[collapsible=icon]:hidden">
                  <span aria-hidden="true">{{ lecture.quizzesCorrect }}/{{ lecture.quizzes }}</span>
                  <span class="sr-only">{{ i18n.t('learningQuizzesCorrect', { done: lecture.quizzesCorrect, total: lecture.quizzes }) }}</span>
                </span>
              </RouterLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </div>
    </SidebarGroup>

    <SidebarGroup v-if="canUseBoards">
      <SidebarGroupLabel>{{ i18n.t('learningBoards') }}</SidebarGroupLabel>
      <SidebarGroupAction as="button" type="button" :aria-label="i18n.t('boardNew')" :title="i18n.t('boardNew')" @click="saving.message.value = null; naming = true"><Plus aria-hidden="true" /></SidebarGroupAction>
      <SidebarMenu>
        <SidebarMenuItem v-for="board in overview.boards" :key="board.id">
          <SidebarMenuButton as-child :is-active="boardId === board.id" :tooltip="board.title">
            <RouterLink :to="boardRoute(overview.id, board.id)"><LayoutTemplate aria-hidden="true" /><span dir="auto">{{ board.title }}</span></RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <p v-if="!overview.boards.length" class="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{{ i18n.t('boardEmpty') }}</p>
    </SidebarGroup>

    <SidebarGroup v-if="canUseBoards || overview.sections.length || overview.materials.length">
      <SidebarGroupLabel>{{ i18n.t('canvasMaterials') }}</SidebarGroupLabel>
      <SidebarGroupAction v-if="canUseBoards" as="button" type="button" :aria-label="i18n.t('learningMaterialAdd')" :title="i18n.t('learningMaterialAdd')" @click="addingMaterial = true"><Plus aria-hidden="true" /></SidebarGroupAction>
      <SidebarMenu>
        <SidebarMenuItem v-for="item in overview.sections" :key="materialKey(item)">
          <SidebarMenuButton as-child :is-active="route.params.key === materialKey(item)" :tooltip="[item.title, item.locator].filter(Boolean).join(' · ')">
            <RouterLink :to="materialRoute(learningId, materialKey(item))" v-bind="i18n.content">
              <BookOpen aria-hidden="true" /><span>{{ item.locator || item.title }}</span>
            </RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem v-for="source in overview.materials" :key="source.id">
          <SidebarMenuButton as-child :is-active="route.name === 'learning-own-material' && route.params.id === source.id" :tooltip="source.title">
            <RouterLink :to="ownMaterialRoute(learningId, source.id)"><FileText aria-hidden="true" /><span dir="auto">{{ source.title }}</span></RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <p v-if="!overview.sections.length && !overview.materials.length" class="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{{ i18n.t('learningNoSources') }}</p>
    </SidebarGroup>

    <SidebarGroup>
      <SidebarGroupLabel as-child>
        <button type="button" class="justify-between pe-8 hover:bg-sidebar-accent focus-visible:ring-2" :aria-expanded="chatsOpen" @click="toggleChats">
          {{ i18n.t('learningChats') }}<ChevronDown class="size-4 transition-transform motion-reduce:transition-none" :class="{ 'rotate-180': chatsOpen }" aria-hidden="true" />
        </button>
      </SidebarGroupLabel>
      <SidebarGroupAction v-if="canAsk" as-child :title="i18n.t('workspaceTutorNewChat')">
        <RouterLink :to="chatPageRoute(learningId)" :aria-label="i18n.t('workspaceTutorNewChat')"><SquarePen aria-hidden="true" /></RouterLink>
      </SidebarGroupAction>
      <SidebarMenu class="hidden group-data-[collapsible=icon]:block">
        <SidebarMenuItem>
          <SidebarMenuButton :tooltip="i18n.t('learningChats')" @click="sidebar.setOpen(true); if (!chatsOpen) toggleChats()">
            <MessagesSquare aria-hidden="true" /><span>{{ i18n.t('learningChats') }}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <div v-if="chatsOpen" class="grid gap-1 px-2 group-data-[collapsible=icon]:hidden">
        <WorkspaceNotice v-if="chatList.message.value" :text="i18n.t(chatList.message.value)" tone="error">
          <Button size="sm" variant="outline" @click="loadChats(loadingMore)">{{ i18n.t('savedRetry') }}</Button>
        </WorkspaceNotice>
        <ChatList v-else :chats="chatPage?.sessions" :busy="chatList.busy.value" :more="!!nextChat" :active="route.params.chatId as string | undefined"
          :describe="item => item.lectureId ? lectureNames.get(item.lectureId) : overview?.boards.find(board => board.id === item.boardId)?.title" @more="loadChats(true)" />
      </div>
    </SidebarGroup>

    <RenameDialog v-model:open="naming" title="boardNew" label="boardTitle" value="" :busy="saving.busy.value" :error="saving.message.value" @save="saveBoard" />
    <AddMaterialDialog v-if="canUseBoards" v-model:open="addingMaterial" :learning-id="overview.id" :count="overview.materials.length"
      @added="openAdded" />
    <WorkspaceNotice v-if="saving.message.value && !naming" :text="i18n.t(saving.message.value)" tone="error" />
  </template>
</template>
