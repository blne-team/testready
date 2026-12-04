<script setup lang="ts">
import { ref, watch } from 'vue'
import { personalLearningLimits } from '@testready/shared'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

/** Names a notebook or a board. */
const props = defineProps<{ title: MessageKey; label: MessageKey; value: string; busy: boolean; error?: MessageKey | null }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ save: [title: string] }>()
const i18n = useI18nStore()
const name = ref(props.value)
watch(open, visible => { if (visible) name.value = props.value })
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <form class="grid gap-4" @submit.prevent="name.trim() && emit('save', name.trim())">
        <DialogHeader>
          <DialogTitle>{{ i18n.t(title) }}</DialogTitle>
          <DialogDescription>{{ i18n.t('learningRenameDescription') }}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel for="learning-rename">{{ i18n.t(label) }}</FieldLabel>
          <Input id="learning-rename" v-model="name" dir="auto" required :maxlength="personalLearningLimits.title" :disabled="busy" />
        </Field>
        <WorkspaceNotice v-if="error" :text="i18n.t(error)" tone="error" />
        <DialogFooter>
          <Button type="button" variant="outline" :disabled="busy" @click="open = false">{{ i18n.t('practiceCancel') }}</Button>
          <Button type="submit" :disabled="busy || !name.trim()">{{ i18n.t('learningSaveName') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
