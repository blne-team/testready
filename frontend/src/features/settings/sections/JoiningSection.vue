<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { emailDomainPattern, type OrganizationSettings } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useRead, whole } from '@/app/requests/data'
import { memberGroups } from '@/app/access/groups'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Textarea } from '@/ui/components/textarea'
import { useSession } from '@/app/access/session'
import SwitchField from '@/ui/controls/SwitchField.vue'
import { useSection } from '../useSettings'

/** Whether people may join without an invitation, by a provider's sign-in, from which email domains, and into which group. */
const props = defineProps<{ saved: OrganizationSettings['registration'] }>()
const i18n = useI18nStore()
const id = useId()
const session = useSession()
const { value: groups } = useRead(() => whole(memberGroups()))
const section = useSection('registration', () => props.saved)
const { draft, busy } = section

/** The domains as they are written, one to a line; the draft holds them as they are saved: distinct, lowercase and sorted. */
const text = ref(draft.value.domains.join('\n'))
const domainsOf = (lines: string) => [...new Set(lines.split('\n').map(line => line.trim().toLowerCase()).filter(Boolean))].sort()
watch(text, lines => { draft.value.domains = domainsOf(lines) })
watch(() => draft.value.domains, domains => { if (domainsOf(text.value).join() !== domains.join()) text.value = domains.join('\n') })
const wrong = computed(() => draft.value.domains.find(domain => !emailDomainPattern.test(domain)))
// The domains go out of sight with joining, and what is no domain with them: it could not be put right there.
watch(() => draft.value.open, open => { if (!open) draft.value.domains = draft.value.domains.filter(domain => emailDomainPattern.test(domain)) })
</script>

<template>
  <DraftForm v-slot="{ submitted }" :part="section" :valid="!wrong">
    <SwitchField v-model="draft.open" :label="i18n.t('settingsJoiningLet')" :hint="i18n.t('settingsJoiningLetHint')" :disabled="busy" />
    <WorkspaceNotice v-if="draft.open && !session.providers.length" :text="i18n.t('settingsJoiningNoProvider')" />
    <template v-if="draft.open">
      <Field :data-invalid="(submitted && !!wrong) || undefined">
        <FieldLabel :for="`${id}-domains`">{{ i18n.t('siteSignInDomains') }}</FieldLabel>
        <Textarea :id="`${id}-domains`" v-model="text" dir="ltr" rows="3" class="font-mono" :disabled="busy" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="example.edu"
          :aria-invalid="submitted && !!wrong" :aria-describedby="`${id}-domains-note`" />
        <FieldError v-if="submitted && wrong" :id="`${id}-domains-note`">{{ i18n.t('siteSignInDomainInvalid', { domain: wrong }) }}</FieldError>
        <FieldDescription v-else :id="`${id}-domains-note`">{{ i18n.t('settingsJoiningDomainsHint') }}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel :for="`${id}-group`">{{ i18n.t('settingsJoiningGroup') }}</FieldLabel>
        <NativeSelect :id="`${id}-group`" :model-value="draft.groupId ?? ''" :disabled="busy || !groups" :aria-describedby="`${id}-group-hint`" @update:model-value="value => { draft.groupId = value ? String(value) : null }">
          <NativeSelectOption value="">{{ i18n.t('siteSignInNoGroup') }}</NativeSelectOption>
          <NativeSelectOption v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}</NativeSelectOption>
        </NativeSelect>
        <FieldDescription :id="`${id}-group-hint`">{{ i18n.t('settingsJoiningGroupHint') }}</FieldDescription>
      </Field>
    </template>
  </DraftForm>
</template>
