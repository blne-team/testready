<script setup lang="ts">
import { useId } from 'vue'
import { Plus, X } from '@lucide/vue'
import { lessonLimits, type LessonLink } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'

/** External HTTPS resources listed with a lesson. */
defineProps<{ readonly: boolean }>()
const links = defineModel<LessonLink[]>({ required: true })
const i18n = useI18nStore()
const id = useId()
</script>

<template>
  <FieldSet>
    <FieldLegend variant="label">{{ i18n.t('lessonLinks') }}</FieldLegend>
    <FieldDescription>{{ i18n.t('lessonLinksHint') }}</FieldDescription>
    <div v-for="(link, index) in links" :key="index" class="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
      <Field>
        <FieldLabel :for="`${id}-title-${index}`" class="font-normal">{{ i18n.t('lessonLinkTitle') }}</FieldLabel>
        <Input :id="`${id}-title-${index}`" v-model="link.title" required :maxlength="lessonLimits.title" :readonly="readonly" />
      </Field>
      <Field>
        <FieldLabel :for="`${id}-url-${index}`" class="font-normal">{{ i18n.t('materialUrl') }}</FieldLabel>
        <Input :id="`${id}-url-${index}`" v-model="link.url" required type="url" pattern="https://.+" placeholder="https://" :maxlength="lessonLimits.url"
          :readonly="readonly" />
      </Field>
      <Button v-if="!readonly" variant="ghost" size="icon" type="button" :aria-label="i18n.t('lessonRemoveLink', { n: index + 1 })" @click="links.splice(index, 1)">
        <X aria-hidden="true" />
      </Button>
    </div>
    <Button v-if="!readonly" variant="outline" size="sm" type="button" class="justify-self-start" :disabled="links.length >= lessonLimits.links"
      @click="links.push({ title: '', url: '' })">
      <Plus aria-hidden="true" />{{ i18n.t('lessonAddLink') }}
    </Button>
  </FieldSet>
</template>
