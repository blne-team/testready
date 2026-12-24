<script setup lang="ts">
import { computed } from 'vue'
import { Check, Circle } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'

/** Every question of an attempt by its number, which the learner opens in any order. */
const props = defineProps<{ count: number; position: number; answered: number[]; disabled: boolean }>()
const emit = defineEmits<{ move: [position: number] }>()
const i18n = useI18nStore()
const answeredPositions = computed(() => new Set(props.answered))
</script>

<template>
  <nav :aria-label="i18n.t('examNavigator')" class="space-y-3">
    <ul class="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">
      <li v-for="n in count" :key="n">
        <Button :variant="n - 1 === position ? 'secondary' : 'outline'" size="sm" type="button"
          class="h-11 w-full gap-0.5 px-0.5 tabular-nums" :class="{ 'border-2 border-foreground font-bold': n - 1 === position }"
          :aria-current="n - 1 === position ? 'step' : undefined"
          :aria-label="i18n.t(answeredPositions.has(n - 1) ? 'examNavAnswered' : 'examNavUnanswered', { n })"
          :disabled="disabled" @click="emit('move', n - 1)">
          {{ i18n.n(n) }}
          <Check v-if="answeredPositions.has(n - 1)" class="size-3!" aria-hidden="true" />
          <Circle v-else class="size-2.5! text-muted-foreground" aria-hidden="true" />
        </Button>
      </li>
    </ul>
    <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span class="inline-flex items-center gap-1"><Check class="size-3.5" aria-hidden="true" />{{ i18n.t('examAnswered') }}</span>
      <span class="inline-flex items-center gap-1"><Circle class="size-3" aria-hidden="true" />{{ i18n.t('examUnanswered') }}</span>
    </div>
  </nav>
</template>
