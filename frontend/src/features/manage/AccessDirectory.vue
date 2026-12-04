<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ArrowLeft } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { Card } from '@/ui/components/card'

/**
 * A directory of records beside the selected record. On narrow screens one pane shows at a time. Opening a record moves
 * focus to its heading (`data-access-heading`); going back returns focus to the record's row.
 */
const props = defineProps<{ selection?: string; label: string; backLabel: string; busy?: boolean }>()
const emit = defineEmits<{ back: [] }>()
const directory = ref<HTMLElement>()
const detail = ref<HTMLElement>()
let returnFocus: HTMLElement | null | undefined

watch(() => props.selection, async selection => {
  await nextTick()
  if (!selection) {
    const target = returnFocus?.isConnected ? returnFocus : directory.value?.querySelector<HTMLElement>('a, button, input')
    returnFocus = undefined
    target?.focus()
    return
  }
  const heading = detail.value?.querySelector<HTMLElement>('[data-access-heading]')
  if (!heading) return
  heading.focus({ preventScroll: true })
  if (!directory.value?.getClientRects().length) detail.value?.scrollIntoView({ block: 'start' })
  else {
    const bounds = heading.getBoundingClientRect()
    if (bounds.top < 0 || bounds.bottom > window.innerHeight) heading.scrollIntoView({ block: 'start' })
  }
})

function back() {
  returnFocus = directory.value?.querySelector<HTMLElement>('[aria-current="true"]')
  emit('back')
}
</script>

<template>
  <div class="grid items-start gap-6 lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
    <section ref="directory" :class="{ 'max-lg:hidden': selection }" :aria-label="label">
      <Card class="gap-0 overflow-hidden py-0">
        <slot name="directory" />
      </Card>
    </section>
    <div ref="detail" class="grid min-w-0 scroll-mt-32 gap-4" :class="{ 'max-lg:hidden': !selection }">
      <Button v-if="selection" variant="ghost" size="sm" type="button" class="-ms-2 justify-self-start lg:hidden" :disabled="busy" @click="back">
        <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ backLabel }}
      </Button>
      <slot />
    </div>
  </div>
</template>
