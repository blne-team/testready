<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Ellipsis, ExternalLink, EyeOff, Send, SlidersHorizontal, Sparkles, Trash2 } from '@lucide/vue'
import { lessonProblems, type AuthoredLecture, type LectureDraft, type PublishedLearning } from '@testready/shared'
import ChangedBy from '@/app/content/ChangedBy.vue'
import { useKept, useSave } from '@/app/requests/data'
import RetryNotice from '@/app/requests/RetryNotice.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import { useAssistantPlace } from '@/assistant/place'
import { useAssistant } from '@/assistant/useAssistant'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import ContentName from '@/ui/text/ContentName.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import SurfaceHeader from '@/ui/page/SurfaceHeader.vue'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Spinner } from '@/ui/components/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import LessonPreview from '@/lesson/player/LessonPreview.vue'
import { lectureMedia, lectureNarrationClip } from '../../studyApi'
import { upsert } from '../../upsert'
import { authoring } from '../api'
import LectureDetailsSheet from './LectureDetailsSheet.vue'
import LectureStatus from './LectureStatus.vue'
import LessonStoryboard from '../storyboard/LessonStoryboard.vue'
import PublishDialog from '../learning/PublishDialog.vue'
import { useNarration } from './useNarration'
import { useLectureDraft, useTrail, useWorkspace } from '../learning/workspace'

/**
 * A lecture on its author's desk: its lesson step by step with what the checks found, or played as learners will see it,
 * and what else it needs before it goes live. The lesson itself is written by the assistant or a connected agent, which a
 * page of it can be pointed out to.
 */
const props = defineProps<{ lecture: LectureDraft }>()
const { id, learningId } = props.lecture
const i18n = useI18nStore()
const router = useRouter()
const assistant = useAssistant()
const kept = useKept()
const { change, retry: reload } = useLectureDraft(id)
const { value: workspace, message: unread, busy: reading, retry, take: takeParts } = useWorkspace(learningId)
const learning = computed(() => workspace.value?.learning)
const above = useTrail(() => learning.value)
const trail = computed(() => [...above.value, ...learning.value ? [{ to: { name: 'teach-learning', params: { learningId } }, label: learning.value.title }] : []])
useAssistantPlace(() => ({ place: { kind: 'preparing', what: 'lecture', id }, label: props.lecture.title }))

/** Puts what a request answered in its place. When it was not this page that moved the lecture on, its lesson may be another too. */
function take(parts: Partial<PublishedLearning>, ours = false) {
  const { revision } = props.lecture
  takeParts(parts)
  const now = parts.lectures?.find(lecture => lecture.id === id)
  if (!now) return
  change(now)
  if (!ours && now.revision !== revision) void reload()
}
const takeLecture = (lecture: AuthoredLecture, ours: boolean) => take({ lectures: upsert(workspace.value?.lectures ?? [], lecture) }, ours)

const lesson = computed(() => props.lecture.lesson)
const problems = computed(() => lesson.value ? lessonProblems(lesson.value) : [])
const narration = useNarration(() => props.lecture, { change, reload })
const media = (file: string) => lectureMedia(id, file)

const view = ref<'storyboard' | 'preview'>('storyboard')
const board = useTemplateRef<InstanceType<typeof LessonStoryboard>>('board')
/** The step the preview opens at; none opens the card a lesson starts with. */
const start = ref<number>()
function play(step: number) {
  start.value = step
  view.value = 'preview'
}

const canEdit = computed(() => !!workspace.value?.can.edit)
const publishes = computed(() => !!workspace.value?.can.publish && !learning.value!.owned)
const live = computed(() => props.lecture.publishedRevision !== null)
const [detailsOpen, publishOpen, withdrawOpen, removeOpen] = [ref(false), ref(false), ref(false), ref(false)]
const withdrawing = useSave((_nothing: void, signal) => authoring.withdraw('lecture', id, signal), {
  takes(parts) {
    withdrawOpen.value = false
    take(parts)
    toast.success(i18n.t('syllabusWithdrawn', { title: props.lecture.title }))
  },
})
const removing = useSave((_nothing: void, signal) => authoring.remove('lecture', id, signal), {
  async onSaved() {
    const { title } = props.lecture
    await router.replace({ name: 'teach-learning', params: { learningId } })
    await kept.drop(authoring.lecture(id))
    toast.success(i18n.t('syllabusDeleted', { title }))
  },
})

function draft() {
  assistant.open = true
  void assistant.ask(i18n.t('lectureAskDraft'))
}
</script>

<template>
  <Tabs v-model="view" class="flex min-h-0 flex-1 flex-col gap-0" @update:model-value="start = undefined">
    <SurfaceHeader :trail="trail">
      <ContentName>{{ lecture.title }}</ContentName>
      <template #detail>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground"><StateBadge v-if="learning && !learning.owned" :state="lecture.state" /><ChangedBy v-if="lecture.changed" :changed="lecture.changed" /></div>
      </template>
      <template v-if="workspace" #actions>
        <div class="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" aria-haspopup="dialog" :aria-label="i18n.t('lectureDetails')" @click="detailsOpen = true"><SlidersHorizontal aria-hidden="true" /><span class="max-sm:hidden">{{ i18n.t('learningDetails') }}</span></Button>
          <Button v-if="publishes && lesson && lecture.state !== 'published'" type="button" size="sm" class="pointer-coarse:h-11" aria-haspopup="dialog" :disabled="!!narration.missing.value" @click="publishOpen = true"><Send aria-hidden="true" />{{ i18n.t('learningPublish') }}</Button>
          <DropdownMenu v-if="live || lecture.removable">
            <DropdownMenuTrigger as-child><Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('syllabusItemActions', { title: lecture.title })"><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="[&_[role=menuitem]]:pointer-coarse:min-h-11">
              <DropdownMenuItem v-if="live" as-child><RouterLink :to="{ name: 'lecture', params: { learningId, lectureId: id } }"><ExternalLink aria-hidden="true" />{{ i18n.t('teachAsLearner') }}</RouterLink></DropdownMenuItem>
              <DropdownMenuItem v-if="publishes && live" @select="withdrawing.clear(); withdrawOpen = true"><EyeOff aria-hidden="true" />{{ i18n.t('learningWithdraw') }}</DropdownMenuItem>
              <DropdownMenuItem v-if="lecture.removable" variant="destructive" @select="removing.clear(); removeOpen = true"><Trash2 aria-hidden="true" />{{ i18n.t('learningDeleteLecture') }}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
      <template v-if="lesson" #progress>
        <TabsList class="pointer-coarse:h-11">
          <TabsTrigger value="storyboard" class="px-3">{{ i18n.t('lessonStoryboard') }}</TabsTrigger>
          <TabsTrigger value="preview" class="px-3">{{ i18n.t('lessonPreview') }}</TabsTrigger>
        </TabsList>
      </template>
    </SurfaceHeader>
    <RetryNotice v-if="unread" class="shrink-0" :message="unread" :busy="reading" @retry="retry" />

    <template v-if="lesson">
      <TabsContent value="storyboard" class="@container min-h-0 flex-1 overflow-y-auto bg-muted/40">
        <!-- The end of the page clears the assistant's button, which floats over it. -->
        <div class="grid gap-8 p-4 pb-24 @4xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div class="self-start @4xl:sticky @4xl:top-4 @4xl:col-start-2 @4xl:row-start-1">
            <LectureStatus :lecture="lecture" :lesson="lesson" :problems="problems" :narration="narration" :can-edit="canEdit" :can-narrate="!!workspace?.can.narrate" :publishes="publishes" @show="board?.show($event)" @details="detailsOpen = true" />
          </div>
          <LessonStoryboard ref="board" class="@4xl:col-start-1 @4xl:row-start-1" :lesson="lesson" :problems="problems" :media-url="media" :askable="assistant.available" @open="play" @ask="assistant.point($event)" />
        </div>
      </TabsContent>
      <TabsContent value="preview" class="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
        <LessonPreview :key="`${lecture.revision}:${start}`" :lesson="lesson" :narration="lecture.narration" :start="start" :title="lecture.title" :objectives="lecture.objectives" :clip-url="clip => lectureNarrationClip(id, clip)" :media-url="media" />
      </TabsContent>
    </template>
    <div v-else class="grid min-h-0 flex-1 place-items-center overflow-y-auto bg-muted/40 p-4">
      <Empty class="max-w-lg border bg-background">
        <EmptyHeader>
          <EmptyMedia variant="icon"><domain.lecture aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('lessonEmptyTitle') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t(assistant.available ? 'lectureEmpty' : 'lectureEmptyAgent') }}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent v-if="canEdit">
          <Button v-if="assistant.available" type="button" class="pointer-coarse:h-11" :disabled="!!assistant.asking" @click="draft"><Spinner v-if="assistant.asking" aria-hidden="true" /><Sparkles v-else aria-hidden="true" />{{ i18n.t('teachAskDraft') }}</Button>
          <Button type="button" variant="outline" class="pointer-coarse:h-11" aria-haspopup="dialog" @click="detailsOpen = true">{{ i18n.t('lectureSayFirst') }}</Button>
        </EmptyContent>
      </Empty>
    </div>

    <template v-if="workspace">
      <LectureDetailsSheet v-model:open="detailsOpen" :lecture="lecture" :workspace="workspace" @saved="takeLecture($event, true); retry()" @overtaken="takeLecture($event, false)" />
      <PublishDialog v-if="publishes" v-model:open="publishOpen" :workspace="workspace" :only="`lecture:${id}`" @take="take" />
    </template>
    <ConfirmAction v-model:open="withdrawOpen" :title="i18n.t('learningWithdraw')" :target="lecture.title" :description="i18n.t('learningWithdrawConfirm')" :confirm-label="i18n.t('learningWithdraw')"
      :busy="withdrawing.busy.value" :error="withdrawing.message.value && i18n.t(withdrawing.message.value)" @confirm="withdrawing.save()" />
    <ConfirmAction v-model:open="removeOpen" destructive :title="i18n.t('learningDeleteNamed', { title: lecture.title })" :description="i18n.t('learningDeleteLectureConfirm')" :confirm-label="i18n.t('learningDeleteLecture')"
      :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" @confirm="removing.save()" />
  </Tabs>
</template>
