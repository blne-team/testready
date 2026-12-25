<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue'
import { toast } from 'vue-sonner'
import { Sparkles } from '@lucide/vue'
import { learningLimits, type LearningWorkspace, type PublishedLearning, type PublishedPart, type SyllabusOrder } from '@testready/shared'
import { useSave } from '@/app/requests/data'
import { useAssistant } from '@/assistant/useAssistant'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import MovingList from '@/ui/lists/MovingList.vue'
import PageSection from '@/ui/page/PageSection.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/ui/components/empty'
import { syllabusModules } from '../../overview/outline'
import { upsert } from '../../upsert'
import AddRow from './AddRow.vue'
import { authoring } from '../api'
import PartSheet from './PartSheet.vue'
import { movedTo, spotOf, type Spot } from './syllabus'
import SyllabusLecture from './SyllabusLecture.vue'
import SyllabusModule from './SyllabusModule.vue'

/** The modules of a learning with their lectures: adding, naming, ordering, taking back from learners, and deleting them. */
const props = defineProps<{ workspace: LearningWorkspace }>()
const emit = defineEmits<{ take: [parts: Partial<PublishedLearning>]; publish: [part: Pick<PublishedPart, 'kind' | 'id'>] }>()
const i18n = useI18nStore()
const assistant = useAssistant()
const learningId = props.workspace.learning.id
const owned = computed(() => props.workspace.learning.owned)
const modules = computed(() => syllabusModules(props.workspace.modules, props.workspace.lectures))
/** Short enough to be seen with every module open. */
const short = props.workspace.lectures.length <= learningLimits.pathWhole

type Row = { kind: 'module' | 'lecture'; id: string; title: string }
const list = useTemplateRef<HTMLElement>('list')
/** Where the last part moved to, for people who do not see it move. */
const said = ref('')
const arranging = useSave(({ order }: { order: SyllabusOrder; done: () => void }, signal) => authoring.arrange(learningId, order, signal), {
  takes(syllabus, { done }) {
    emit('take', syllabus)
    done()
  },
  onRefused({ details }) { if (details.current) emit('take', details.current as PublishedLearning) },
  fallback: 'learningOrderError',
})
function arrange(id: string, spot: Spot, done: () => void) {
  const order = movedTo(props.workspace, id, spot)
  if (order) arranging.save({ order, done })
}
function step({ id, title }: Row, by: -1 | 1) {
  const from = spotOf(props.workspace, id)!
  arrange(id, { ...from, index: from.index + by }, async () => {
    const total = from.module ? modules.value.find(module => module.id === from.module)!.lectures.length : modules.value.length
    said.value = i18n.t('syllabusNowAt', { title, n: i18n.n(from.index + by + 1), total: i18n.n(total) })
    await nextTick()
    // A row that moves in the page loses the focus, and at either end its button there is no more use.
    const button = (way: number) => list.value?.querySelector<HTMLButtonElement>(`[data-step="${id}:${way}"]:enabled`)
    ;(button(by) ?? button(-by))?.focus()
  })
}
function move({ id, title }: Row, module: string) {
  const before = spotOf(props.workspace, id)!
  const to = modules.value.find(entry => entry.id === module)!
  arrange(id, { module, index: to.lectures.length }, () => {
    toast.success(i18n.t('syllabusMoved', { title, module: to.title }), { action: { label: i18n.t('commonUndo'), onClick: () => arrange(id, before, () => undefined) } })
  })
}

const addModule = async (id: string, title: string, signal: AbortSignal) => {
  const { module } = await authoring.saveModule(id, { learningId, title, description: '', revision: null }, signal)
  return () => emit('take', { modules: upsert(props.workspace.modules, module) })
}
const addLecture = (moduleId: string) => async (id: string, title: string, signal: AbortSignal) => {
  const { lecture, modules } = await authoring.saveLecture(id, { learningId, moduleId, title, objectives: '', references: [], practice: null, revision: null }, signal)
  return () => emit('take', { modules, lectures: upsert(props.workspace.lectures, lecture) })
}

/** What is being named, and what is about to be taken back or deleted; each stays while its overlay closes. */
const [naming, asked] = [shallowRef<Row>(), shallowRef<Row>()]
const [namingOpen, withdrawOpen, removeOpen] = [ref(false), ref(false), ref(false)]
function name(row: Row) {
  naming.value = row
  namingOpen.value = true
}
const ending = useSave(async ({ kind, id, act }: Row & { act: 'withdraw' | 'remove' }, signal): Promise<Partial<PublishedLearning>> => {
  if (act === 'withdraw') return authoring.withdraw(kind, id, signal)
  await authoring.remove(kind, id, signal)
  const { modules, lectures } = props.workspace
  return { modules: modules.filter(module => module.id !== id), lectures: lectures.filter(lecture => lecture.id !== id && lecture.moduleId !== id) }
}, {
  takes(parts, { act, title }) {
    withdrawOpen.value = removeOpen.value = false
    emit('take', parts)
    toast.success(i18n.t(act === 'withdraw' ? 'syllabusWithdrawn' : 'syllabusDeleted', { title }))
  },
})
function ask(row: Row, act: 'withdraw' | 'remove') {
  ending.clear()
  asked.value = row
  ;(act === 'withdraw' ? withdrawOpen : removeOpen).value = true
}
const failed = computed(() => ending.message.value && i18n.t(ending.message.value))
const row = (kind: Row['kind'], { id, title }: { id: string; title: string }): Row => ({ kind, id, title })

function draft() {
  assistant.open = true
  void assistant.ask(i18n.t('syllabusAskDraft'))
}
</script>

<template>
  <PageSection :title="i18n.t('learningOutline')">
    <WorkspaceNotice v-if="arranging.message.value" tone="error" :text="i18n.t(arranging.message.value)" />
    <p class="sr-only" role="status">{{ said }}</p>
    <Empty v-if="!modules.length" class="border">
      <EmptyHeader>
        <EmptyTitle>{{ i18n.t('learningOutlineEmpty') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t('syllabusEmpty') }}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent v-if="workspace.can.edit && assistant.available">
        <Button type="button" class="pointer-coarse:h-11" :disabled="!!assistant.asking" @click="draft"><Sparkles aria-hidden="true" />{{ i18n.t('teachAskDraft') }}</Button>
      </EmptyContent>
    </Empty>
    <div v-else ref="list">
      <MovingList class="grid gap-4 divide-y-0!">
        <li v-for="(module, at) in modules" :key="module.id">
          <SyllabusModule :module="module" :can="workspace.can" :owned="owned" :first="at === 0" :last="at === modules.length - 1" :start-open="short || !module.lectures.length"
            @step="step(row('module', module), $event)" @edit="name(row('module', module))" @publish="emit('publish', { kind: 'module', id: module.id })" @withdraw="ask(row('module', module), 'withdraw')" @remove="ask(row('module', module), 'remove')">
            <MovingList v-if="module.lectures.length" :aria-label="module.title">
              <li v-for="(lecture, index) in module.lectures" :key="lecture.id">
                <SyllabusLecture :lecture="lecture" :modules="modules" :can="workspace.can" :owned="owned" :first="index === 0" :last="index === module.lectures.length - 1"
                  @step="step(row('lecture', lecture), $event)" @move="move(row('lecture', lecture), $event)" @rename="name(row('lecture', lecture))" @publish="emit('publish', { kind: 'lecture', id: lecture.id })"
                  @withdraw="ask(row('lecture', lecture), 'withdraw')" @remove="ask(row('lecture', lecture), 'remove')" />
              </li>
            </MovingList>
            <div v-if="workspace.can.edit" :class="{ 'border-t': module.lectures.length }">
              <AddRow :label="i18n.t('learningAddLecture')" :name="i18n.t('lectureTitleField')" :add="addLecture(module.id)" :disabled="workspace.lectures.length >= learningLimits.lectures" />
            </div>
          </SyllabusModule>
        </li>
      </MovingList>
    </div>
    <div v-if="workspace.can.edit" class="rounded-xl border border-dashed">
      <AddRow :label="i18n.t('learningAddModule')" :name="i18n.t('learningModuleTitle')" :add="addModule" :disabled="workspace.modules.length >= learningLimits.modules" />
    </div>

    <PartSheet v-if="naming" :id="naming.id" :key="naming.id" v-model:open="namingOpen" :kind="naming.kind" :workspace="workspace" @take="emit('take', $event)" />
    <ConfirmAction v-model:open="withdrawOpen" :title="i18n.t('learningWithdraw')" :target="asked?.title" :description="i18n.t('learningWithdrawConfirm')" :confirm-label="i18n.t('learningWithdraw')"
      :busy="ending.busy.value" :error="failed" @confirm="asked && ending.save({ ...asked, act: 'withdraw' })" />
    <ConfirmAction v-model:open="removeOpen" destructive :title="i18n.t('learningDeleteNamed', { title: asked?.title ?? '' })" :description="i18n.t(asked?.kind === 'module' ? 'learningDeleteModuleConfirm' : 'learningDeleteLectureConfirm')"
      :confirm-label="i18n.t(asked?.kind === 'module' ? 'learningDeleteModule' : 'learningDeleteLecture')" :busy="ending.busy.value" :error="failed" @confirm="asked && ending.save({ ...asked, act: 'remove' })" />
  </PageSection>
</template>
