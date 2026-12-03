<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ArrowUpIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { learningToolLimits, type CanvasItem, type TutorCanvasAction, type PersonalSpace, type PersonalTutorTurn } from '@exameow/shared'
import { HostedRequestError } from '@/api/hosted'
import { curatedSourceKey, personalLearning, type CuratedReference } from '@/api/personalLearning'
import HostedTutorReply from '@/components/workspace/HostedTutorReply.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{
  id: string
  space: PersonalSpace
  references: CuratedReference[]
  canAsk: boolean
  prepare: () => Promise<CanvasItem[] | null>
  selectionCount: number
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
}>()
const emit = defineEmits<{ closed: []; denied: [error: HostedRequestError]; sourcesChanged: [signal: AbortSignal] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(error => emit('denied', error))
const headingId = useId()
const inputId = useId()
const heading = ref<HTMLElement>()
const transcript = ref<HTMLElement>()
const composer = ref<HTMLTextAreaElement>()
const open = ref(false)
const loaded = ref(false)
const turns = ref<PersonalTutorTurn[]>([])
const before = ref<number>()
const draft = ref('')
const pending = ref('')
const omitted = ref(new Set<string>())
const selectedPrivate = ref(new Set<string>())
const activePrivate = computed(() => props.space.sources.filter(source => selectedPrivate.value.has(source.id)).map(source => source.id))
const activeCurated = computed(() => props.references.map(curatedSourceKey).filter(key => !omitted.value.has(key)))
const availableSources = computed(() => props.space.sources.length + props.references.length)
const sourceCount = computed(() => activePrivate.value.length + activeCurated.value.length)

function selectSource(key: string, selected: boolean) {
  const next = new Set(omitted.value)
  if (selected) next.delete(key)
  else next.add(key)
  omitted.value = next
}

function selectPrivate(id: string, selected: boolean) {
  const next = new Set(selectedPrivate.value)
  if (selected) next.add(id)
  else next.delete(id)
  selectedPrivate.value = next
}

async function load(signal: AbortSignal, earlier?: number) {
  const page = await personalLearning.conversation(props.id, signal, earlier)
  if (signal.aborted) return
  turns.value = earlier === undefined ? page.turns : [...page.turns, ...turns.value]
  before.value = page.before
  loaded.value = true
}

function read(earlier?: number) {
  void run(async signal => {
    const log = transcript.value
    const prevHeight = log?.scrollHeight ?? 0
    await load(signal, earlier)
    if (signal.aborted) return
    await nextTick()
    if (log) log.scrollTop = earlier === undefined ? log.scrollHeight : log.scrollTop + log.scrollHeight - prevHeight
  }, undefined, 'personalConversationLoadError')
}

async function show(focusComposer = false) {
  open.value = true
  if (!busy.value) read()
  await nextTick()
  if (focusComposer && composer.value) composer.value.focus({ preventScroll: true })
  else heading.value?.focus({ preventScroll: true })
}

function hide() {
  open.value = false
  emit('closed')
}

function send(question = draft.value) {
  const prompt = question.trim()
  if (!prompt || !loaded.value || !props.canAsk || busy.value) return
  void run(async signal => {
    const items = await props.prepare()
    if (signal.aborted) return
    if (!items) {
      message.value = 'canvasSaveBeforeAsk'
      return
    }
    pending.value = prompt
    try {
      const { turn } = await personalLearning.ask(props.id, {
        question: prompt, locale: i18n.locale, previous: turns.value.at(-1)?.index ?? 0,
        privateSources: activePrivate.value, curatedSources: activeCurated.value, items: items.map(item => item.id),
      }, signal)
      if (signal.aborted) return
      turns.value.push(turn)
      if (draft.value.trim() === prompt) draft.value = ''
    } catch (error) {
      if (error instanceof HostedRequestError && (error.status === 409 || error.status === 404) && !signal.aborted) {
        emit('sourcesChanged', signal)
        await load(signal)
        message.value = 'personalConversationChanged'
        return
      }
      throw error
    } finally {
      pending.value = ''
    }
  }, undefined, 'workspaceTutorReplyError')
}

watch([() => turns.value.at(-1)?.index, pending], async () => {
  await nextTick()
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
})

defineExpose({ show, hide, open })
</script>

<template>
  <aside v-show="open" class="personal-tutor" :aria-labelledby="headingId" @keydown.esc.stop="hide">
    <header class="tutor-head">
      <h2 :id="headingId" ref="heading" tabindex="-1">{{ i18n.t('workspaceTutorTitle') }}</h2>
      <button type="button" class="tutor-icon" :aria-label="i18n.t('workspaceTutorClose')" @click="hide"><XMarkIcon class="size-5" aria-hidden="true" /></button>
    </header>
    <div ref="transcript" class="personal-transcript" role="log" tabindex="0" :aria-label="i18n.t('workspaceTutorConversation')">
      <button v-if="before" class="btn-text" type="button" :disabled="busy" @click="read(before)">{{ i18n.t('personalEarlierTurns') }}</button>
      <div v-for="turn in turns" :key="turn.index" class="personal-turn">
        <p class="tutor-question" dir="auto"><span class="sr-only">{{ i18n.t('workspaceTutorYou') }} </span>{{ turn.question }}</p>
        <div v-if="turn.reply">
          <p v-if="!turn.reply.citations?.length" class="reply-evidence">{{ i18n.t('personalGeneralReply') }}</p>
          <HostedTutorReply :reply="turn.reply" :save-to-canvas="saveToCanvas" />
        </div>
        <p v-else class="reply-evidence">{{ i18n.t('personalReplyUnavailable') }}</p>
      </div>
      <p v-if="pending" class="tutor-question" dir="auto">{{ pending }}</p>
      <p v-if="busy" class="reply-evidence" role="status">{{ i18n.t(pending ? 'searchAiThinking' : 'personalConversationLoading') }}</p>
      <p v-else-if="loaded && !turns.length && canAsk" class="reply-evidence">{{ i18n.t('personalConversationEmpty') }}</p>
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
        <button v-if="!loaded" class="btn-text" type="button" @click="read()">{{ i18n.t('savedRetry') }}</button>
      </WorkspaceNotice>
    </div>
    <form v-if="canAsk" class="personal-composer" @submit.prevent="send()">
      <p class="reply-evidence">{{ i18n.t('personalTutorProviderContext') }}</p>
      <details v-if="availableSources" class="tutor-sources">
        <summary>{{ i18n.t('learningSourcesSelected', { n: sourceCount }) }}</summary>
        <div class="source-options">
          <label v-for="source in space.sources" :key="source.id">
            <input type="checkbox" :checked="selectedPrivate.has(source.id)" :disabled="busy" @change="selectPrivate(source.id, ($event.target as HTMLInputElement).checked)" />
            <span dir="auto">{{ source.title }}</span>
          </label>
          <label v-for="source in references" :key="curatedSourceKey(source)">
            <input type="checkbox" :checked="!omitted.has(curatedSourceKey(source))" :disabled="busy" @change="selectSource(curatedSourceKey(source), ($event.target as HTMLInputElement).checked)" />
            <span dir="auto">{{ [source.title, source.edition, source.locator].filter(Boolean).join(' · ') }}</span>
          </label>
        </div>
      </details>
      <p v-if="selectionCount" class="reply-evidence">{{ i18n.t('canvasItemsSelected', { n: selectionCount }) }}</p>
      <label :for="inputId" class="sr-only">{{ i18n.t('learningAskQuestion') }}</label>
      <textarea :id="inputId" ref="composer" v-model="draft" class="input-outlined min-w-0" dir="auto" rows="2" :maxlength="learningToolLimits.queryChars"
        :placeholder="i18n.t('learningAskQuestion')" @keydown.enter.exact="event => { if (!event.isComposing) { event.preventDefault(); send() } }" />
      <div class="composer-actions">
        <button type="button" class="btn-text" :disabled="busy || !loaded" @click="send(i18n.t('personalSelfCheckPrompt'))">{{ i18n.t('learningSelfCheck') }}</button>
        <button type="submit" class="btn-filled" :disabled="busy || !loaded || !draft.trim()" :aria-label="i18n.t('learningAsk')"><ArrowUpIcon class="size-4" aria-hidden="true" /></button>
      </div>
    </form>
    <p v-else class="tutor-denied">{{ i18n.t('learningStudyDenied') }}</p>
  </aside>
</template>

<style scoped>
.personal-tutor { position: absolute; z-index: 2; inset-block: .65rem; inset-inline-end: .65rem; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; width: min(26rem, calc(100% - 1.3rem));
  border-radius: .85rem; border: 1px solid rgb(var(--md-outline-variant)); background: rgb(var(--md-surface-container-lowest)); box-shadow: 0 .45rem 1.4rem #1528492e; }
.tutor-head, .composer-actions { display: flex; justify-content: space-between; align-items: center; gap: .5rem; }
.tutor-head, .personal-transcript, .personal-composer, .tutor-denied { padding: .65rem .85rem; }
.tutor-head { border-block-end: 1px solid rgb(var(--md-outline-variant)); }
.tutor-head h2 { font-weight: 680; }
.tutor-icon { display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: .4rem; }
.tutor-icon:hover { background: rgb(var(--md-surface-container-high)); }
.personal-transcript { overflow-y: auto; overscroll-behavior: contain; font-size: .9rem; }
.personal-turn { display: grid; gap: .65rem; padding-block: .5rem 1rem; }
.tutor-question { justify-self: end; max-width: 90%; background: rgb(var(--md-primary-container)); color: rgb(var(--md-on-primary-container)); border-radius: .65rem; padding: .45rem .65rem; overflow-wrap: anywhere; white-space: pre-wrap; }
.reply-evidence, .tutor-denied { color: rgb(var(--md-on-surface-variant)); font-size: .8rem; }
.personal-composer { display: grid; gap: .35rem; border-block-start: 1px solid rgb(var(--md-outline-variant)); }
.personal-composer textarea { font-size: .9rem; resize: vertical; min-block-size: 3rem; max-block-size: 7rem; }
.personal-composer textarea::placeholder { color: rgb(var(--md-on-surface-variant)); opacity: 1; }
.tutor-sources { font-size: .8rem; }
.tutor-sources summary { cursor: pointer; }
.source-options { display: grid; gap: .3rem; padding-block: .35rem; max-height: 7rem; overflow-y: auto; }
.source-options label { display: flex; align-items: baseline; gap: .45rem; overflow-wrap: anywhere; }
@media (max-height: 650px) { .tutor-head, .personal-transcript, .personal-composer { padding-block: .4rem; } }
</style>
