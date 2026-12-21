<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { ArrowDown, ArrowUp, Clock, Pencil, Plus } from '@lucide/vue'
import { learningLimits, newId, type AuthoredModule, type AuthoredLecture, type LearningWorkspace, type ModuleSummary, type LectureSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import OutlineTree from '../OutlineTree.vue'
import { lectureEditorRoute } from '../routes'
import PublicationActions from '@/ui/PublicationActions.vue'
import { Badge } from '@/ui/components/badge'
import SyllabusRowMenu from './SyllabusRowMenu.vue'
import { authoring } from './api'
import { syllabusOrder, updateSyllabusLecture } from './syllabus'
import { upsert } from '../upsert'

const workspace = defineModel<LearningWorkspace>({ required: true })
const i18n = useI18nStore()
const { busy, failure, message, run } = useRequestTask()
const locked = busy
const editorOpen = ref(false)
/** A module to add or edit, or a lecture to add, which the lecture's own editor fills in later. */
const editor = ref<
  | { entity: 'modules'; id: string; title: string; description: string; revision: number | null }
  | { entity: 'lectures'; id: string; title: string; moduleId: string }
>()
const rename = ref<{ id: string; title: string }>()
const removing = ref(false)
const removal = shallowRef<{ entity: 'modules' | 'lectures'; id: string; title: string }>()
const withdrawing = ref(false)
const withdrawal = shallowRef<{ entity: 'modules' | 'lectures'; id: string; revision: number; title: string }>()

function openModule(module?: AuthoredModule) {
  message.value = null
  editor.value = module ? { ...module, entity: 'modules' } : { entity: 'modules', id: newId(), title: '', description: '', revision: null }
  editorOpen.value = true
}

function newLecture(moduleId: string) {
  message.value = null
  editor.value = { entity: 'lectures', id: newId(), title: '', moduleId }
  editorOpen.value = true
}

function saveModule(module: AuthoredModule) {
  workspace.value = { ...workspace.value, modules: upsert(workspace.value.modules, module) }
}

function save() {
  const draft = editor.value
  if (!draft || !draft.title.trim()) return
  const learningId = workspace.value.learning.id
  return run(async signal => {
    const input = { learningId, title: draft.title.trim() }
    if (draft.entity === 'modules') {
      const { module } = await authoring.saveModule(draft.id, { ...input, description: draft.description.trim(), revision: draft.revision }, signal)
      if (signal.aborted) return
      saveModule(module)
    } else {
      const result = await authoring.saveLecture(draft.id, { ...input, moduleId: draft.moduleId, revision: null, objectives: '', references: [], practice: null }, signal)
      if (signal.aborted) return
      workspace.value = updateSyllabusLecture(workspace.value, result.lecture, result.modules)
    }
    editorOpen.value = false
  })
}

function status(entity: 'modules' | 'lectures', id: string, revision: number, action: 'publish' | 'withdraw', done?: () => void) {
  return run(async signal => {
    if (entity === 'modules') {
      const { module } = await authoring.moduleStatus(id, revision, action, signal)
      if (!signal.aborted) saveModule(module)
    } else {
      const result = await authoring.lectureStatus(id, revision, action, signal)
      if (!signal.aborted) workspace.value = updateSyllabusLecture(workspace.value, result.lecture, result.modules)
    }
    if (!signal.aborted) done?.()
  })
}

type SyllabusItem = AuthoredModule | AuthoredLecture
type Direction = -1 | 1

function siblings(order: ReturnType<typeof syllabusOrder>, item: SyllabusItem) {
  return 'moduleId' in item ? order.modules.find(module => module.id === item.moduleId)!.lectures : order.modules
}

const currentOrder = computed(() => syllabusOrder(workspace.value))

function canMove(item: SyllabusItem, direction: Direction) {
  const order = siblings(currentOrder.value, item)
  return !!order[order.findIndex(entry => entry.id === item.id) + direction]
}

function saveOrder(item: SyllabusItem, direction: Direction) {
  if (locked.value) return
  const order = syllabusOrder(workspace.value)
  const items = siblings(order, item)
  const from = items.findIndex(entry => entry.id === item.id)
  const neighbor = items[from + direction]
  if (!neighbor) return
  const [moved] = items.splice(from, 1)
  items.splice(from + direction, 0, moved!)
  return run(async signal => {
    const saved = await authoring.orderSyllabus(workspace.value.learning.id, order, signal)
    if (!signal.aborted) workspace.value = { ...workspace.value, ...saved }
  }, 'learningOrderError')
}

function reload() {
  return run(async signal => {
    const { workspace: current } = await authoring.workspace(workspace.value.learning.id, signal)
    if (!signal.aborted) workspace.value = current
  })
}

function saveRename() {
  const entry = rename.value
  if (!entry?.title.trim() || locked.value) return
  const item = workspace.value.lectures.find(lecture => lecture.id === entry.id)
  if (!item) return
  const title = entry.title.trim()
  if (title === item.title) {
    rename.value = undefined
    return
  }
  return run(async signal => {
    const { id, learningId, revision, objectives, references, practice, announced } = item
    const saved = await authoring.saveLecture(id, { learningId, revision, title, objectives, references, practice, announced }, signal)
    if (signal.aborted) return
    workspace.value = updateSyllabusLecture(workspace.value, saved.lecture, saved.modules)
    rename.value = undefined
  }, 'learningRenameLectureError')
}

function askWithdraw(entity: 'modules' | 'lectures', item: AuthoredModule | AuthoredLecture) {
  message.value = null
  withdrawal.value = { entity, id: item.id, revision: item.revision, title: item.title }
  withdrawing.value = true
}

function askRemove(entity: 'modules' | 'lectures', item: ModuleSummary | LectureSummary) {
  removal.value = { entity, id: item.id, title: item.title }
  removing.value = true
}

function remove() {
  const target = removal.value
  if (!target) return
  return run(async signal => {
    await authoring.remove(target.entity, target.id, signal)
    if (signal.aborted) return
    const { modules, lectures } = workspace.value
    removing.value = false
    workspace.value = { ...workspace.value,
      modules: target.entity === 'modules' ? modules.filter(module => module.id !== target.id) : modules,
      lectures: lectures.filter(lecture => target.entity === 'modules' ? lecture.moduleId !== target.id : lecture.id !== target.id),
    }
  })
}
</script>

<template>
  <section class="grid min-w-0 gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-semibold">{{ i18n.t('learningOutline') }}</h2>
      <Button v-if="workspace.can.edit" size="sm" variant="outline" :disabled="locked || workspace.modules.length >= learningLimits.modules" @click="openModule()">
        <Plus aria-hidden="true" />{{ i18n.t('learningAddModule') }}
      </Button>
    </div>
    <WorkspaceNotice v-if="message && !editorOpen" tone="error" :text="i18n.t(message)">
      <Button v-if="failure?.code === 'management_conflict'" type="button" variant="outline" size="sm" :disabled="locked"
        @click="reload">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <OutlineTree :modules="workspace.modules" :lectures="workspace.lectures">
      <template #module="{ module }">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 class="min-w-0 flex-1 basis-32 font-semibold wrap-anywhere" v-bind="i18n.content">{{ module.title }}</h3>
          <div class="flex flex-wrap items-center gap-1">
            <template v-if="workspace.can.edit">
              <Button v-for="direction in ([-1, 1] as const)" :key="direction" variant="ghost" size="icon-sm" :disabled="locked || !canMove(module, direction)"
                :aria-label="i18n.t(direction === -1 ? 'learningMoveUp' : 'learningMoveDown', { title: module.title })"
                :title="i18n.t(direction === -1 ? 'learningMoveUp' : 'learningMoveDown', { title: module.title })" @click="saveOrder(module, direction)">
                <ArrowUp v-if="direction === -1" aria-hidden="true" /><ArrowDown v-else aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon-sm" :disabled="locked" :aria-label="i18n.t('learningEditModule')" @click="openModule(module)"><Pencil aria-hidden="true" /></Button>
            </template>
            <Button v-if="workspace.can.edit" variant="ghost" size="sm" :disabled="locked || workspace.lectures.length >= learningLimits.lectures"
              :title="i18n.t('learningAddLecture')" @click="newLecture(module.id)">
              <Plus aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('learningAddLecture') }}</span>
            </Button>
            <PublicationActions :revision="module.revision" :published-revision="module.publishedRevision" :can-publish="workspace.can.publish" :busy="locked"
              :withdrawal="false" :error="message && i18n.t(message)" @status="(action, done) => status('modules', module.id, module.revision, action, done)" />
            <SyllabusRowMenu :title="module.title" :can-withdraw="workspace.can.publish && module.publishedRevision !== null" :can-delete="module.removable"
              delete-label="learningDeleteModule" :disabled="locked" @withdraw="askWithdraw('modules', module)" @delete="askRemove('modules', module)" />
          </div>
        </div>
      </template>
      <template #lecture="{ lecture }">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-1">
          <form v-if="rename?.id === lecture.id" class="flex min-w-0 flex-1 flex-wrap items-center gap-1" @submit.prevent="saveRename" @keydown.esc="rename = undefined">
            <Input v-model="rename.title" class="min-w-28 flex-1" required :maxlength="learningLimits.title" :disabled="locked"
              :aria-label="i18n.t('lectureTitleField')" v-bind="i18n.content" />
            <Button type="submit" size="sm" :disabled="locked || !rename.title.trim()">{{ i18n.t('learningSave') }}</Button>
            <Button type="button" size="sm" variant="ghost" :disabled="locked" @click="rename = undefined">{{ i18n.t('commonDiscardChanges') }}</Button>
          </form>
          <template v-else>
            <Button as-child variant="link" class="h-auto min-w-0 flex-1 basis-32 justify-start px-0 py-2 text-start whitespace-normal">
              <RouterLink :to="lectureEditorRoute(workspace.learning.id, lecture.id, !workspace.learning.owned)" v-bind="i18n.content">{{ lecture.title }}</RouterLink>
            </Button>
            <div class="flex items-center gap-1">
              <template v-if="workspace.can.edit">
                <Button v-for="direction in ([-1, 1] as const)" :key="direction" variant="ghost" size="icon-sm" :disabled="locked || !canMove(lecture, direction)"
                  :aria-label="i18n.t(direction === -1 ? 'learningMoveUp' : 'learningMoveDown', { title: lecture.title })"
                  :title="i18n.t(direction === -1 ? 'learningMoveUp' : 'learningMoveDown', { title: lecture.title })" @click="saveOrder(lecture, direction)">
                  <ArrowUp v-if="direction === -1" aria-hidden="true" /><ArrowDown v-else aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon-sm" :disabled="locked" :aria-label="i18n.t('learningRenameLecture')"
                  :title="i18n.t('learningRenameLecture')" @click="message = null; rename = { id: lecture.id, title: lecture.title }"><Pencil aria-hidden="true" /></Button>
              </template>
              <Badge v-if="lecture.announced && lecture.publishedRevision === null" variant="outline" class="shrink-0 gap-1">
                <Clock aria-hidden="true" />{{ i18n.t('lectureComingSoon') }}
              </Badge>
              <PublicationActions :revision="lecture.revision" :published-revision="lecture.publishedRevision" :can-publish="workspace.can.publish" :busy="locked"
                :withdrawal="false" :error="message && i18n.t(message)" @status="(action, done) => status('lectures', lecture.id, lecture.revision, action, done)" />
              <SyllabusRowMenu :title="lecture.title" :can-withdraw="workspace.can.publish && lecture.publishedRevision !== null" :can-delete="lecture.removable"
                delete-label="learningDeleteLecture" :disabled="locked" @withdraw="askWithdraw('lectures', lecture)" @delete="askRemove('lectures', lecture)" />
            </div>
          </template>
        </div>
      </template>
    </OutlineTree>
    <Dialog v-model:open="editorOpen">
      <DialogContent v-if="editor">
        <form class="grid gap-4" @submit.prevent="save">
          <DialogHeader>
            <DialogTitle>{{ i18n.t(editor.entity === 'lectures' ? 'learningAddLecture' : editor.revision === null ? 'learningAddModule' : 'learningEditModule') }}</DialogTitle>
            <DialogDescription class="sr-only">{{ i18n.t('learningDetails') }}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel for="syllabus-item-name">{{ i18n.t(editor.entity === 'lectures' ? 'lectureTitleField' : 'learningModuleTitle') }}</FieldLabel>
            <Input id="syllabus-item-name" v-model="editor.title" :maxlength="learningLimits.title" :disabled="locked" required v-bind="i18n.content" />
          </Field>
          <Field v-if="editor.entity === 'modules'">
            <FieldLabel for="syllabus-item-description">{{ i18n.t('learningDescription') }}</FieldLabel>
            <Textarea id="syllabus-item-description" v-model="editor.description" rows="3" :maxlength="learningLimits.description" :disabled="locked" v-bind="i18n.content" />
          </Field>
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
          <DialogFooter><Button type="submit" :disabled="locked || !editor.title.trim()">{{ i18n.t('learningSave') }}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <ConfirmAction v-model:open="withdrawing" :title="i18n.t('learningWithdraw')" :target="withdrawal?.title" :description="i18n.t('learningWithdrawConfirm')"
      :confirm-label="i18n.t('learningWithdraw')" :busy="busy" :error="message && i18n.t(message)"
      @confirm="done => withdrawal && status(withdrawal.entity, withdrawal.id, withdrawal.revision, 'withdraw', done)" />
    <ConfirmAction destructive v-model:open="removing" :title="i18n.t('learningDeleteNamed', { title: removal?.title ?? '' })"
      :description="i18n.t(removal?.entity === 'modules' ? 'learningDeleteModuleConfirm' : 'learningDeleteLectureConfirm')"
      :confirm-label="i18n.t(removal?.entity === 'modules' ? 'learningDeleteModule' : 'learningDeleteLecture')"  :busy="busy" :error="message && i18n.t(message)" @confirm="remove" />
  </section>
</template>
