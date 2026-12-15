<script setup lang="ts">
import { ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { groupPriority, learnerQuotaDefaults, type GroupQuotas, type LearnerGroup } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import NumberField, { inRange } from '@/ui/NumberField.vue'
import QuotaFields, { quotasValid } from '@/ui/QuotaFields.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'

/**
 * A learner group's quotas, for the owner: its members' quotas, unless their own apply, with the group's priority among
 * the groups of a member in several (the lowest applies, ties to the group made first).
 */
const props = defineProps<{ group: LearnerGroup }>()
const emit = defineEmits<{ change: [group: LearnerGroup] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const fresh = (): GroupQuotas => ({ ...learnerQuotaDefaults, priority: groupPriority.min })
const draft = ref<GroupQuotas>({ ...props.group.quotas ?? fresh() })
const editing = ref(false)
watch(() => props.group.quotas, quotas => { draft.value = { ...quotas ?? fresh() } })
const submitted = ref(false)

function save(quotas: GroupQuotas | null) {
  submitted.value = true
  if (quotas && (!quotasValid(quotas) || !inRange(quotas.priority, groupPriority))) return
  return run(async signal => {
    const saved = await managerApi.groupQuotas(props.group.id, { quotas, expected: props.group.quotas }, signal)
    if (signal.aborted) return
    submitted.value = false
    editing.value = false
    emit('change', { ...props.group, quotas: saved.quotas })
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <Card>
    <form class="contents" novalidate :aria-busy="busy" @submit.prevent="save(draft)">
      <CardHeader>
        <CardTitle>{{ i18n.t('quotaTitle') }}</CardTitle>
        <CardDescription>{{ i18n.t(group.quotas ? 'quotaGroupHint' : 'quotaGroupNone') }}</CardDescription>
      </CardHeader>
      <CardContent v-if="editing || group.quotas" class="grid gap-4">
        <NumberField v-model="draft.priority" :label="i18n.t('quotaPriority')" :hint="i18n.t('quotaPriorityHint')"
          :range="groupPriority" :disabled="busy || !editing" :submitted="submitted" />
        <QuotaFields v-model="draft" :disabled="busy || !editing" :submitted="submitted" />
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      </CardContent>
      <CardFooter class="flex flex-wrap gap-2 border-t">
        <template v-if="editing">
          <Button type="submit" :disabled="busy">{{ i18n.t('quotaSave') }}</Button>
          <Button variant="ghost" type="button" :disabled="busy" @click="editing = false; draft = { ...group.quotas ?? fresh() }">
            {{ i18n.t('commonDiscardChanges') }}
          </Button>
        </template>
        <Button v-else variant="outline" type="button" :disabled="busy" @click="editing = true">
          {{ i18n.t(group.quotas ? 'quotaEditGroup' : 'quotaSetGroup') }}
        </Button>
        <Button v-if="group.quotas && !editing" variant="ghost" type="button" :disabled="busy" @click="save(null)">{{ i18n.t('quotaClearGroup') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
