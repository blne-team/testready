<script setup lang="ts">
import { computed } from 'vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/ContentName.vue'
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import DialogContent from '@/ui/DialogContent.vue'
import AskForAccess from './AskForAccess.vue'

/**
 * What opening something locked in a list shows: that it does not open for them, the note its course's staff wrote, and the
 * way to ask for it. Open while `locked` holds the item; closing clears it. `opened` says that it opens for them by now.
 */
const locked = defineModel<{ item: string; note: string } | null>({ required: true })
const emit = defineEmits<{ opened: [] }>()
const i18n = useI18nStore()
const open = computed({ get: () => locked.value !== null, set: value => { if (!value) locked.value = null } })
function opened() {
  locked.value = null
  emit('opened')
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('lockedContentTitle') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('lockedContentBody') }}</DialogDescription>
      </DialogHeader>
      <p v-if="locked?.note" class="text-sm whitespace-pre-line wrap-anywhere"><ContentName>{{ locked.note }}</ContentName></p>
      <AskForAccess v-if="locked" :item="locked.item" @opened="opened" />
    </DialogContent>
  </Dialog>
</template>
