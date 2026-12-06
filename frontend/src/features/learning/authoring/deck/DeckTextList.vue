<script setup lang="ts">
import { Plus, Trash2 } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import DeckTextField from './DeckTextField.vue'
import DeckErrors from './DeckErrors.vue'

defineProps<{ path: string; label: string; addLabel: string; limit: number; max: number; min?: number }>()
const emit = defineEmits<{ removed: [index: number] }>()
const entries = defineModel<string[]>({ required: true })
const i18n = useI18nStore()
</script>

<template>
  <div class="grid gap-2">
    <div v-for="(_, index) in entries" :key="index" class="grid grid-cols-[1fr_auto] items-start gap-2">
      <DeckTextField v-model="entries[index]!" :label="i18n.t('deckNumbered', { label, n: index + 1 })"
        :path="`${path}.${index}`" :max="max" :rows="2" />
      <Button type="button" variant="ghost" size="icon-sm" class="mt-6" :aria-label="i18n.t('canvasDelete')"
        :disabled="entries.length <= (min ?? 1)" @click="entries.splice(index, 1); emit('removed', index)"><Trash2 aria-hidden="true" /></Button>
    </div>
    <DeckErrors :path="path" />
    <Button type="button" variant="outline" size="sm" class="justify-self-start" :disabled="entries.length >= limit" @click="entries.push('')">
      <Plus aria-hidden="true" />{{ addLabel }}
    </Button>
  </div>
</template>
