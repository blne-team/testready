<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { Eye } from '@lucide/vue'
import { findLocale, lessonCaptions, lessonLimits, parseLessonCaptions, supportedLocales, type LessonWorkspace } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/ui/components/sheet'
import { Skeleton } from '@/ui/components/skeleton'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import LessonMediaPlayer from '@/ui/LessonMediaPlayer.vue'
import LessonText from '@/ui/LessonText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { draftLessonMedia, manager, type LessonForm } from './api'
import ConfirmAction from './ConfirmAction.vue'
import LearningSourcePicker from './LearningSourcePicker.vue'
import LessonLinkFields from './LessonLinkFields.vue'
import LessonMediaFields from './LessonMediaFields.vue'
import LessonPracticeFields from './LessonPracticeFields.vue'
import { practiceEditionStale } from './lessonPractice'
import PublicationBadge from './PublicationBadge.vue'
import { useDiscardGuard } from './useDiscardGuard'
import { useManagerRoute } from './useManagerRoute'

/** Edits a lesson draft (text, recording, sources, links and practice) and publishes or withdraws it. */
const props = defineProps<{ workspace: LessonWorkspace; collectionId: string; lessonId: string; spaceId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ denied: []; saved: [id: string] }>()
const i18n = useI18nStore()
const id = useId()
const { open } = useManagerRoute()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const draft = ref<LessonForm>()
const saved = ref('')
const captions = ref('')
const editions = computed(() => props.workspace.banks.filter(bank => bank.locale === draft.value?.locale))
const captionCues = computed(() => draft.value?.media ? parseLessonCaptions(captions.value, draft.value.media.durationMs) : [])
const dirty = computed(() => !!draft.value && (JSON.stringify(draft.value) !== saved.value ||
  (!!draft.value.media && JSON.stringify(captionCues.value) !== JSON.stringify(draft.value.media.cues))))
const valid = computed(() => {
  const lesson = draft.value
  return !!lesson && !!lesson.title.trim() && captionCues.value !== null &&
    !!(lesson.body.trim() || lesson.references.length || lesson.links.length || lesson.media) &&
    Number.isInteger(lesson.position) && lesson.position >= 1 && lesson.position <= lessonLimits.position &&
    lesson.links.every(link => link.title.trim() && link.url.startsWith('https://'))
})
const publishBlocked = computed(() => {
  const lesson = draft.value
  return !lesson || dirty.value || practiceEditionStale(lesson.practice, editions.value) || (!!lesson.media && !lesson.media.cues.length) ||
    lesson.references.some(ref => !props.workspace.materials.some(item => item.id === ref.materialId && item.revision === ref.revision))
})

useDiscardGuard(() => props.canWrite && dirty.value)

async function load(signal: AbortSignal, lessonId = props.lessonId) {
  const { lesson } = await manager(signal).lesson(lessonId)
  if (signal.aborted) return
  draft.value = lesson
  captions.value = lesson.media?.cues.length ? lessonCaptions(lesson.media.cues, true) : ''
  saved.value = JSON.stringify(lesson)
}

onMounted(() => {
  if (props.lessonId !== 'new') return void run(load, undefined, 'lessonUnavailable')
  const space = props.workspace.spaces.find(item => item.id === props.spaceId)
  const locale = space?.locale ?? i18n.locale
  const siblings = props.workspace.lessons.filter(item => item.spaceId === props.spaceId && item.locale === locale)
  draft.value = {
    id: crypto.randomUUID(), collectionId: props.collectionId, spaceId: props.spaceId, revision: null, publishedRevision: null,
    title: '', locale, position: Math.max(0, ...siblings.map(item => item.position)) + 1, objectives: '', body: '',
    references: [], links: [], media: null, practice: null,
  }
  saved.value = JSON.stringify(draft.value)
})

function selectLocale(value: unknown) {
  const locale = findLocale(String(value))?.code
  if (!draft.value || !locale) return
  draft.value.locale = locale
  draft.value.practice = null
}

function save() {
  const lesson = draft.value
  const cues = captionCues.value
  if (!lesson || !valid.value || !cues || !props.canWrite) return
  return run(async signal => {
    await manager(signal).saveLesson({ ...lesson, media: lesson.media && { ...lesson.media, cues } })
    await load(signal, lesson.id)
    if (signal.aborted) return
    emit('saved', lesson.id)
    toast.success(i18n.t('lessonSaved'))
    if (props.lessonId === 'new') await open({ lesson: lesson.id }, { replace: true })
  })
}

function reloadAfterUpload() {
  const lesson = draft.value
  if (!lesson) return
  return run(async signal => {
    await load(signal, lesson.id)
    if (signal.aborted) return
    emit('saved', lesson.id)
    toast.success(i18n.t('lessonMediaUploaded'))
  })
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const lesson = draft.value
  if (!lesson || lesson.revision === null || !props.canPublish) return
  const { revision } = lesson
  return run(async signal => {
    await manager(signal).lessonStatus(lesson.id, revision, action)
    if (action === 'withdraw' && dirty.value) {
      // Keep unsaved edits; only the publication state changed on the server.
      lesson.publishedRevision = null
      saved.value = JSON.stringify({ ...JSON.parse(saved.value), publishedRevision: null })
    } else {
      await load(signal, lesson.id)
    }
    if (signal.aborted) return
    done?.()
    emit('saved', lesson.id)
    toast.success(i18n.t(action === 'publish' ? 'lessonPublished' : 'lessonWithdrawn'))
  })
}
</script>

<template>
  <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)" />
  <div v-else-if="!draft" class="grid gap-4" role="status" :aria-label="i18n.t('managerLoading')">
    <Skeleton class="h-72 w-full" />
    <Skeleton class="h-40 w-full" />
  </div>
  <form v-else class="grid min-w-0 gap-4" @submit.prevent="save">
    <fieldset class="grid min-w-0 gap-4" :disabled="busy">
      <Card>
        <CardHeader>
          <CardTitle class="text-lg wrap-break-word">{{ draft.title.trim() || i18n.t('lessonNew') }}</CardTitle>
          <CardDescription>{{ workspace.spaces.find(space => space.id === draft!.spaceId)?.title }}</CardDescription>
          <CardAction><PublicationBadge :revision="draft.revision" :published-revision="draft.publishedRevision" /></CardAction>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel :for="id + '-title'">{{ i18n.t('lessonTitleField') }}</FieldLabel>
              <Input :id="id + '-title'" v-model="draft.title" required :maxlength="lessonLimits.title" :readonly="!canWrite" />
            </Field>
            <div class="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel :for="id + '-locale'">{{ i18n.t('materialLanguage') }}</FieldLabel>
                <NativeSelect :id="id + '-locale'" :model-value="draft.locale" :disabled="!canWrite" @update:model-value="selectLocale">
                  <NativeSelectOption v-for="locale in supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel :for="id + '-position'">{{ i18n.t('lessonOrder') }}</FieldLabel>
                <Input :id="id + '-position'" v-model.number="draft.position" type="number" required min="1" :max="lessonLimits.position" :readonly="!canWrite" />
              </Field>
            </div>
            <Field>
              <FieldLabel :for="id + '-objectives'">{{ i18n.t('lessonObjectives') }}</FieldLabel>
              <Textarea :id="id + '-objectives'" v-model="draft.objectives" rows="3" :maxlength="lessonLimits.objectives" :readonly="!canWrite" />
            </Field>
            <Field>
              <FieldLabel :for="id + '-body'">{{ i18n.t('lessonBody') }}</FieldLabel>
              <Textarea :id="id + '-body'" v-model="draft.body" rows="14" class="max-h-[70svh]" :maxlength="lessonLimits.body" :readonly="!canWrite" />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">{{ i18n.t('lessonMedia') }}</CardTitle>
        </CardHeader>
        <CardContent>
          <LessonMediaFields v-model:captions="captions" :lesson-id="draft.id" :revision="draft.revision" :media="draft.media" :locked="dirty"
            :captions-invalid="captionCues === null" :readonly="!canWrite" @uploaded="reloadAfterUpload" @remove="draft.media = null; captions = ''"
            @denied="emit('denied')" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">{{ i18n.t('lessonSourcesAndLinks') }}</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <LearningSourcePicker :key="draft.id" v-model="draft.references" :materials="workspace.materials" :readonly="!canWrite" />
            <LessonLinkFields v-model="draft.links" :readonly="!canWrite" />
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">{{ i18n.t('lessonPracticeSets') }}</CardTitle>
        </CardHeader>
        <CardContent>
          <LessonPracticeFields :key="draft.locale" v-model="draft.practice" :collection-id="collectionId" :editions="editions" :readonly="!canWrite"
            @denied="emit('denied')" />
        </CardContent>
      </Card>
    </fieldset>

    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <div class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 md:sticky md:bottom-4 md:z-10 md:shadow-sm">
      <Button v-if="canWrite" type="submit" :disabled="busy || !valid || !dirty"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('lessonSave') }}</Button>
      <Button v-if="canPublish && draft.revision !== null && draft.publishedRevision !== draft.revision" variant="outline" type="button"
        :disabled="busy || publishBlocked" @click="setStatus('publish')">{{ i18n.t('lessonPublish') }}</Button>
      <ConfirmAction v-if="canPublish && draft.publishedRevision !== null" :title="i18n.t('lessonWithdraw')" :target="draft.title"
        :description="i18n.t('lessonWithdrawEffect')" :confirm-label="i18n.t('lessonWithdraw')" destructive :busy="busy"
        :error="message && i18n.t(message)" @confirm="done => setStatus('withdraw', done)">
        <Button variant="ghost" type="button" :disabled="busy">{{ i18n.t('lessonWithdraw') }}</Button>
      </ConfirmAction>
      <Sheet>
        <SheetTrigger as-child>
          <Button variant="ghost" type="button"><Eye aria-hidden="true" />{{ i18n.t('lessonPreview') }}</Button>
        </SheetTrigger>
        <SheetContent class="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>{{ i18n.t('lessonPreview') }}</SheetTitle>
            <SheetDescription>{{ i18n.t('lessonPreviewHint') }}</SheetDescription>
          </SheetHeader>
          <article class="grid gap-4 px-4 pb-6" :lang="draft.locale" dir="auto">
            <h2 class="text-xl font-semibold wrap-break-word">{{ draft.title }}</h2>
            <LessonMediaPlayer v-if="draft.media" :key="draft.media.id" :media="{ ...draft.media, cues: captionCues ?? draft.media.cues }"
              :src="draftLessonMedia(draft.id, draft.media.id)" :title="draft.title" :locale="draft.locale" />
            <LessonText :objectives="draft.objectives" :body="draft.body" />
          </article>
        </SheetContent>
      </Sheet>
      <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(dirty ? 'contentUnsavedChanges' : 'contentAllSaved') }}</span>
    </div>
  </form>
</template>
