<script setup lang="ts" generic="Made">
import { ref, useId } from 'vue'
import { Plus } from '@lucide/vue'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'

/** Makes something that begins with a name, and goes on to its page. */
const props = defineProps<{ label: string; intro: string; max: number; make: (name: string, signal: AbortSignal) => Promise<Made> }>()
const emit = defineEmits<{ made: [Made] }>()
const i18n = useI18nStore()
const id = useId()
const open = ref(false)
const name = ref('')
const { busy, message, save, clear } = useSave((title: string, signal) => props.make(title, signal), { onSaved: made => { open.value = false; emit('made', made) } })
</script>

<template>
  <Dialog v-model:open="open" @update:open="shown => { if (shown) { name = ''; clear() } }">
    <DialogTrigger as-child><Button type="button" variant="outline" class="justify-self-start"><Plus aria-hidden="true" />{{ label }}</Button></DialogTrigger>
    <DialogContent>
      <form class="grid gap-5" @submit.prevent="name.trim() && save(name.trim())">
        <DialogHeader><DialogTitle>{{ label }}</DialogTitle><DialogDescription>{{ intro }}</DialogDescription></DialogHeader>
        <Field><FieldLabel :for="id">{{ i18n.t('itemName') }}</FieldLabel><Input :id="id" v-model="name" dir="auto" autocomplete="off" required :maxlength="max" :disabled="busy" /></Field>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter><Button type="submit" :disabled="busy || !name.trim()"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('commonCreate') }}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
