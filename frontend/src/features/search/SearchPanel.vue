<script setup lang="ts">
import type { TutorRequest } from '@/tutor/useTutorConversation'
import { computed, ref, useId } from 'vue'
import { Search, SearchX, Sparkles } from '@lucide/vue'
import { hasPermission, learningToolLimits, type HostedAccount, type QuestionMatch } from '@testready/shared'
import { searchApi } from './api'
import SearchComposer from './SearchComposer.vue'
import SearchHitCard from './SearchHitCard.vue'
import { useHostedSession } from '@/app/session'
import TutorChat from '@/tutor/TutorChat.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/ui/components/empty'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'

/**
 * Searches published questions and, with the explain grant, opens the search tutor beside the results. In tutor mode
 * (`explainFirst`) submitting asks the tutor and searching is the secondary action.
 */
const props = defineProps<{ account: HostedAccount; explainFirst?: boolean }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const query = defineModel<string>('query', { default: '' })
const state = ref<{ accountId: string; query: string; matches: QuestionMatch[] } | null>(null)
const tutorId = useId()
const resultsId = useId()
const tutor = ref<InstanceType<typeof TutorChat>>()
const tutorTrigger = ref<InstanceType<typeof Button>>()
let tutorQuery = ''
const session = useHostedSession()
const canExplain = computed(() => !!session.account?.tutorModel && hasPermission(props.account, 'search.view') && hasPermission(props.account, 'search.explain'))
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
  if (canExplain.value && !busy.value) void tutor.value?.show(tutorTrigger.value?.$el ?? null, query.value.trim() || undefined)
}
</script>

<template>
  <section class="hosted-tutor-layout">
    <div class="min-w-0 space-y-6">
      <form @submit.prevent="explainFirst ? showTutor() : search()">
        <SearchComposer v-model="query" :max-length="learningToolLimits.queryChars" :disabled="busy">
          <Button :variant="explainFirst ? 'outline' : 'default'" size="sm" :type="explainFirst ? 'button' : 'submit'"
            :disabled="busy || tutor?.busy || !query.trim()" @click="explainFirst && search()">
            <Search aria-hidden="true" />{{ i18n.t('workspaceSearchAction') }}
          </Button>
          <Button v-if="canExplain" ref="tutorTrigger" :variant="explainFirst ? 'default' : 'secondary'" size="sm"
            :aria-controls="tutorId" :aria-expanded="tutor?.isOpen ?? false"
            :type="explainFirst ? 'submit' : 'button'" :disabled="busy" @click="!explainFirst && showTutor()">
            <Sparkles aria-hidden="true" />{{ i18n.t('searchAskAI') }}
          </Button>
        </SearchComposer>
      </form>

      <p v-if="busy" role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner aria-hidden="true" />{{ i18n.t('workspaceSearching') }}
      </p>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      <section v-if="matchingState" class="space-y-3" :aria-labelledby="resultsId">
        <h2 :id="resultsId" class="flex items-center gap-2 text-lg font-semibold">
          {{ i18n.t('workspaceMatches') }}
          <Badge variant="secondary" class="tabular-nums">{{ matchingState.matches.length }}</Badge>
        </h2>
        <ul v-if="matchingState.matches.length" class="space-y-3">
          <li v-for="match in matchingState.matches" :key="`${match.id}-${match.setTitle}-${match.version}`">
            <SearchHitCard :match="match" />
          </li>
        </ul>
        <Empty v-else class="border">
          <EmptyHeader>
            <EmptyMedia variant="icon"><SearchX aria-hidden="true" /></EmptyMedia>
            <EmptyDescription>{{ i18n.t('searchNoResults') }}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </section>
    </div>
    <TutorChat v-if="canExplain" :id="tutorId" ref="tutor" compose-first
      :key="`${account.id}:${i18n.locale}`" :request="requestTutor" />
  </section>
</template>
