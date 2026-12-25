<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { ArrowUp, ChevronLeft, History, SquarePen, Square, X } from '@lucide/vue'
import { assistantLimits } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/ui/components/input-group'
import { Spinner } from '@/ui/components/spinner'
import AssistantPast from './AssistantPast.vue'
import AssistantTurn from './AssistantTurn.vue'
import { useAssistant } from './useAssistant'
import { doing, jobWords, startsAt } from './words'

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

function send() {
  if (!draft.value.trim() || assistant.asking) return
  const question = draft.value
  draft.value = ''
  void assistant.ask(question)
}
/** Asks what was offered. The offer is gone with it, so the focus goes on. */
function take(question: string, about?: string | null) {
  void assistant.ask(question, about)
  settle()
}
function onEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing) return
  event.preventDefault()
  send()
}
function stop() {
  const run = assistant.stop()
  if (run && !draft.value) draft.value = run.question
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
        <AssistantTurn v-for="turn in assistant.turns" :key="turn.id" :question="turn.question" :about="turn.about" :reply="turn.reply" :changes="turn.changes" />
        <AssistantTurn v-if="assistant.asking" :question="assistant.asking.question" :about="assistant.asking.about" :reply="assistant.asking.text" :changes="assistant.asking.changes" writing>
          <p v-if="!assistant.asking.text" role="status" class="flex items-center gap-2 text-sm text-muted-foreground"><Spinner aria-hidden="true" />{{ i18n.t(doing(assistant.asking.tool)) }}</p>
        </AssistantTurn>
        <AssistantTurn v-if="assistant.failed" :question="assistant.failed.question" :about="assistant.failed.about" reply="" writing>
          <WorkspaceNotice tone="error" :text="i18n.t(assistant.failed.message)">
            <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" @click="take(assistant.failed.question, assistant.failed.about)">{{ i18n.t('commonRetry') }}</Button>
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
        <InputGroup>
          <InputGroupTextarea v-model="draft" :rows="1" dir="auto" class="field-sizing-content max-h-40 min-h-11 text-base md:text-sm" :maxlength="assistantLimits.questionChars" :placeholder="i18n.t('assistantAsk')" :aria-label="i18n.t('assistantAsk')" @keydown.enter="onEnter" />
          <InputGroupAddon align="inline-end">
            <InputGroupButton v-if="assistant.asking" type="button" variant="outline" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('assistantStop')" @click="stop"><Square aria-hidden="true" /></InputGroupButton>
            <InputGroupButton v-else type="submit" variant="default" size="icon-sm" class="pointer-coarse:size-11" :disabled="!draft.trim()" :aria-label="i18n.t('assistantSend')"><ArrowUp aria-hidden="true" /></InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <p class="text-xs text-muted-foreground">{{ i18n.t('assistantCanErr') }}</p>
      </form>
    </template>
  </section>
</template>
