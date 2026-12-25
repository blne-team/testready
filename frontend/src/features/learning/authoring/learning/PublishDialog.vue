<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { LearningWorkspace, Problem, PublishedLearning } from '@testready/shared'
import ChangedBy from '@/app/content/ChangedBy.vue'
import ProblemList from '@/app/forms/ProblemList.vue'
import { useSave } from '@/app/requests/data'
import StateBadge from '@/app/content/StateBadge.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import { authoring } from '../api'
import { changedParts, chosenWith, type ChangedPart } from './publishing'

/**
 * Publishes what changed in a learning: everything that did, or, for one part of it (`only`), that part with what learners
 * reach it through. What is chosen goes live together, or, when something is not ready, not at all.
 */
const props = defineProps<{ workspace: LearningWorkspace; only?: string }>()
const emit = defineEmits<{ take: [parts: PublishedLearning] }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const id = useId()
const parts = computed(() => {
  const all = changedParts(props.workspace)
  const one = all.find(({ key }) => key === props.only)
  return props.only ? all.filter(part => part === one || one?.needs.includes(part.key)) : all
})
const ready = computed(() => parts.value.filter(part => part.ready))
const chosen = ref<ReadonlySet<string>>(new Set())
const going = computed(() => ready.value.filter(({ key }) => chosen.value.has(key)))
const all = computed(() => going.value.length === ready.value.length ? true : going.value.length ? 'indeterminate' : false)
const choose = (part: ChangedPart, taken: boolean) => { chosen.value = chosenWith(parts.value, chosen.value, part, taken) }
const chooseAll = (taken: boolean) => { chosen.value = new Set(taken ? ready.value.map(({ key }) => key) : []) }

const problems = ref<Problem[]>([])
const { busy, message, failure, save, clear } = useSave((items: ChangedPart[], signal) => authoring.publish(props.workspace.learning.id, items.map(({ kind, id, revision }) => ({ kind, id, revision })), signal), {
  takes(learning, { length }) {
    open.value = false
    emit('take', learning)
    toast.success(i18n.t('publishDone', { n: i18n.n(length) }, length))
  },
  onRefused({ details }) {
    if (details.problems) problems.value = details.problems
    // What someone else changed meanwhile is looked at before it goes live.
    if (details.current) emit('take', details.current as PublishedLearning)
  },
})
const moved = computed(() => failure.value?.code === 'management_conflict')
watch(open, shown => {
  if (!shown) return
  clear()
  problems.value = []
  chooseAll(true)
}, { immediate: true })
function publish() {
  problems.value = []
  save(going.value)
}
/** Leaves out what is not ready, so that the rest can go live now. */
function leaveOut() {
  for (const { item } of problems.value) {
    const part = parts.value.find(({ key }) => key === `${item.kind}:${item.id}`)
    if (part) choose(part, false)
  }
  problems.value = []
  clear()
}
const named = { learning: 'learningAbout', guide: 'tutorGuide' } as const
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="flex max-h-[85dvh] flex-col sm:max-w-xl" @interact-outside="busy && $event.preventDefault()">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('publishTitle') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('publishHint') }}</DialogDescription>
      </DialogHeader>
      <div class="-mx-1 grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-1">
        <label v-if="ready.length > 1" class="flex min-h-11 items-center gap-3 px-3 text-sm font-medium">
          <Checkbox :model-value="all" :disabled="busy" @update:model-value="on => chooseAll(on === true)" />{{ i18n.t('publishAll') }}
        </label>
        <ul class="divide-y rounded-xl border">
          <li v-for="(part, at) in parts" :key="part.key">
            <p v-if="part.within && part.within !== parts[at - 1]?.within && !only" class="px-3 pt-3 text-sm font-medium wrap-anywhere text-muted-foreground"><ContentName>{{ part.within }}</ContentName></p>
            <label class="flex min-h-14 items-center gap-3 px-3 py-2 has-disabled:text-muted-foreground" :class="part.kind === 'lecture' && !only && 'ps-9'">
              <Checkbox :model-value="chosen.has(part.key) && part.ready" :disabled="busy || !part.ready" :aria-describedby="`${id}-${part.key}`" @update:model-value="on => choose(part, on === true)" />
              <span class="grid min-w-0 flex-1 gap-0.5">
                <span class="text-sm font-medium wrap-anywhere"><template v-if="part.kind === 'learning' || part.kind === 'guide'">{{ i18n.t(named[part.kind]) }}</template><ContentName v-else>{{ part.title }}</ContentName></span>
                <span :id="`${id}-${part.key}`" class="text-xs text-muted-foreground"><template v-if="!part.ready">{{ i18n.t('lessonEmptyTitle') }}</template><ChangedBy v-else-if="part.changed" :changed="part.changed" /></span>
              </span>
              <StateBadge :state="part.state" />
            </label>
          </li>
        </ul>
      </div>
      <ProblemList v-if="problems.length" :problems="problems" />
      <WorkspaceNotice v-else-if="message" tone="error" :text="i18n.t(moved ? 'publishMoved' : message)" />
      <DialogFooter>
        <Button type="button" variant="outline" class="pointer-coarse:h-11" :disabled="busy" @click="open = false">{{ i18n.t('commonCancel') }}</Button>
        <Button v-if="problems.length && !only" type="button" class="pointer-coarse:h-11" @click="leaveOut">{{ i18n.t('publishLeaveOut') }}</Button>
        <Button v-else type="button" class="pointer-coarse:h-11" :disabled="busy || !going.length" @click="publish"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('publishChanges', { n: i18n.n(going.length) }, going.length) }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
