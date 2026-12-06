<script setup lang="ts">
import { lectureDraftLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'

/** Asks the AI to draft the lecture's deck, with the author's instructions. It stays open while the draft runs. */
defineProps<{ busy: boolean; replaces: boolean; error: MessageKey | null }>()
const open = defineModel<boolean>('open', { required: true })
const instructions = defineModel<string>('instructions', { required: true })
const emit = defineEmits<{ draft: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <Dialog :open="open" @update:open="shown => { if (!busy) open = shown }">
    <DialogContent @escape-key-down="event => { if (busy) event.preventDefault() }" @interact-outside="event => { if (busy) event.preventDefault() }">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('lectureDraftWithAi') }}</DialogTitle>
        <DialogDescription>{{ i18n.t(replaces ? 'lectureDraftReplace' : 'lectureDraftDescription') }}</DialogDescription>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="emit('draft')">
        <Field>
          <FieldLabel for="lecture-draft-instructions">{{ i18n.t('lectureDraftInstructions') }}</FieldLabel>
          <Textarea id="lecture-draft-instructions" v-model="instructions" :disabled="busy" :maxlength="lectureDraftLimits.instructionsChars" rows="4" v-bind="i18n.content" />
        </Field>
        <p v-if="busy" class="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />{{ i18n.t('lectureDraftRunning') }}</p>
        <WorkspaceNotice v-if="error" :text="i18n.t(error)" tone="error" />
        <DialogFooter>
          <Button type="button" variant="outline" :disabled="busy" @click="open = false">{{ i18n.t('lectureDraftCancel') }}</Button>
          <Button type="submit" :disabled="busy">{{ i18n.t(replaces ? 'lectureDraftReplaceAction' : 'lectureDraftWithAi') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
