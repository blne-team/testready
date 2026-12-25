<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue'
import { Plus } from '@lucide/vue'
import { learningLimits, newId } from '@testready/shared'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'

/** Adds one thing after another to the end of a list by its name: the field stays for the next until they are done. */
const props = defineProps<{ label: string; name: string; add: (id: string, title: string, signal: AbortSignal) => Promise<() => void>; disabled?: boolean }>()
const i18n = useI18nStore()
const open = ref(false)
const title = ref('')
const form = useTemplateRef<HTMLFormElement>('form')
const field = () => form.value?.querySelector('input')?.focus()
/** Sending the same one again after a lost answer adds it once. */
let id = newId()
const { busy, message, save, clear } = useSave((name: string, signal) => props.add(id, name, signal), {
  async takes(show) {
    show()
    id = newId()
    title.value = ''
    await nextTick()
    field()
  },
})
async function begin() {
  open.value = true
  await nextTick()
  field()
}
function end() {
  open.value = false
  title.value = ''
  clear()
}
</script>

<template>
  <Button v-if="!open" type="button" variant="ghost" class="h-11 w-full justify-start text-muted-foreground" :disabled="disabled" @click="begin"><Plus aria-hidden="true" />{{ label }}</Button>
  <form v-else ref="form" class="grid gap-2 p-2" @submit.prevent="title.trim() && save(title.trim())" @keydown.esc.stop="end">
    <div class="flex flex-wrap items-center gap-2">
      <Input v-model="title" class="min-w-40 flex-1 pointer-coarse:h-11" :maxlength="learningLimits.title" :readonly="busy" :placeholder="name" :aria-label="name" autocomplete="off" v-bind="i18n.content" />
      <Button type="submit" class="pointer-coarse:h-11" :disabled="busy || disabled || !title.trim()"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerAdd') }}</Button>
      <Button type="button" variant="ghost" class="pointer-coarse:h-11" :disabled="busy" @click="end">{{ i18n.t('commonDone') }}</Button>
    </div>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
  </form>
</template>
