<script setup lang="ts">
import { computed, useId } from 'vue'
import { collectionAudiences, collectionLimits, type LearnerGroup } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import type { CollectionForm } from './api'
import { collectionFormErrors } from './collectionAudience'

/**
 * A collection's name and audience: everyone signed in, or members of chosen learner groups. After a submit attempt
 * (`showErrors`), missing fields are marked invalid and explained.
 */
const props = defineProps<{ groups: readonly LearnerGroup[]; canEditTitle: boolean; canEditAudience: boolean; showErrors?: boolean }>()
const form = defineModel<CollectionForm>({ required: true })
const i18n = useI18nStore()
const id = useId()
const errors = computed(() => props.showErrors ? collectionFormErrors(form.value) : {})

function toggleGroup(groupId: string, checked: boolean | 'indeterminate') {
  if (!form.value.groupIds) return
  form.value.groupIds = (checked === true ? [...form.value.groupIds, groupId] : form.value.groupIds.filter(item => item !== groupId)).sort()
}

function setAudience(value: unknown) {
  const audience = collectionAudiences.find(entry => entry === value)
  if (audience) form.value.audience = audience
}
</script>

<template>
  <FieldGroup>
    <Field :data-invalid="!!errors.title || undefined">
      <FieldLabel :for="id + '-title'">{{ i18n.t('managerCollectionTitle') }}</FieldLabel>
      <Input :id="id + '-title'" v-model="form.title" :maxlength="collectionLimits.title" :readonly="!canEditTitle"
        :aria-invalid="!!errors.title" :aria-describedby="errors.title ? id + '-title-error' : undefined" />
      <FieldError v-if="errors.title" :id="id + '-title-error'">{{ i18n.t(errors.title) }}</FieldError>
    </Field>
    <FieldSet>
      <FieldLegend variant="label">{{ i18n.t('managerAudience') }}</FieldLegend>
      <FieldDescription v-if="!canEditAudience && form.groupIds !== null">{{ i18n.t('collectionAudienceReadOnly') }}</FieldDescription>
      <RadioGroup :model-value="form.audience" :disabled="!canEditAudience || form.groupIds === null" @update:model-value="setAudience">
        <Field orientation="horizontal">
          <RadioGroupItem :id="id + '-everyone'" value="signed_in" />
          <FieldContent>
            <FieldLabel :for="id + '-everyone'" class="font-normal">{{ i18n.t('managerEveryone') }}</FieldLabel>
            <FieldDescription>{{ i18n.t('collectionAudienceEveryoneHint') }}</FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <RadioGroupItem :id="id + '-groups'" value="groups" />
          <FieldContent>
            <FieldLabel :for="id + '-groups'" class="font-normal">{{ i18n.t('managerGroupsOnly') }}</FieldLabel>
            <FieldDescription>{{ i18n.t('collectionAudienceGroupsHint') }}</FieldDescription>
          </FieldContent>
        </Field>
      </RadioGroup>
    </FieldSet>
    <WorkspaceNotice v-if="form.groupIds === null" :text="i18n.t('managerAudienceRestricted')" />
    <FieldSet v-else-if="form.audience === 'groups'" :disabled="!canEditAudience" :data-invalid="!!errors.groups || undefined"
      :aria-describedby="errors.groups ? id + '-groups-error' : undefined">
      <FieldLegend variant="label">{{ i18n.t('managerGroups') }}</FieldLegend>
      <FieldDescription v-if="!groups.length">{{ i18n.t('managerChooseGroup') }}</FieldDescription>
      <div v-else class="grid gap-3 sm:grid-cols-2">
        <Field v-for="group in groups" :key="group.id" orientation="horizontal">
          <Checkbox :id="`${id}-group-${group.id}`" :model-value="form.groupIds.includes(group.id)" :disabled="!canEditAudience"
            :aria-invalid="!!errors.groups" @update:model-value="checked => toggleGroup(group.id, checked)" />
          <FieldLabel :for="`${id}-group-${group.id}`" class="min-w-0 font-normal wrap-break-word"><bdi>{{ group.name }}</bdi></FieldLabel>
        </Field>
      </div>
      <FieldError v-if="errors.groups" :id="id + '-groups-error'">{{ i18n.t(errors.groups) }}</FieldError>
    </FieldSet>
  </FieldGroup>
</template>
