<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { ArrowUp, ChevronLeft, History, ImagePlus, Mic, SquarePen, Square, X } from '@lucide/vue'
import { assistantLimits } from '@testready/shared'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import FilePicker from '@/ui/controls/FilePicker.vue'
import { storedImageAccept } from '@/ui/documents/image'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/ui/components/input-group'
import { Spinner } from '@/ui/components/spinner'
import AssistantPast from './AssistantPast.vue'
import AssistantTurn from './AssistantTurn.vue'
import { pictureUrl } from '../api'
import { useAssistant } from '../useAssistant'
import { useDictation } from './useDictation'
import { usePicture, type Picture } from './usePicture'
import { doing, jobWords, startsAt } from '../words'

/**
 * The conversation, beside the page and never over it: on wide screens the page makes room, and on phones it is a sheet
 * over the lower part, with what it explains in view above. The page stays in use all the while.
 */
const i18n = useI18nStore()
const assistant = useAssistant()
const { tutorDock: wide } = useLayoutBreakpoints()
const id = useId()
const past = ref(false)
const draft = ref('')
const log = useTemplateRef<HTMLElement>('log')
const field = useTemplateRef<HTMLFormElement>('field')
const heading = useTemplateRef<HTMLElement>('heading')
const typing = () => field.value?.querySelector('textarea')?.focus({ preventScroll: true })
// A phone's keyboard comes up only when they tap the field: it would cover what they ask about.
const settle = () => { if (wide.value) typing(); else heading.value?.focus({ preventScroll: true }) }
onMounted(settle)
watch(() => assistant.about, words => { if (words && wide.value) typing() })

const starts = computed(() => startsAt(assistant.job, assistant.here))
const empty = computed(() => !assistant.turns.length && !assistant.asking && !assistant.failed)

const { picture, offered: pictures, busy: preparing, message: pictureFailed, choose, paste, drop } = usePicture()
/** What they said joins what they typed, to be read over and sent by them. */
const dictation = useDictation(text => {
  draft.value = [draft.value.trimEnd(), text].filter(Boolean).join(' ').slice(0, assistantLimits.questionChars)
  typing()
})
const { offered: speaking, phase, writing, message: speechFailed } = dictation
const ready = computed(() => !!(draft.value.trim() || picture.value) && !preparing.value && !dictation.busy.value)

function send() {
  if (!ready.value || assistant.asking) return
  // A picture on its own asks what it is.
  const [question, shown] = [draft.value.trim() || i18n.t('assistantPictureAsk'), picture.value]
  draft.value = ''
  drop()
  void assistant.ask(question, undefined, shown)
}
/** Asks what was offered. The offer is gone with it, so the focus goes on. */
function take(question: string, about?: string | null, shown?: Picture | null) {
  void assistant.ask(question, about, shown)
  settle()
}
function onEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing) return
  event.preventDefault()
  send()
}
function stop() {
  const run = assistant.stop()
  if (run && !draft.value && !picture.value) [draft.value, picture.value] = [run.question, run.picture]
  typing()
}

/** The newest question comes to the top once it is asked, so that its answer can be read as it is written. */
watch(() => assistant.asking?.id ?? assistant.turns.at(-1)?.id, async () => {
  await nextTick()
  const latest = [...log.value?.querySelectorAll<HTMLElement>('[data-turn]') ?? []].at(-1)
  if (latest) log.value!.scrollTop = latest.offsetTop - 16
}, { immediate: true })

const earlier = useRequestTask()
const readBefore = () => earlier.run(async signal => {
  const height = log.value!.scrollHeight
  await assistant.read(assistant.conversation, signal, assistant.before)
  await nextTick()
  if (!signal.aborted) log.value!.scrollTop += log.value!.scrollHeight - height
}, 'requestLoadFailed')
</script>

<template>
  <section role="dialog" :aria-labelledby="`${id}-title`" class="z-40 flex min-h-0 flex-col bg-background max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-[62dvh] max-lg:animate-in max-lg:rounded-t-2xl max-lg:border-t max-lg:pb-[env(safe-area-inset-bottom)] max-lg:shadow-[0_-12px_40px_rgb(0_0_0/0.25)] max-lg:duration-200 max-lg:slide-in-from-bottom-8 lg:sticky lg:top-0 lg:h-dvh lg:w-96 lg:shrink-0 lg:border-s xl:w-[26rem]"
    @keydown.esc="assistant.open = false">
    <header class="flex min-h-14 shrink-0 items-center gap-1 border-b ps-4 pe-2">
      <Button v-if="past" type="button" variant="ghost" size="icon" class="-ms-2 pointer-coarse:size-11" :aria-label="i18n.t('commonBack')" @click="past = false"><ChevronLeft class="rtl:rotate-180" aria-hidden="true" /></Button>
      <h2 :id="`${id}-title`" ref="heading" tabindex="-1" class="min-w-0 flex-1 truncate font-semibold outline-none">{{ i18n.t(past ? 'assistantPast' : jobWords[assistant.job].name) }}</h2>
      <template v-if="!past">
        <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :aria-label="i18n.t('assistantPast')" :title="i18n.t('assistantPast')" @click="past = true"><History aria-hidden="true" /></Button>
        <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :disabled="empty" :aria-label="i18n.t('assistantNew')" :title="i18n.t('assistantNew')" @click="assistant.begin(); settle()"><SquarePen aria-hidden="true" /></Button>
      </template>
      <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :aria-label="i18n.t('overlayClose')" @click="assistant.open = false"><X aria-hidden="true" /></Button>
    </header>

    <AssistantPast v-if="past" @chosen="past = false" />
    <template v-else>
      <div ref="log" role="log" tabindex="0" :aria-label="i18n.t('assistantConversation')" class="relative grid min-h-0 flex-1 content-start gap-6 overflow-y-auto overscroll-contain p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <ul v-if="empty" class="grid gap-2">
          <li v-for="key in starts" :key="key"><Button type="button" variant="outline" class="h-auto min-h-11 w-full justify-start py-2 text-start whitespace-normal" @click="take(i18n.t(key))">{{ i18n.t(key) }}</Button></li>
        </ul>
        <Button v-if="assistant.before" type="button" variant="outline" size="sm" class="justify-self-center pointer-coarse:h-11" :disabled="earlier.busy.value" @click="readBefore">{{ i18n.t('assistantBefore') }}</Button>
        <AssistantTurn v-for="turn in assistant.turns" :key="turn.id" :question="turn.question" :about="turn.about" :picture="turn.picture ? pictureUrl(turn.picture) : undefined" :reply="turn.reply" :changes="turn.changes" />
        <AssistantTurn v-if="assistant.asking" :question="assistant.asking.question" :about="assistant.asking.about" :picture="assistant.asking.shown ?? undefined" :reply="assistant.asking.text" :changes="assistant.asking.changes" writing>
          <p v-if="!assistant.asking.text" role="status" class="flex items-center gap-2 text-sm text-muted-foreground"><Spinner aria-hidden="true" />{{ i18n.t(doing(assistant.asking.tool)) }}</p>
        </AssistantTurn>
        <AssistantTurn v-if="assistant.failed" :question="assistant.failed.question" :about="assistant.failed.about" :picture="assistant.failed.shown ?? undefined" reply="" writing>
          <WorkspaceNotice tone="error" :text="i18n.t(assistant.failed.message)">
            <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" @click="take(assistant.failed.question, assistant.failed.about, assistant.failed.picture)">{{ i18n.t('commonRetry') }}</Button>
          </WorkspaceNotice>
        </AssistantTurn>
      </div>

      <form ref="field" class="grid shrink-0 gap-2 border-t p-3" @submit.prevent="send">
        <div v-if="assistant.about || (assistant.here.label && assistant.aboutPage)" class="flex min-w-0">
          <span class="flex max-w-full items-center gap-1 rounded-md bg-muted py-0.5 ps-2.5 pe-0.5 text-sm">
            <span class="min-w-0 truncate">{{ i18n.t('assistantAbout') }} <bdi>{{ assistant.about ?? assistant.here.label }}</bdi></span>
            <Button type="button" variant="ghost" size="icon-sm" class="shrink-0 pointer-coarse:size-9" :aria-label="i18n.t('assistantAboutOff')" v-show="assistant.about || assistant.here.question !== 'waits'" @click="assistant.about ? assistant.about = null : assistant.aboutPage = false"><X aria-hidden="true" /></Button>
          </span>
        </div>
        <div v-if="picture" class="flex items-start gap-1">
          <img :src="picture.preview" :alt="i18n.t('assistantPicture')" class="h-16 max-w-32 rounded-md border bg-muted object-contain" />
          <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('assistantPictureRemove')" @click="drop(); typing()"><X aria-hidden="true" /></Button>
        </div>
        <p v-if="preparing || phase === 'listening' || writing" role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
          <Mic v-if="phase === 'listening'" class="size-4 animate-pulse text-destructive" aria-hidden="true" /><Spinner v-else aria-hidden="true" />{{ i18n.t(preparing ? 'assistantPicturePreparing' : writing ? 'assistantWritingDown' : 'assistantListening') }}
        </p>
        <p v-for="failure in [pictureFailed, speechFailed].filter(entry => entry !== null)" :key="String(failure)" role="alert" class="text-sm text-destructive">{{ i18n.t(failure) }}</p>
        <InputGroup>
          <InputGroupTextarea v-model="draft" :rows="1" dir="auto" class="field-sizing-content max-h-40 min-h-11 text-base md:text-sm" :maxlength="assistantLimits.questionChars" :placeholder="i18n.t('assistantAsk')" :aria-label="i18n.t('assistantAsk')" @keydown.enter="onEnter" @paste="paste" />
          <InputGroupAddon :align="pictures || speaking ? 'block-end' : 'inline-end'">
            <FilePicker v-if="pictures" v-slot="{ open: pick }" :accept="storedImageAccept" @select="choose">
              <InputGroupButton type="button" size="icon-sm" class="pointer-coarse:size-11" :disabled="preparing" :aria-label="i18n.t('assistantPictureAdd')" :title="i18n.t('assistantPictureAdd')" @click="pick"><ImagePlus aria-hidden="true" /></InputGroupButton>
            </FilePicker>
            <InputGroupButton v-if="speaking && phase === 'listening'" type="button" size="icon-sm" class="text-destructive pointer-coarse:size-11" :aria-label="i18n.t('assistantDictateStop')" :title="i18n.t('assistantDictateStop')" @click="dictation.end"><Square aria-hidden="true" /></InputGroupButton>
            <InputGroupButton v-else-if="speaking" type="button" size="icon-sm" class="pointer-coarse:size-11" :disabled="dictation.busy.value" :aria-label="i18n.t('assistantDictate')" :title="i18n.t('assistantDictate')" @click="dictation.begin"><Mic aria-hidden="true" /></InputGroupButton>
            <InputGroupButton v-if="assistant.asking" type="button" variant="outline" size="icon-sm" class="ms-auto pointer-coarse:size-11" :aria-label="i18n.t('assistantStop')" @click="stop"><Square aria-hidden="true" /></InputGroupButton>
            <InputGroupButton v-else type="submit" variant="default" size="icon-sm" class="ms-auto pointer-coarse:size-11" :disabled="!ready" :aria-label="i18n.t('assistantSend')"><ArrowUp aria-hidden="true" /></InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <p class="text-xs text-muted-foreground">{{ i18n.t('assistantCanErr') }}</p>
      </form>
    </template>
  </section>
</template>
