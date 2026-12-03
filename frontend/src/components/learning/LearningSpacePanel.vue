<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId } from 'vue'
import { ArrowRightIcon, BookOpenIcon, CheckCircleIcon, FolderIcon } from '@heroicons/vue/24/outline'
import { learningToolLimits, type LearningCollection, type LearningSpace, type LearningStudyMode, type LessonMaterial, type TutorFollowUp } from '@exameow/shared'
import { learning } from '@/api/learning'
import type { HostedRequestError } from '@/api/hosted'
import MarkdownText from '@/components/common/MarkdownText.vue'
import HostedTutorChat from '@/components/workspace/HostedTutorChat.vue'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ space: LearningSpace; collection?: LearningCollection; canAsk: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const tabs = [
  { id: 'outline', label: 'learningOutline' },
  { id: 'sources', label: 'learningSources' },
  { id: 'study', label: 'learningStudy' },
] as const
const modes = [
  { id: 'concepts', label: 'learningConcepts' },
  { id: 'guide', label: 'learningStudyGuide' },
  { id: 'selfCheck', label: 'learningSelfCheck' },
] as const
const tab = ref<typeof tabs[number]['id']>('outline')
const children = computed(() => props.collection?.spaces.filter(item => item.parentId === props.space.id) ?? [])
const lessons = computed(() => props.collection?.lessons.filter(item => item.spaceId === props.space.id) ?? [])
const sourceKey = (source: LessonMaterial) => source.materialId + ':' + source.id
const selection = ref(props.space.materials.map(sourceKey))
const question = ref('')
const tutorId = useId()
const tutor = ref<InstanceType<typeof HostedTutorChat>>()
const turn = shallowRef<{ mode: LearningStudyMode; query: string; sources: string[]; label: string; key: number }>()
const canStudy = computed(() => props.canAsk && selection.value.length > 0)

async function start(mode: LearningStudyMode, event: Event) {
  const query = mode === 'ask' ? question.value.trim() : ''
  if (!canStudy.value || (mode === 'ask' && !query)) return
  const trigger = event instanceof SubmitEvent ? event.submitter as HTMLElement | null : event.currentTarget as HTMLElement | null
  const label = mode === 'ask' ? query : i18n.t(modes.find(item => item.id === mode)!.label)
  turn.value = { mode, query, sources: [...selection.value], label, key: (turn.value?.key ?? 0) + 1 }
  if (mode === 'ask') question.value = ''
  await nextTick()
  void tutor.value?.show(trigger)
}

function requestTutor(signal: AbortSignal, followUp?: TutorFollowUp) {
  const current = turn.value!
  return learning.study(props.space.id, current.mode, current.query, current.sources, i18n.locale, signal, followUp)
}
</script>

<template>
  <article class="space-panel">
    <header class="space-heading">
      <p>{{ space.collectionTitle }}</p>
      <h1 :lang="space.locale" dir="auto">{{ space.title }}</h1>
    </header>
    <div class="space-tabs" role="group" :aria-label="i18n.t('learningTitle')">
      <button v-for="item in tabs" :key="item.id" type="button" :aria-pressed="tab === item.id" @click="tab = item.id">
        {{ i18n.t(item.label) }}<small v-if="item.id === 'sources'">{{ space.materials.length }}</small>
      </button>
    </div>

    <section v-if="tab === 'outline'" class="space-body">
      <MarkdownText v-if="space.description" :text="space.description" :lang="space.locale" dir="auto" />
      <div v-if="children.length" class="space-group">
        <h2>{{ i18n.t('learningChildSpaces') }}</h2>
        <ul>
          <li v-for="child in children" :key="child.id">
            <RouterLink :to="{ name: 'learning-space', params: { spaceId: child.id } }">
              <FolderIcon class="size-5 shrink-0" aria-hidden="true" />
              <span :lang="child.locale" dir="auto">{{ child.title }}</span>
              <ArrowRightIcon class="ms-auto size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </div>
      <div v-if="lessons.length" class="space-group">
        <h2>{{ i18n.t('lessonOutline') }}</h2>
        <ol>
          <li v-for="item in lessons" :key="item.id">
            <RouterLink :to="{ name: 'learning', params: { id: item.id } }">
              <BookOpenIcon class="size-5 shrink-0" aria-hidden="true" />
              <span :lang="item.locale" dir="auto">{{ item.title }}</span>
              <CheckCircleIcon v-if="item.completed" class="ms-auto size-5 shrink-0" :aria-label="i18n.t('lessonCompleted')" />
            </RouterLink>
          </li>
        </ol>
      </div>
      <p v-if="!space.description && !children.length && !lessons.length">{{ i18n.t('learningOutlineEmpty') }}</p>
      <details v-if="space.notes?.body" class="space-group">
        <summary class="cursor-pointer font-semibold">{{ i18n.t('learningPrivateNotes') }}</summary>
        <p class="space-excerpt">{{ space.notes.body }}</p>
      </details>
    </section>

    <section v-if="tab === 'sources'" class="space-body">
      <p v-if="!space.materials.length">{{ i18n.t('learningNoSources') }}</p>
      <p v-else-if="canAsk" class="space-hint">{{ i18n.t('learningChooseSources') }}</p>
      <ul v-if="space.materials.length" class="space-source-list">
        <li v-for="source in space.materials" :key="sourceKey(source)">
          <label v-if="canAsk" class="space-source-choice">
            <input v-model="selection" type="checkbox" :value="sourceKey(source)" />
            <span>{{ i18n.t('learningUseSource', { title: source.title, locator: source.locator }) }}</span>
          </label>
          <details :lang="source.locale" dir="auto">
            <summary>
              {{ source.title }} <small v-if="source.edition || source.locator">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</small>
            </summary>
            <p class="space-excerpt">{{ source.text }}</p>
            <a v-if="source.sourceUrl" :href="source.sourceUrl" target="_blank" rel="noopener noreferrer">{{ i18n.t('lessonOriginalSource') }}</a>
          </details>
        </li>
      </ul>
      <div v-if="canStudy"><button type="button" class="btn-filled" @click="tab = 'study'">{{ i18n.t('learningStudy') }}</button></div>
    </section>

    <section v-show="tab === 'study'" class="space-body">
      <p v-if="!canAsk">{{ i18n.t('learningStudyDenied') }}</p>
      <p v-else-if="!space.materials.length">{{ i18n.t('learningNoSources') }}</p>
      <div v-else class="hosted-tutor-layout">
        <div class="min-w-0">
          <button type="button" class="space-selection" @click="tab = 'sources'">{{ i18n.t('learningSourcesSelected', { n: selection.length }) }}</button>
          <form class="space-form" @submit.prevent="start('ask', $event)">
            <label :for="`${tutorId}-question`">{{ i18n.t('learningAskQuestion') }}</label>
            <textarea :id="`${tutorId}-question`" v-model="question" class="input-outlined" rows="2" :maxlength="learningToolLimits.queryChars" />
            <div><button type="submit" class="btn-filled" :disabled="!canStudy || !question.trim()">{{ i18n.t('learningAsk') }}</button></div>
          </form>
          <div class="flex flex-wrap gap-2">
            <button v-for="mode in modes" :key="mode.id" type="button" class="btn-outlined" :disabled="!canStudy" @click="start(mode.id, $event)">
              {{ i18n.t(mode.label) }}
            </button>
          </div>
        </div>
        <HostedTutorChat v-if="turn" :id="tutorId" :key="turn.key" ref="tutor" :request="requestTutor"
          :initial-message="turn.label" @denied="emit('denied', $event)" />
      </div>
    </section>
  </article>
</template>

<style scoped>
.space-panel { min-width: 0; }
.space-heading { padding-block: 1.3rem 1.4rem; }
.space-heading p, .space-hint { color: rgb(var(--md-on-surface-variant)); font-size: .925rem; }
.space-heading h1 { font-size: clamp(2rem, 5vw, 3.5rem); line-height: 1.08; font-weight: 730; letter-spacing: -.037em; overflow-wrap: anywhere; margin-block-start: .3rem; }
.space-tabs { display: flex; flex-wrap: wrap; gap: .35rem 1rem; border-bottom: 1px solid rgb(var(--md-outline-variant)); }
.space-tabs button { padding: .65rem .08rem; border-bottom: 2px solid transparent; color: rgb(var(--md-on-surface-variant)); font-weight: 600; }
.space-tabs button[aria-pressed="true"] { border-color: rgb(var(--md-primary)); color: rgb(var(--md-primary)); }
.space-tabs small { margin-inline-start: .4rem; }
.space-body { padding-block: 1.3rem; display: grid; gap: 1.2rem; min-width: 0; }
.space-group h2 { font-size: 1.2rem; font-weight: 680; margin-block-end: .5rem; }
.space-group li, .space-source-list li { border-top: 1px solid rgb(var(--md-outline-variant)); }
.space-group a { display: flex; align-items: center; gap: .65rem; padding: .85rem .3rem; overflow-wrap: anywhere; }
.space-group a:hover { color: rgb(var(--md-primary)); background: rgb(var(--md-surface-container-low)); }
.space-source-list li { display: grid; gap: .45rem; padding: .8rem 0; }
.space-source-choice { display: flex; align-items: baseline; gap: .6rem; font-size: .875rem; color: rgb(var(--md-on-surface-variant)); }
.space-source-list summary { cursor: pointer; font-weight: 650; }
.space-source-list small { display: block; margin-inline-start: 1rem; font-weight: 400; }
.space-source-list a, .space-selection { color: rgb(var(--md-primary)); text-decoration: underline; }
.space-excerpt { white-space: pre-wrap; overflow-wrap: anywhere; margin-block: .85rem; line-height: 1.65; }
.space-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: .5rem; margin-block: .8rem 1.05rem; }
.space-form label { font-weight: 600; }
.space-form textarea { min-width: 0; }
</style>
