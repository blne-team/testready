<script setup lang="ts">
import type { RequestMessage } from '@/app/useRequestTask'
import { computed, nextTick, ref, useId, watch, type ComponentPublicInstance } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'
import equal from 'fast-deep-equal'
import { useDraft } from '@/app/useDraft'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import { aiUsageLimits, groupPriority, type HostedAiGroupRouteInput, type HostedAiSettingsView } from '@testready/shared'
import { managerLinks } from '@/app/navigation'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { labelOrder } from '@/ui/listOrder'
import { inRange } from '@/ui/NumberField.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'

const props = defineProps<{
  snapshot: HostedAiSettingsView
  groupId?: string
  suggestedProfile?: string
  canEdit: boolean
  busy: boolean
  conflicted: boolean; canReload: boolean; message: RequestMessage | null
}>()
const emit = defineEmits<{
  save: [groupId: string, input: HostedAiGroupRouteInput]
  reload: []
  clearMessage: []
}>()
const i18n = useI18nStore()
const prefix = useId()
const editorTitle = ref<ComponentPublicInstance | null>(null)
const suggested = computed(() => props.snapshot.profiles.find(item => item.id === props.suggestedProfile))
const group = computed(() => props.snapshot.groups.find(item => item.id === props.groupId))
const editable = computed(() => props.canEdit && !!group.value?.canAssign)
/** The group's assignment as saved, and as the editor opens it: an unassigned group starts from the suggested profile. */
const saved = computed(() => ({
  profileId: group.value?.profileId ?? '', priority: group.value?.priority ?? '' as number | '', dailyTokens: group.value?.dailyTokens ?? '' as number | '',
}))
const { draft, dirty, reset } = useDraft(() => !group.value?.profileId && editable.value && suggested.value
  ? { profileId: suggested.value.id, priority: '' as number | '', dailyTokens: props.snapshot.dailyTokens as number | '' } : saved.value)
const profile = computed(() => props.snapshot.profiles.find(item => item.id === draft.value.profileId))
const submitted = ref(false)
const profileNames = computed(() => new Map(props.snapshot.profiles.map(item => [item.id, item.name])))
const groups = computed(() => {
  const byName = labelOrder(i18n.locale, (group: HostedAiSettingsView['groups'][number]) => group.name)
  return [...props.snapshot.groups].sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || byName(a, b))
})
const validPriority = computed(() => typeof draft.value.priority === 'number' && inRange(draft.value.priority, groupPriority))
// A group being assigned starts from the site default allowance, which its learners have until then.
watch(() => draft.value.profileId, profileId => {
  if (profileId && draft.value.dailyTokens === '') draft.value.dailyTokens = props.snapshot.dailyTokens
})
const validTokens = computed(() => typeof draft.value.dailyTokens === 'number'
  && inRange(draft.value.dailyTokens, { min: aiUsageLimits.minDailyTokens, max: aiUsageLimits.maxDailyTokens }))
/** Whether saving would change the group's assignment; a group that uses the default has no priority or allowance. */
const changed = computed(() => !!group.value && !equal(draft.value.profileId ? draft.value : { profileId: '', priority: '', dailyTokens: '' }, saved.value))

watch(() => props.groupId, async () => {
  reset()
  submitted.value = false
  emit('clearMessage')
  await nextTick()
  ;(editorTitle.value?.$el as HTMLElement | undefined)?.focus()
})

const sameAssignment = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.params.groupId === from.params.groupId && to.query.profile === from.query.profile

function save() {
  const { profileId, priority, dailyTokens } = draft.value
  submitted.value = true
  if (!group.value || !editable.value || props.busy || props.conflicted || !changed.value || (profileId && (!validPriority.value || !validTokens.value))) return
  emit('save', group.value.id, profileId
    ? { profileId, priority: Number(priority), dailyTokens: Number(dailyTokens), revision: props.snapshot.revision }
    : { profileId: null, priority: null, dailyTokens: null, revision: props.snapshot.revision })
}
</script>

<template>
  <div class="grid gap-6">
    <DiscardChangesGuard :dirty="editable && (dirty || busy)" :same-view="sameAssignment" />
    <WorkspaceNotice v-if="!snapshot.profiles.length" :text="i18n.t('workspaceAiAssignmentNeedsProfile')">
      <Button v-if="canEdit" variant="outline" size="sm" as-child>
        <RouterLink :to="managerLinks.aiProfile('new')">{{ i18n.t('workspaceAiNewProfile') }}</RouterLink>
      </Button>
    </WorkspaceNotice>
    <WorkspaceNotice v-if="!groups.length" :text="i18n.t('workspaceAiNoGroups')">
      <Button variant="outline" size="sm" as-child>
        <RouterLink :to="managerLinks.group()">{{ i18n.t('managerGroups') }}</RouterLink>
      </Button>
    </WorkspaceNotice>

    <div v-if="groups.length" class="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)]">
      <Card>
        <CardHeader>
          <CardTitle :id="prefix + '-groups'">{{ i18n.t('managerGroups') }}</CardTitle>
          <CardDescription v-if="suggested && !group">{{ i18n.t('workspaceAiSelectGroupForProfile', { profile: suggested.name }) }}</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-3">
          <Table :aria-labelledby="prefix + '-groups'">
            <TableHeader>
              <TableRow>
                <TableHead>{{ i18n.t('workspaceAiGroup') }}</TableHead>
                <TableHead>{{ i18n.t('workspaceAiProfile') }}</TableHead>
                <TableHead class="text-end">{{ i18n.t('workspaceAiPriority') }}</TableHead>
                <TableHead class="text-end">{{ i18n.t('workspaceAiGroupAllowance') }}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="item in groups" :key="item.id" :data-state="item.id === groupId ? 'selected' : undefined">
                <TableCell class="font-medium">
                  <RouterLink class="underline-offset-4 hover:underline" :aria-current="item.id === groupId ? 'true' : undefined"
                    :to="managerLinks.aiGroup(item.id, suggested?.id)">{{ item.name }}</RouterLink>
                </TableCell>
                <TableCell>{{ profileNames.get(item.profileId ?? '') ?? i18n.t('workspaceAiUsesDefault') }}</TableCell>
                <TableCell class="text-end tabular-nums"><span v-if="item.priority !== null">{{ item.priority }}</span><span v-else aria-hidden="true">—</span></TableCell>
                <TableCell class="text-end tabular-nums"><span v-if="item.dailyTokens !== null">{{ i18n.n(item.dailyTokens) }}</span><span v-else aria-hidden="true">—</span></TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p :id="prefix + '-priority-help'" class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiPriorityHint') }}</p>
        </CardContent>
      </Card>

      <Card>
        <form class="contents" :aria-busy="busy" :aria-labelledby="prefix + '-editor'" @submit.prevent="save">
          <CardHeader>
            <CardTitle :id="prefix + '-editor'" ref="editorTitle" tabindex="-1" class="outline-none">{{ group?.name ?? i18n.t('workspaceAiChooseGroup') }}</CardTitle>
            <CardDescription v-if="!group">{{ i18n.t(groupId ? 'workspaceAiGroupMissing' : 'workspaceAiGroupSelectHint') }}</CardDescription>
            <CardDescription v-else-if="!editable">{{ i18n.t('workspaceAiRouteReadOnly') }}</CardDescription>
          </CardHeader>
          <CardContent v-if="group" class="grid gap-4">
            <fieldset class="min-w-0" :disabled="busy || !editable">
              <FieldGroup>
                <Field>
                  <FieldLabel :for="prefix + '-profile'">{{ i18n.t('workspaceAiProfile') }}</FieldLabel>
                  <NativeSelect :id="prefix + '-profile'" v-model="draft.profileId" :aria-describedby="profile ? prefix + '-model' : undefined"
                    @change="emit('clearMessage')">
                    <NativeSelectOption value="">{{ i18n.t('workspaceAiUsesDefault') }}</NativeSelectOption>
                    <NativeSelectOption v-for="item in snapshot.profiles" :key="item.id" :value="item.id">{{ item.name }}</NativeSelectOption>
                  </NativeSelect>
                  <FieldDescription v-if="profile" :id="prefix + '-model'">{{ profile.model }}</FieldDescription>
                </Field>
                <Field v-if="draft.profileId" :data-invalid="(submitted && !validPriority) || undefined">
                  <FieldLabel :for="prefix + '-priority'">{{ i18n.t('workspaceAiPriority') }}</FieldLabel>
                  <Input :id="prefix + '-priority'" :model-value="draft.priority" type="number" :min="groupPriority.min"
                    :max="groupPriority.max" :aria-invalid="submitted && !validPriority" :aria-describedby="prefix + '-priority-help'"
                    @update:model-value="value => { draft.priority = value === '' ? '' : Number(value); emit('clearMessage') }" />
                  <FieldError v-if="submitted && !validPriority">
                    {{ i18n.t('commonNumberRange', { min: groupPriority.min, max: groupPriority.max }) }}
                  </FieldError>
                </Field>
                <Field v-if="draft.profileId" :data-invalid="(submitted && !validTokens) || undefined">
                  <FieldLabel :for="prefix + '-tokens'">{{ i18n.t('workspaceAiGroupAllowance') }}</FieldLabel>
                  <Input :id="prefix + '-tokens'" :model-value="draft.dailyTokens" type="number" step="1" :min="aiUsageLimits.minDailyTokens"
                    :max="aiUsageLimits.maxDailyTokens" :aria-invalid="submitted && !validTokens" :aria-describedby="prefix + '-tokens-help'"
                    @update:model-value="value => { draft.dailyTokens = value === '' ? '' : Number(value); emit('clearMessage') }" />
                  <FieldError v-if="submitted && !validTokens">
                    {{ i18n.t('commonNumberRange', { min: i18n.n(aiUsageLimits.minDailyTokens), max: i18n.n(aiUsageLimits.maxDailyTokens) }) }}
                  </FieldError>
                  <FieldDescription v-else :id="prefix + '-tokens-help'">{{ i18n.t('workspaceAiGroupAllowanceHint') }}</FieldDescription>
                </Field>
              </FieldGroup>
            </fieldset>
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
              <Button v-if="message && canReload" variant="outline" size="sm" type="button"
                :disabled="busy" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
            </WorkspaceNotice>
          </CardContent>
          <CardFooter v-if="group && editable" class="flex flex-wrap items-center gap-2 border-t">
            <Button type="submit" :disabled="busy || conflicted || !changed">{{ i18n.t('workspaceAiSaveRoute') }}</Button>
            <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
            <span v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('savedSaving') }}</span>
          </CardFooter>
        </form>
      </Card>
    </div>
  </div>
</template>
