<script setup lang="ts">
import { ref, useId } from 'vue'
import { peopleLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

/** Names a new learner group or renames one. The caller saves the name and calls `done` to close after success. */
const props = defineProps<{ title: string; description: string; submitLabel: string; current?: string; busy: boolean; error: string | null }>()
const emit = defineEmits<{ submit: [name: string, done: () => void]; open: [] }>()
const i18n = useI18nStore()
const id = useId()
const open = ref(false)
const name = ref('')

function reset(value: boolean) {
  if (!value) return
  name.value = props.current ?? ''
  emit('open')
}

function submit() {
  const value = name.value.trim()
  if (value && value !== props.current && !props.busy) emit('submit', value, () => { open.value = false })
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="reset">
    <DialogTrigger as-child>
      <slot />
    </DialogTrigger>
    <DialogContent class="sm:max-w-md" @escape-key-down="busy && $event.preventDefault()">
      <form class="grid gap-6" @submit.prevent="submit">
        <DialogHeader>
          <DialogTitle>{{ title }}</DialogTitle>
          <DialogDescription>{{ description }}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel :for="id">{{ i18n.t('managerGroupName') }}</FieldLabel>
          <Input :id="id" v-model="name" :maxlength="peopleLimits.groupName" required autocomplete="off" :disabled="busy" />
        </Field>
        <WorkspaceNotice v-if="error" tone="error" :text="error" />
        <DialogFooter>
          <Button type="submit" :disabled="busy || !name.trim() || name.trim() === current">
            <Spinner v-if="busy" aria-hidden="true" />{{ submitLabel }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
