<script setup lang="ts">
import CitationSheet from '@/tutor/CitationSheet.vue'
import { provideCitationSheet } from '@/tutor/citations'
import { computed, ref, useId, watch } from 'vue'
import { useSignedInAccount } from '@/app/signedInAccount'
import { Search, SearchX, Sparkles } from '@lucide/vue'
import { canLearn, learningToolLimits, type QuestionMatch, type TutorTurnResult } from '@testready/shared'
import { searchApi } from './api'
import SearchComposer from './SearchComposer.vue'
import SearchHitCard from './SearchHitCard.vue'
import TutorConversation from '@/tutor/TutorConversation.vue'
import TutorDock from '@/tutor/TutorDock.vue'
import { useConversation } from '@/tutor/useConversation'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'

/** Searches published questions and, with the explain grant, opens the search tutor beside the results. */
const account = useSignedInAccount()
const i18n = useI18nStore()
provideCitationSheet()
const { busy, message, run } = useRequestTask()
const query = ref('')
const state = ref<{ query: string; matches: QuestionMatch[] } | null>(null)
const resultsId = useId()
const tutorOpen = ref(false)
const conversation = useConversation({ kind: 'search', place: () => ({}), onResult: showMatches })
let tutorQuery = ''
// Another language starts afresh.
watch(() => i18n.locale, () => { conversation.startNew() })
const canExplain = computed(() => !!account.value.tutorModel && canLearn(account.value, 'ai.explain'))
const matchingState = computed(() => state.value?.query === query.value.trim() ? state.value : null)

function search() {
  const value = query.value.trim()
  if (!value || busy.value || conversation.busy.value) return
  void run(async signal => {
    const { matches } = await searchApi.questions(value, signal)
    if (!signal.aborted) state.value = { query: value, matches }
  }, 'searchFailed')
}

/** A tutor reply about what the learner searched for brings the questions it found, shown as the search's results. */
function showMatches({ matches }: TutorTurnResult) {
  if (matches && query.value.trim() === tutorQuery) state.value = { query: tutorQuery, matches }
}

function showTutor() {
  if (!canExplain.value || busy.value) return
  const value = query.value.trim()
  tutorOpen.value = true
  if (!value) {
    conversation.focus()
    return
  }
  tutorQuery = value
  conversation.askNew(value)
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader :title="i18n.t('searchTitle')"
      :description="i18n.t(canExplain ? 'workspaceSearchIntro' : 'workspaceSearchOnlyIntro')" />
    <TutorDock v-model:open="tutorOpen">
      <div class="space-y-6">
        <form @submit.prevent="search">
          <SearchComposer v-model="query" :max-length="learningToolLimits.queryChars" :disabled="busy">
            <Button size="sm" type="submit" :disabled="busy || conversation.busy.value || !query.trim()">
              <Search aria-hidden="true" />{{ i18n.t('workspaceSearchAction') }}
            </Button>
            <Button v-if="canExplain" variant="secondary" size="sm" :aria-expanded="tutorOpen" type="button" :disabled="busy" @click="showTutor">
              <Sparkles aria-hidden="true" />{{ i18n.t('searchAskAI') }}
            </Button>
          </SearchComposer>
        </form>

        <LoadingState v-if="busy" :label="i18n.t('workspaceSearching')" />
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
      <template v-if="canExplain" #tutor>
        <TutorConversation :conversation="conversation" can-ask prompt="learningAskQuestion" intro="workspaceTutorEmpty"
          @close="tutorOpen = false" />
      </template>
    </TutorDock>
    <CitationSheet />
  </div>
</template>
