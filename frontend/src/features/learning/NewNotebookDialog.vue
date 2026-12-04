<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { newId, personalLearningLimits, type PersonalSpaceSummary } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { personalLearning } from './api'
import { notebookRoute } from './routes'

/** Names and creates a notebook, then opens it. A retry reuses the notebook's ID so it cannot create a second one. */
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ created: [notebook: PersonalSpaceSummary]; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const router = useRouter()
const { busy, message, run } = useRequestTask(error => emit('denied', error))
const name = ref('')
const missing = ref(false)
let pending: string | undefined

watch(open, value => {
  if (!value) return
  name.value = ''
  missing.value = false
  message.value = null
  pending = undefined
})

function create() {
  const title = name.value.trim()
  missing.value = !title
  if (!title) return
  pending ??= newId()
  const id = pending
  void run(async signal => {
    const { space } = await personalLearning.createSpace(id, title, signal)
    if (signal.aborted) return
    emit('created', space)
    open.value = false
    await router.push(notebookRoute(space.id))
  }, undefined, 'personalSpaceCreateError')
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <form class="grid gap-4" novalidate @submit.prevent="create">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('learningNewNotebook') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('personalSpacesEmpty') }}</DialogDescription>
        </DialogHeader>
        <Field :data-invalid="missing || undefined">
          <FieldLabel for="notebook-name">{{ i18n.t('notebookName') }}</FieldLabel>
          <Input id="notebook-name" v-model="name" dir="auto" required :maxlength="personalLearningLimits.title" :disabled="busy"
            :aria-invalid="missing || undefined" aria-describedby="notebook-name-error" />
          <FieldError v-if="missing" id="notebook-name-error">{{ i18n.t('notebookNameRequired') }}</FieldError>
        </Field>
        <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
        <DialogFooter>
          <Button type="submit" :disabled="busy">{{ i18n.t('personalCreateSpace') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
