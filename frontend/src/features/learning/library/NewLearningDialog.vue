<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useRouter } from 'vue-router'
import { learningLimits, newId } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { editorRoute } from '../routes'
import { authoring } from '../authoring/api'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'

/**
 * `owned` creates a learning of the account's own; otherwise a staff learning for the collection's audience. `hasMore`
 * says more collections follow those listed, which `more` asks for.
 */
const props = defineProps<{ collections: { id: string; title: string }[]; owned: boolean; hasMore?: boolean; loadingMore?: boolean }>()
const emit = defineEmits<{ more: [] }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const router = useRouter()
const fieldId = useId()
const chosen = ref('')
const collectionId = computed(() => props.collections.length === 1 && !props.hasMore ? props.collections[0]!.id : chosen.value)
const title = ref('')
const { busy, message, run } = useRequestTask()
let learningId: string | undefined

function create() {
  if (!collectionId.value || !title.value.trim()) return
  return run(async signal => {
    const id = learningId ??= newId()
    const { learning } = await authoring.saveLearning(id, {
      collectionId: collectionId.value, title: title.value.trim(), description: '', references: [], revision: null, owned: props.owned,
    }, signal)
    if (signal.aborted) return
    learningId = undefined
    open.value = false
    await router.push(editorRoute(learning.id, !props.owned))
  }, 'learningCreateError')
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent>
      <form class="grid gap-4" @submit.prevent="create">
        <DialogHeader>
          <DialogTitle>{{ i18n.t(owned ? 'learningCreateOwn' : 'learningNew') }}</DialogTitle>
          <DialogDescription v-if="owned">{{ i18n.t('learningCreateOwnDescription') }}</DialogDescription>
          <DialogDescription v-else-if="collections.length === 1" v-bind="i18n.content">{{ collections[0]?.title }}</DialogDescription>
          <DialogDescription v-else class="sr-only">{{ i18n.t('learningChooseCollection') }}</DialogDescription>
        </DialogHeader>
        <p v-if="owned && collections.length === 1 && !hasMore" class="text-sm font-medium" v-bind="i18n.content">{{ collections[0]?.title }}</p>
        <Field v-if="collections.length > 1 || hasMore">
          <FieldLabel :for="fieldId + '-collection'">{{ i18n.t('learningCollection') }}</FieldLabel>
          <NativeSelect :id="fieldId + '-collection'" v-model="chosen" :disabled="busy" required>
            <NativeSelectOption value="" disabled>{{ i18n.t('learningChooseCollection') }}</NativeSelectOption>
            <NativeSelectOption v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.title }}</NativeSelectOption>
          </NativeSelect>
          <Button v-if="hasMore" variant="link" size="sm" type="button" class="justify-self-start px-0" :disabled="busy || loadingMore" @click="emit('more')">
            {{ i18n.t('savedMore') }}
          </Button>
        </Field>
        <Field>
          <FieldLabel :for="fieldId + '-title'">{{ i18n.t('learningName') }}</FieldLabel>
          <Input :id="fieldId + '-title'" v-model="title" dir="auto" :maxlength="learningLimits.title" :disabled="busy" required />
        </Field>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <Button type="submit" :disabled="busy || !collectionId || !title.trim()"><Spinner v-if="busy" />{{ i18n.t(owned ? 'learningCreateOwn' : 'learningNew') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
