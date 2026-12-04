<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { BookOpenIcon, PencilSquareIcon, SparklesIcon } from '@heroicons/vue/24/outline'
import { personalLearningLimits, type LearningCanvas, type PersonalSpace } from '@exameow/shared'
import { HostedRequestError } from '@/api/hosted'
import { personalLearning, type PersonalCanvasDetails } from '@/api/personalLearning'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import type { CanvasConnection } from '@/composables/useLearningCanvas'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import LearningSessions from './LearningSessions.vue'

const props = defineProps<{
  details: PersonalCanvasDetails; initialCanvas: LearningCanvas; space: PersonalSpace;
  canAsk: boolean
}>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(error => emit('denied', error))
const canvasEditor = ref<InstanceType<typeof LearningCanvasEditor>>()
const tutor = ref<InstanceType<typeof LearningSessions>>()
const detailsButton = ref<HTMLButtonElement>()
const goalInput = ref<HTMLTextAreaElement>()
const details = shallowRef(props.details)
const editing = ref(false)
const title = ref('')
const goal = ref('')
const selectionCount = computed(() => canvasEditor.value?.selectedItems().length ?? 0)
const connection: CanvasConnection = {
  initial: props.initialCanvas,
  load: signal => personalLearning.canvas(props.details.id, signal),
  save: (canvas, signal) => personalLearning.saveCanvas(props.details.id, canvas, signal),
  changeTutorOutput: (output, action, revision, position, signal) => personalLearning.changeTutorOutput(props.details.id, output, action, revision, position, signal),
}

async function edit() {
  title.value = details.value.title
  goal.value = details.value.goal
  message.value = null
  editing.value = true
  await nextTick()
  goalInput.value?.focus()
}

async function closeDetails() {
  editing.value = false
  message.value = null
  await nextTick()
  detailsButton.value?.focus({ preventScroll: true })
}

function save() {
  const name = title.value.trim()
  if (!name) return
  void run(async signal => {
    try {
      const { details: saved } = await personalLearning.saveDetails(details.value.id, {
        ...details.value, title: name, goal: goal.value.trim(),
      }, signal)
      if (signal.aborted) return
      details.value = { ...details.value, ...saved }
      await closeDetails()
    } catch (error) {
      if (!(error instanceof HostedRequestError && error.code === 'details_changed')) throw error
      details.value = (await personalLearning.canvas(details.value.id, signal)).details
      message.value = 'personalDetailsChanged'
    }
  }, undefined, 'personalDetailsError')
}

function showTutor(button: HTMLElement, selection = false) {
  canvasEditor.value?.finishEditing()
  tutor.value?.show(button)
  if (selection) tutor.value?.focusQuestion()
}

async function prepare() {
  canvasEditor.value?.finishEditing()
  return await canvasEditor.value?.flush() ? canvasEditor.value?.selectedItems().map(item => item.id) ?? null : null
}
</script>

<template>
  <div class="personal-board-heading">
    <header>
      <div class="personal-board-label">
        <h1 dir="auto">{{ details.title }}</h1>
        <p v-if="details.goal && !editing" dir="auto">{{ details.goal }}</p>
      </div>
      <details v-if="space.practice.length && !editing" class="personal-practice">
        <summary :aria-label="i18n.t('personalPracticeSets')"><BookOpenIcon class="size-4 shrink-0" aria-hidden="true" /><span>{{ i18n.t('personalPracticeSets') }}</span></summary>
        <ul>
          <li v-for="set in space.practice" :key="`${set.slug}:${set.locale}`">
            <RouterLink :to="{ name: 'my-practice', query: { set: set.slug, locale: set.locale } }" :lang="set.locale" dir="auto">{{ set.title }}</RouterLink>
          </li>
        </ul>
      </details>
      <button ref="detailsButton" type="button" class="btn-text" :aria-expanded="editing" @click="editing ? closeDetails() : edit()">
        <PencilSquareIcon class="size-4 shrink-0" aria-hidden="true" />{{ i18n.t(details.goal ? 'personalEditGoal' : 'personalAddGoal') }}
      </button>
    </header>
    <form v-if="editing" class="study-goal-form" @submit.prevent="save" @keydown.esc.prevent="closeDetails">
      <label for="personal-canvas-title">{{ i18n.t('personalCanvasTitle') }}</label>
      <input id="personal-canvas-title" v-model="title" class="input-outlined" dir="auto" required :maxlength="personalLearningLimits.title" />
      <label for="personal-canvas-goal">{{ i18n.t('personalStudyGoal') }}</label>
      <textarea id="personal-canvas-goal" ref="goalInput" v-model="goal" class="input-outlined" dir="auto" rows="2" :maxlength="personalLearningLimits.goal" />
      <div class="goal-actions">
        <button type="submit" class="btn-filled" :disabled="busy || !title.trim()">{{ i18n.t('personalSaveDetails') }}</button>
        <button type="button" class="btn-text" :disabled="busy" @click="closeDetails">{{ i18n.t('practiceCancel') }}</button>
      </div>
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
    </form>
  </div>
  <LearningCanvasEditor ref="canvasEditor" :canvas-key="`personal:${details.id}`" :connection="connection" @denied="emit('denied', $event)">
    <template #actions>
      <button type="button" class="btn-tonal personal-ask" :aria-controls="tutor?.panelId" :aria-expanded="!!tutor?.open"
        @click="tutor?.open ? tutor.close() : showTutor($event.currentTarget as HTMLElement)">
        <SparklesIcon class="size-4" aria-hidden="true" />{{ i18n.t('workspaceTutorTitle') }}
      </button>
    </template>
    <template #selection>
      <button v-if="canAsk" type="button" class="btn-text" @click="showTutor($event.currentTarget as HTMLElement, true)">{{ i18n.t('canvasAskSelection') }}</button>
    </template>
    <template #overlay>
      <LearningSessions ref="tutor" dock :space="{ kind: 'personal', id: space.id }" :canvas-id="details.id"
        :can-ask="canAsk" :default-goal="details.goal" :prepare="prepare" :selection-count="selectionCount"
        :transcribe="(audio, signal) => personalLearning.transcribe(details.id, i18n.locale, audio, signal)"
        :save-to-canvas="async (output, action) => !!await canvasEditor?.keepTutorOutput(output, action)" @denied="emit('denied', $event)" />
    </template>
  </LearningCanvasEditor>
</template>

<style scoped>
.personal-board-heading { background: rgb(var(--md-surface)); border-block-end: 1px solid rgb(var(--md-outline-variant)); padding: .55rem .85rem; }
.personal-board-heading header, .personal-board-heading header button, .goal-actions, .personal-ask { display: flex; align-items: center; gap: .4rem; }
.personal-board-heading header { justify-content: space-between; }
.personal-board-label { min-width: 0; flex: 1; }
.personal-practice { position: relative; }
.personal-practice summary { display: flex; gap: .35rem; align-items: center; cursor: pointer; color: rgb(var(--md-primary)); font-size: .875rem; }
.personal-practice ul { position: absolute; z-index: 5; inset-inline-end: 0; margin-block-start: .5rem; width: min(18rem, 80vw); max-height: 45vh; overflow: auto;
  padding: .45rem; background: rgb(var(--md-surface-container-lowest)); border: 1px solid rgb(var(--md-outline-variant)); border-radius: .5rem; }
.personal-practice a { display: block; padding: .45rem; overflow-wrap: anywhere; }
.personal-practice a:hover { background: rgb(var(--md-surface-container)); }
@media (max-width: 480px) { .personal-practice summary span { display: none; } }
.personal-board-label h1 { font-size: clamp(1.1rem, 2.5vw, 1.5rem); font-weight: 680; overflow-wrap: anywhere; }
.personal-board-label p { color: rgb(var(--md-on-surface-variant)); font-size: .85rem; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.personal-board-heading header button { flex-shrink: 0; padding-inline: .35rem; }
.study-goal-form { padding-block: .35rem .2rem; max-width: 36rem; display: grid; gap: .35rem; }
.study-goal-form label { font-size: .85rem; font-weight: 600; }
@media (max-width: 600px) {
  .personal-ask { margin-inline-start: auto; min-height: 2rem; padding-inline: .5rem; font-size: .8rem; }
}
</style>
