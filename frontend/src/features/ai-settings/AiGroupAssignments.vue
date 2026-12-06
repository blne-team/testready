<script setup lang="ts">
import { computed, nextTick, ref, useId, watch, type ComponentPublicInstance } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import { hostedAiProfileLimits, type HostedAiGroupRouteInput, type HostedAiSettingsView } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { aiAssignmentsRoute, aiSettingsRoute } from '@/app/navigation'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'

const props = defineProps<{
  snapshot: HostedAiSettingsView
  groupId?: string
  suggestedProfile?: string
  canEdit: boolean
  busy: boolean
  conflicted: boolean; canReload: boolean; message: MessageKey | null
}>()
const emit = defineEmits<{
  save: [groupId: string, input: HostedAiGroupRouteInput]
  reload: []
  clearMessage: []
}>()
const i18n = useI18nStore()
const prefix = useId()
const editorTitle = ref<ComponentPublicInstance | null>(null)
const profileId = ref('')
const priority = ref<number | ''>('')
const suggested = computed(() => props.snapshot.profiles.find(item => item.id === props.suggestedProfile))
const group = computed(() => props.snapshot.groups.find(item => item.id === props.groupId))
const profile = computed(() => props.snapshot.profiles.find(item => item.id === profileId.value))
const profileNames = computed(() => new Map(props.snapshot.profiles.map(item => [item.id, item.name])))
const groups = computed(() => [...props.snapshot.groups].sort((a, b) =>
  (a.priority ?? Infinity) - (b.priority ?? Infinity) || a.name.localeCompare(b.name, i18n.locale)))
const editable = computed(() => props.canEdit && !!group.value?.canAssign)
const validPriority = computed(() => typeof priority.value === 'number' && Number.isInteger(priority.value) &&
  priority.value >= hostedAiProfileLimits.priority.min && priority.value <= hostedAiProfileLimits.priority.max)
const changed = computed(() => !!group.value && (profileId.value !== (group.value.profileId ?? '') ||
  (!!profileId.value && priority.value !== (group.value.priority ?? ''))))
const dirty = computed(() => changed.value && (profileId.value !== initialProfileId || priority.value !== initialPriority))
let initialProfileId = ''
let initialPriority: number | '' = ''

watch([group, suggested, editable], ([selected, suggestion, canAssign]) => {
  initialProfileId = selected?.profileId ?? (selected && canAssign ? suggestion?.id ?? '' : '')
  initialPriority = selected?.priority ?? ''
  profileId.value = initialProfileId
  priority.value = initialPriority
}, { immediate: true })
watch(() => props.groupId, async () => {
  emit('clearMessage')
  await nextTick()
  ;(editorTitle.value?.$el as HTMLElement | undefined)?.focus()
})

const sameAssignment = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.query.group === from.query.group && to.query.profile === from.query.profile

function save() {
  if (!group.value || !editable.value || props.busy || props.conflicted || !changed.value || (profileId.value && !validPriority.value)) return
  emit('save', group.value.id, {
    profileId: profileId.value || null,
    priority: profileId.value ? Number(priority.value) : null,
    revision: props.snapshot.revision,
  })
}
</script>

<template>
  <div class="grid gap-6">
    <DiscardChangesGuard :dirty="editable && (dirty || busy)" :same-view="sameAssignment" />
    <WorkspaceNotice v-if="!snapshot.profiles.length" :text="i18n.t('workspaceAiAssignmentNeedsProfile')">
      <Button v-if="canEdit" variant="outline" size="sm" as-child>
        <RouterLink :to="{ ...aiSettingsRoute, query: { profile: 'new' } }">{{ i18n.t('workspaceAiNewProfile') }}</RouterLink>
      </Button>
    </WorkspaceNotice>
    <WorkspaceNotice v-if="!groups.length" :text="i18n.t('workspaceAiNoGroups')">
      <Button variant="outline" size="sm" as-child>
        <RouterLink :to="{ name: 'manager', query: { section: 'groups' } }">{{ i18n.t('managerGroups') }}</RouterLink>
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
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="item in groups" :key="item.id" :data-state="item.id === groupId ? 'selected' : undefined">
                <TableCell class="font-medium">
                  <RouterLink class="underline-offset-4 hover:underline" :aria-current="item.id === groupId ? 'true' : undefined"
                    :to="{ ...aiAssignmentsRoute, query: { group: item.id, profile: suggested?.id } }">{{ item.name }}</RouterLink>
                </TableCell>
                <TableCell>{{ profileNames.get(item.profileId ?? '') ?? i18n.t('workspaceAiUsesDefault') }}</TableCell>
                <TableCell class="text-end tabular-nums"><span v-if="item.priority !== null">{{ item.priority }}</span><span v-else aria-hidden="true">—</span></TableCell>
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
                  <NativeSelect :id="prefix + '-profile'" v-model="profileId" :aria-describedby="profile ? prefix + '-model' : undefined"
                    @change="emit('clearMessage')">
                    <NativeSelectOption value="">{{ i18n.t('workspaceAiUsesDefault') }}</NativeSelectOption>
                    <NativeSelectOption v-for="item in snapshot.profiles" :key="item.id" :value="item.id">{{ item.name }}</NativeSelectOption>
                  </NativeSelect>
                  <FieldDescription v-if="profile" :id="prefix + '-model'">{{ profile.model }}</FieldDescription>
                </Field>
                <Field v-if="profileId">
                  <FieldLabel :for="prefix + '-priority'">{{ i18n.t('workspaceAiPriority') }}</FieldLabel>
                  <Input :id="prefix + '-priority'" v-model="priority" type="number" required :min="hostedAiProfileLimits.priority.min" :max="hostedAiProfileLimits.priority.max"
                    :aria-describedby="prefix + '-priority-help'" @input="emit('clearMessage')" />
                </Field>
              </FieldGroup>
            </fieldset>
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
              <Button v-if="message && canReload" variant="outline" size="sm" type="button"
                :disabled="busy" @click="emit('reload')">{{ i18n.t('workspaceAiReload') }}</Button>
            </WorkspaceNotice>
          </CardContent>
          <CardFooter v-if="group && editable" class="flex flex-wrap items-center gap-2 border-t">
            <Button type="submit" :disabled="busy || conflicted || !changed || (!!profileId && !validPriority)">{{ i18n.t('workspaceAiSaveRoute') }}</Button>
            <span v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('savedSaving') }}</span>
          </CardFooter>
        </form>
      </Card>
    </div>
  </div>
</template>
