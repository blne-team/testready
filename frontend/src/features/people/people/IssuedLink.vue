<script setup lang="ts">
import { useId } from 'vue'
import type { AccountLink } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import CopyButton from '@/ui/controls/CopyButton.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'

/**
 * A one-time invitation or recovery link, shown once right after it is issued (no later response carries it), so staff
 * copy it now and hand it to the person themselves.
 */
defineProps<{ link: AccountLink }>()
const i18n = useI18nStore()
const id = useId()
</script>

<template>
  <div class="grid gap-4">
    <Field>
      <FieldLabel :for="id">{{ i18n.t('managerLinkLabel') }}</FieldLabel>
      <div class="flex flex-wrap gap-2">
        <Input :id="id" :model-value="link.url" readonly dir="ltr" class="min-w-0 flex-1 basis-56 font-mono text-xs" :aria-describedby="`${id}-expiry`"
          @focus="($event.target as HTMLInputElement).select()" />
        <CopyButton :text="link.url" :label="i18n.t('managerLinkCopy')" />
      </div>
      <FieldDescription :id="`${id}-expiry`">
        {{ i18n.t('managerLinkExpires', { date: i18n.d(link.expiresAt, 'dateTime') }) }}
      </FieldDescription>
    </Field>
    <WorkspaceNotice :text="i18n.t('managerLinkOnce')" />
  </div>
</template>
