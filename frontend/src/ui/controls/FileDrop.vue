<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'
import { useDropZone } from '@vueuse/core'
import { FileUp } from '@lucide/vue'
import FilePicker from './FilePicker.vue'

/**
 * Where a page takes one file of the `accept` types: dropped on it, or chosen (`FilePicker`) by pressing it. The slot says
 * what may be brought. Whether the file is one the page can use, the page checks: a drop is not held to `accept`.
 */
defineProps<{ accept: string; label: string }>()
const emit = defineEmits<{ select: [file: File] }>()
defineSlots<{ default?: () => unknown }>()
const id = useId()
const { isOverDropZone: over } = useDropZone(useTemplateRef<HTMLElement>('area'), {
  multiple: false, preventDefaultForUnhandled: true,
  onDrop(files) {
    const file = files?.[0]
    if (file) emit('select', file)
  },
})
</script>

<template>
  <FilePicker v-slot="{ open }" :accept="accept" @select="file => emit('select', file)">
    <!-- The button's own words name it, and it is as large as the area. -->
    <div ref="area" class="relative grid min-h-56 w-full place-content-center justify-items-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 hover:border-primary/50 hover:bg-accent/40"
      :class="over && 'border-primary bg-primary/5'">
      <span class="grid size-14 place-items-center rounded-full bg-secondary text-secondary-foreground transition-transform duration-200 ease-out-strong" :class="over && '-translate-y-1'"><FileUp class="size-6" aria-hidden="true" /></span>
      <button type="button" :aria-describedby="id" class="cursor-pointer text-lg font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl" @click="open">{{ label }}</button>
      <p :id="id" class="max-w-prose text-sm text-balance text-muted-foreground"><slot /></p>
    </div>
  </FilePicker>
</template>
