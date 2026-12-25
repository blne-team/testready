<script setup lang="ts">
import { nextTick, onMounted } from 'vue'
import { Play } from '@lucide/vue'
import { clockText, type MaterialSection } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import MaterialText from '@/ui/text/MaterialText.vue'

/**
 * A material's sections in order, each under its locator in its text's format, with the `current` one brought into view and marked. A
 * transcript's section plays from its moment when the page has a player (`playable`).
 */
const props = defineProps<{ sections: readonly MaterialSection[]; current?: string; playable?: boolean }>()
const emit = defineEmits<{ play: [section: MaterialSection] }>()
const i18n = useI18nStore()

onMounted(() => nextTick(() => {
  if (props.current) document.getElementById(`section-${props.current}`)?.scrollIntoView({ block: 'start' })
}))
</script>

<template>
  <div class="grid gap-5">
    <section v-for="section in sections" :id="`section-${section.id}`" :key="section.id" class="scroll-mt-20 rounded-md"
      :class="section.id === current && 'bg-accent/40 p-3 ring-1 ring-accent'" :aria-current="section.id === current ? 'location' : undefined">
      <div v-if="section.locator || (playable && section.start !== undefined)" class="mb-2 flex flex-wrap items-center gap-2">
        <h2 v-if="section.locator" class="text-sm font-medium text-muted-foreground">{{ section.locator }}</h2>
        <Button v-if="playable && section.start !== undefined" variant="ghost" size="sm" @click="emit('play', section)">
          <Play aria-hidden="true" />{{ i18n.t('materialPlayFrom', { time: clockText(section.start) }) }}
        </Button>
      </div>
      <MaterialText class="leading-relaxed" :text="section.text" :format="section.format" />
    </section>
  </div>
</template>
