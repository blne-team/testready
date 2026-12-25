<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Plus } from '@lucide/vue'
import { aiUsageLimits, groupPriority, type AiConfiguration, type AiGroupAssignment } from '@testready/shared'
import { memberGroups } from '@/app/access/groups'
import { useRead, useSave, whole } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import NumberField, { inRange } from '@/ui/controls/NumberField.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { aiApi } from '../api'
import { useAiChange } from '../useAi'

/** Gives a group a model and an allowance of its own, or changes them (`group`). */
const props = defineProps<{ ai: AiConfiguration; assigned: readonly AiGroupAssignment[]; group?: AiGroupAssignment }>()
const i18n = useI18nStore()
const id = useId()
const change = useAiChange()
const open = ref(false)
const submitted = ref(false)
const { value: groups } = useRead(() => whole(memberGroups()))
const free = computed(() => groups.value?.filter(({ id: own }) => !props.assigned.some(group => group.id === own)))
const tokens = { min: aiUsageLimits.minDailyTokens, max: aiUsageLimits.maxDailyTokens }
const draft = ref({ group: '', profileId: '', priority: 0, dailyTokens: 0 })
function begin() {
  const { group, ai, assigned } = props
  // A group added now comes after those before it, and starts from what its people have until then.
  draft.value = group ? { group: group.id, profileId: group.profileId, priority: group.priority, dailyTokens: group.dailyTokens }
    : { group: '', profileId: ai.defaultProfileId ?? ai.profiles[0]!.id, priority: Math.min(groupPriority.max, Math.max(-1, ...assigned.map(entry => entry.priority)) + 1), dailyTokens: ai.dailyTokens }
  submitted.value = false
  saving.clear()
}
const saving = useSave(({ group, ...assignment }: typeof draft.value, signal) => change((revision, abort) => aiApi.assign(group, { ...assignment, revision }, abort), signal), { onSaved: () => { open.value = false } })
const { busy, message } = saving
function submit() {
  submitted.value = true
  if (draft.value.group && inRange(draft.value.priority, groupPriority) && inRange(draft.value.dailyTokens, tokens)) saving.save(draft.value)
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="shown => { if (shown) begin() }">
    <DialogTrigger as-child>
      <Button v-if="group" type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="`${i18n.t('aiChange')} · ${group.name}`">{{ i18n.t('aiChange') }}</Button>
      <Button v-else type="button" variant="outline" size="sm" class="pointer-coarse:h-11"><Plus aria-hidden="true" />{{ i18n.t('aiGroupAdd') }}</Button>
    </DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <form class="grid gap-5" novalidate @submit.prevent="submit">
        <DialogHeader>
          <DialogTitle class="wrap-anywhere">{{ group?.name ?? i18n.t('aiGroupAdd') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('aiGroupMeans') }}</DialogDescription>
        </DialogHeader>
        <WorkspaceNotice v-if="!group && free && !free.length" :text="i18n.t('aiGroupNoneFree')" />
        <FieldGroup v-else>
          <Field v-if="!group" :data-invalid="(submitted && !draft.group) || undefined">
            <FieldLabel :for="`${id}-group`">{{ i18n.t('workspaceAiGroup') }}</FieldLabel>
            <NativeSelect :id="`${id}-group`" v-model="draft.group" :disabled="busy" :aria-invalid="submitted && !draft.group">
              <NativeSelectOption value="" disabled>{{ i18n.t('workspaceAiChooseGroup') }}</NativeSelectOption>
              <NativeSelectOption v-for="entry in free" :key="entry.id" :value="entry.id">{{ entry.name }}</NativeSelectOption>
            </NativeSelect>
            <FieldError v-if="submitted && !draft.group">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
          <Field>
            <FieldLabel :for="`${id}-model`">{{ i18n.t('configSectionModel') }}</FieldLabel>
            <NativeSelect :id="`${id}-model`" v-model="draft.profileId" :disabled="busy">
              <NativeSelectOption v-for="model in ai.profiles" :key="model.id" :value="model.id">{{ model.name }}</NativeSelectOption>
            </NativeSelect>
          </Field>
          <NumberField v-model="draft.dailyTokens" :label="i18n.t('workspaceAiGroupAllowance')" :hint="i18n.t('workspaceAiGroupAllowanceHint')" :range="tokens" :disabled="busy" :submitted="submitted" />
          <NumberField v-model="draft.priority" :label="i18n.t('workspaceAiPriority')" :hint="i18n.t('workspaceAiPriorityHint')" :range="groupPriority" :disabled="busy" :submitted="submitted" />
        </FieldGroup>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter v-if="group || !free || free.length"><Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('learningSave') }}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
