<script setup lang="ts">
import type { TutorRequest } from '@/tutor/useTutorConversation'
import { computed, ref, useId } from 'vue'
import { SparklesIcon } from '@heroicons/vue/24/outline'
import { hasPermission, learningToolLimits, type HostedAccount, type QuestionMatch } from '@testready/shared'
import { searchApi } from './api'
import SearchComposer from './SearchComposer.vue'
import SearchHitCard from './SearchHitCard.vue'
import TutorChat from '@/tutor/TutorChat.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ account: HostedAccount; explainFirst?: boolean }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const query = defineModel<string>('query', { default: '' })
const state = ref<{ accountId: string; query: string; matches: QuestionMatch[] } | null>(null)
const tutorId = useId()
const tutor = ref<InstanceType<typeof TutorChat>>()
const tutorTrigger = ref<HTMLButtonElement | null>(null)
let tutorQuery = ''
const canExplain = computed(() => hasPermission(props.account, 'search.view') && hasPermission(props.account, 'search.explain'))
const explainFirst = computed(() => props.explainFirst && canExplain.value)
const matchingState = computed(() => state.value?.accountId === props.account.id && state.value.query === query.value.trim() ? state.value : null)

function search() {
  const value = query.value.trim()
  const accountId = props.account.id
  if (!value || busy.value || tutor.value?.busy) return
  void run(async signal => {
    const { matches } = await searchApi.questions(value, signal)
    if (!signal.aborted) state.value = { accountId, query: value, matches }
  })
}

async function requestTutor(input: TutorRequest) {
  const { signal, prompt } = input
  if (prompt !== undefined) tutorQuery = prompt
  const value = tutorQuery
  const accountId = props.account.id
  const { matches, ...reply } = await searchApi.explain(value, i18n.locale, input)
  if (!signal.aborted && query.value.trim() === value) state.value = { accountId, query: value, matches }
  return reply
}

function showTutor() {
  if (canExplain.value && !busy.value) void tutor.value?.show(tutorTrigger.value, query.value.trim() || undefined)
}
</script>

<template>
  <section class="hosted-tutor-layout">
    <div class="min-w-0">
      <form @submit.prevent="explainFirst ? showTutor() : search()">
        <SearchComposer v-model="query" :max-length="learningToolLimits.queryChars" :disabled="busy" />
        <div class="mb-4 flex flex-wrap justify-end gap-2">
          <button :class="explainFirst ? 'btn-outlined' : 'btn-filled'" class="text-sm" :type="explainFirst ? 'button' : 'submit'"
            :disabled="busy || tutor?.busy || !query.trim()" @click="explainFirst && search()">{{ i18n.t('workspaceSearchAction') }}</button>
          <button v-if="canExplain" ref="tutorTrigger" :class="explainFirst ? 'btn-filled' : 'btn-tonal'" class="gap-1.5 text-sm"
            :aria-controls="tutorId" :aria-expanded="tutor?.isOpen ?? false"
            :type="explainFirst ? 'submit' : 'button'" :disabled="busy" @click="!explainFirst && showTutor()">
            <SparklesIcon class="size-4" aria-hidden="true" />{{ i18n.t('searchAskAI') }}
          </button>
        </div>
      </form>

      <WorkspaceNotice v-if="busy" class="mb-4" :text="i18n.t('workspaceSearching')" />
      <WorkspaceNotice v-if="message" class="mb-4" tone="error" :text="i18n.t(message)" />
      <section v-if="matchingState" class="space-y-3">
        <h2 class="flex items-center gap-2 text-title-md">
          {{ i18n.t('workspaceMatches') }}
          <span class="rounded-full bg-[rgb(var(--md-primary-container))] px-2 py-0.5 text-xs tabular-nums text-[rgb(var(--md-on-primary-container))]">{{ matchingState.matches.length }}</span>
        </h2>
        <SearchHitCard v-for="match in matchingState.matches" :key="`${match.id}-${match.setTitle}-${match.version}`"
          :question="match" :source="match.setTitle" />
        <div v-if="!matchingState.matches.length" class="card-outlined p-8 text-center">
          <p class="text-body-md text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('searchNoResults') }}</p>
        </div>
      </section>
    </div>
    <TutorChat v-if="canExplain" :id="tutorId" ref="tutor" compose-first
      :key="`${account.id}:${i18n.locale}`" :request="requestTutor" @denied="emit('denied')" />
  </section>
</template>
