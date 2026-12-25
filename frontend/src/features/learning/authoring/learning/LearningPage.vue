<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Ellipsis, ExternalLink, EyeOff, Pencil, Send, Trash2 } from '@lucide/vue'
import type { PublishedPart } from '@testready/shared'
import ChangedBy from '@/app/content/ChangedBy.vue'
import { useKept, useSave } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import { useAssistantPlace } from '@/assistant/place'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import ContentName from '@/ui/text/ContentName.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import PageSection from '@/ui/page/PageSection.vue'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { authoring } from '../api'
import GuideSheet from './GuideSheet.vue'
import LearningDetailsSheet from './LearningDetailsSheet.vue'
import PublishDialog from './PublishDialog.vue'
import { changedParts } from './publishing'
import SyllabusEditor from '../syllabus/SyllabusEditor.vue'
import { useTrail, useWorkspace } from './workspace'

/** A learning as those who prepare it work on it: its syllabus, what it says of itself, how it is taught, and what of it is not live yet. */
const props = defineProps<{ learningId: string }>()
const i18n = useI18nStore()
const router = useRouter()
const kept = useKept()
const { value: workspace, message, failure, busy, retry, take } = useWorkspace(props.learningId)
const learning = computed(() => workspace.value?.learning)
const trail = useTrail(() => learning.value)
useAssistantPlace(() => ({ place: { kind: 'preparing', what: 'learning', id: props.learningId }, label: learning.value?.title }))

const publishes = computed(() => !!workspace.value?.can.publish && !learning.value!.owned)
const waiting = computed(() => publishes.value ? changedParts(workspace.value!) : [])
const live = computed(() => learning.value?.publishedRevision !== null)
const [detailsOpen, guideOpen, publishOpen] = [ref(false), ref(false), ref(false)]
/** The one part about to be published, or everything that changed. */
const only = ref<string>()
function publish(part?: Pick<PublishedPart, 'kind' | 'id'>) {
  only.value = part && `${part.kind}:${part.id}`
  publishOpen.value = true
}

const [withdrawOpen, removeOpen, guideWithdrawOpen] = [ref(false), ref(false), ref(false)]
const withdrawing = useSave((kind: 'learning' | 'guide', signal) => authoring.withdraw(kind, props.learningId, signal), {
  takes(parts, kind) {
    withdrawOpen.value = guideWithdrawOpen.value = false
    take(parts)
    toast.success(kind === 'guide' ? i18n.t('tutorGuideWithdrawn') : i18n.t('syllabusWithdrawn', { title: parts.learning.title }))
  },
})
const removing = useSave((_nothing: void, signal) => authoring.remove('learning', props.learningId, signal), {
  async onSaved() {
    const { owned, collectionId, title } = learning.value!
    await router.replace(owned ? { name: 'home' } : { name: 'teach-course', params: { courseId: collectionId, tab: 'lessons' } })
    await kept.drop(authoring.workspace(props.learningId))
    toast.success(i18n.t('syllabusDeleted', { title }))
  },
})
const says = (message: typeof removing.message.value) => message && i18n.t(message)
</script>

<template>
  <PageFrame :trail="trail" :title="learning?.title" content>
    <template v-if="workspace && learning" #actions>
      <Button v-if="live" variant="ghost" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'learning', params: { learningId } }"><ExternalLink aria-hidden="true" />{{ i18n.t('teachAsLearner') }}</RouterLink></Button>
      <Button v-if="waiting.length" type="button" class="pointer-coarse:h-11" aria-haspopup="dialog" @click="publish()"><Send aria-hidden="true" />{{ i18n.t('publishChanges', { n: i18n.n(waiting.length) }, waiting.length) }}</Button>
      <DropdownMenu v-if="(publishes && live) || learning.removable">
        <DropdownMenuTrigger as-child><Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :aria-label="i18n.t('syllabusItemActions', { title: learning.title })"><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="[&_[role=menuitem]]:pointer-coarse:min-h-11">
          <DropdownMenuItem v-if="publishes && live" @select="withdrawing.clear(); withdrawOpen = true"><EyeOff aria-hidden="true" />{{ i18n.t('learningWithdraw') }}</DropdownMenuItem>
          <DropdownMenuItem v-if="learning.removable" variant="destructive" @select="removing.clear(); removeOpen = true"><Trash2 aria-hidden="true" />{{ i18n.t('learningDelete') }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>
    <template v-if="workspace && learning" #below>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <StateBadge v-if="!learning.owned" :state="learning.state" /><span v-else>{{ i18n.t('learningOwnNote') }}</span>
        <span v-if="!learning.owned && workspace.lectures.length">{{ i18n.t('teachLive', { done: i18n.n(workspace.lectures.filter(({ publishedRevision }) => publishedRevision !== null).length), n: i18n.n(workspace.lectures.length) }) }}</span>
        <ChangedBy v-if="learning.changed" :changed="learning.changed" />
      </div>
    </template>
    <ReadState v-slot="{ value }" :value="workspace" :message="failure?.status === 404 ? 'learningUnavailable' : message" :busy="busy" @retry="retry">
      <!-- The room beside the syllabus depends on whether the assistant is open, not on the window. -->
      <div class="@container">
        <div class="grid gap-8 @3xl:grid-cols-[minmax(0,1fr)_17rem]">
          <SyllabusEditor :workspace="value" @take="take" @publish="publish" />
          <div class="grid content-start gap-8">
            <PageSection panel :title="i18n.t('learningAbout')">
              <template #actions><Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" aria-haspopup="dialog" :aria-label="`${i18n.t(value.can.edit ? 'learningEdit' : 'learningDetails')} · ${i18n.t('learningAbout')}`" @click="detailsOpen = true"><Pencil v-if="value.can.edit" aria-hidden="true" />{{ i18n.t(value.can.edit ? 'learningEdit' : 'learningDetails') }}</Button></template>
              <p v-if="value.learning.description" class="line-clamp-6 text-sm wrap-anywhere"><ContentName>{{ value.learning.description }}</ContentName></p>
              <p v-else class="text-sm text-muted-foreground">{{ i18n.t('learningNoDescription') }}</p>
              <p class="text-sm text-muted-foreground">{{ value.learning.references.length ? i18n.t('learningCites', { n: i18n.n(value.learning.references.length) }, value.learning.references.length) : i18n.t('learningCitesNone') }}</p>
            </PageSection>
            <PageSection v-if="value.guide || value.can.edit" panel :title="i18n.t('tutorGuide')">
              <template v-if="value.guide" #actions><Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" aria-haspopup="dialog" :aria-label="`${i18n.t(value.can.edit ? 'learningEdit' : 'learningDetails')} · ${i18n.t('tutorGuide')}`" @click="guideOpen = true"><Pencil v-if="value.can.edit" aria-hidden="true" />{{ i18n.t(value.can.edit ? 'learningEdit' : 'learningDetails') }}</Button></template>
              <template v-if="value.guide">
                <p class="line-clamp-6 text-sm wrap-anywhere whitespace-pre-line" dir="auto">{{ value.guide.instructions }}</p>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  <StateBadge v-if="!value.learning.owned" :state="value.guide.state" /><ChangedBy v-if="value.guide.changed" :changed="value.guide.changed" />
                </div>
                <ConfirmAction v-if="publishes && value.guide.publishedRevision !== null" v-model:open="guideWithdrawOpen" :title="i18n.t('tutorGuideWithdraw')" :description="i18n.t('tutorGuideWithdrawEffect')" :confirm-label="i18n.t('tutorGuideWithdraw')"
                  :busy="withdrawing.busy.value" :error="says(withdrawing.message.value)" @confirm="withdrawing.save('guide')">
                  <Button type="button" variant="ghost" size="sm" class="-ms-3 justify-self-start text-muted-foreground pointer-coarse:h-11" @click="withdrawing.clear()">{{ i18n.t('tutorGuideWithdraw') }}</Button>
                </ConfirmAction>
              </template>
              <template v-else>
                <p class="text-sm text-muted-foreground">{{ i18n.t('guideNone') }}</p>
                <Button type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11" aria-haspopup="dialog" @click="guideOpen = true">{{ i18n.t('guideWrite') }}</Button>
              </template>
            </PageSection>
          </div>
        </div>
      </div>
      <LearningDetailsSheet v-model:open="detailsOpen" :workspace="value" @take="take" @cited="retry" />
      <GuideSheet v-model:open="guideOpen" :workspace="value" @take="take" />
      <PublishDialog v-if="publishes" v-model:open="publishOpen" :workspace="value" :only="only" @take="take" />
      <ConfirmAction v-model:open="withdrawOpen" :title="i18n.t('learningWithdraw')" :target="value.learning.title" :description="i18n.t('learningWithdrawConfirm')" :confirm-label="i18n.t('learningWithdraw')"
        :busy="withdrawing.busy.value" :error="says(withdrawing.message.value)" @confirm="withdrawing.save('learning')" />
      <ConfirmAction v-model:open="removeOpen" destructive :title="i18n.t('learningDeleteNamed', { title: value.learning.title })" :description="i18n.t('learningDeleteConfirm')" :confirm-label="i18n.t('learningDelete')"
        :busy="removing.busy.value" :error="says(removing.message.value)" @confirm="removing.save()" />
    </ReadState>
  </PageFrame>
</template>
