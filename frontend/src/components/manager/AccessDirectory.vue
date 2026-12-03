<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ArrowLeftIcon } from '@heroicons/vue/24/outline'

const props = defineProps<{ selection?: string; label: string; backLabel: string; busy?: boolean }>()
const emit = defineEmits<{ back: [] }>()
const directory = ref<HTMLElement>()
const detail = ref<HTMLElement>()

watch(() => props.selection, async selection => {
  if (!selection) return
  await nextTick()
  const heading = detail.value?.querySelector<HTMLElement>('[data-access-heading]')
  if (!heading) return
  heading.focus({ preventScroll: true })
  const bounds = heading.getBoundingClientRect()
  if (!directory.value?.getClientRects().length) {
    detail.value?.scrollIntoView({ block: 'start' })
  } else if (bounds.top < 80 || bounds.bottom > window.innerHeight - 85) {
    heading.scrollIntoView({ block: 'start' })
  }
})

async function back() {
  const previous = directory.value?.querySelector<HTMLElement>('[aria-current="true"]')
  emit('back')
  await nextTick()
  const target = previous?.isConnected ? previous : directory.value?.querySelector<HTMLElement>('h2')
  target?.focus()
}
</script>

<template>
  <div class="access-split" :class="{ 'access-split--selected': selection }">
    <section ref="directory" class="access-directory" :aria-label="label">
      <slot name="directory" />
    </section>
    <div ref="detail" class="access-detail">
      <button v-if="selection" type="button" class="btn-text access-back" :disabled="busy" @click="back">
        <ArrowLeftIcon class="size-4 rtl:rotate-180" aria-hidden="true" />{{ backLabel }}
      </button>
      <slot :back="back" />
    </div>
  </div>
</template>
