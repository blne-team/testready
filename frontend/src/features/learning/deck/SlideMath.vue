<script setup lang="ts">
import { computed, onScopeDispose, ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { renderDisplayMath } from '@/ui/markdown'

/** A display formula, scaled down to fit its box's width when it is wider. It shows as written until KaTeX loads. */
const props = defineProps<{ tex: string }>()
const html = computed(() => renderDisplayMath(props.tex))
const box = ref<HTMLElement>()
const formula = ref<HTMLElement>()
const fit = ref(1)
const size = computed(() => `${fit.value}em`)

// The formula resizes when the slide's text size changes; refit it in the next frame, after that layout.
let frame = 0
useResizeObserver(formula, () => {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    const outer = box.value
    const inner = formula.value
    if (!outer || !inner?.offsetWidth) return
    const next = Math.min(1, outer.clientWidth * fit.value / inner.scrollWidth)
    if (Math.abs(next - fit.value) > 0.005) fit.value = next
  })
})
onScopeDispose(() => cancelAnimationFrame(frame))
</script>

<template>
  <div ref="box" class="slide-math" dir="ltr">
    <div v-if="html !== undefined" ref="formula" class="slide-math-formula" v-html="html" />
    <div v-else ref="formula" class="slide-math-formula">{{ tex }}</div>
  </div>
</template>

<style scoped>
.slide-math { inline-size: 100%; min-inline-size: 0; display: grid; justify-items: center; }
.slide-math-formula { inline-size: max-content; max-inline-size: none; font-size: v-bind(size); }
.slide-math :deep(.katex-display) { margin: 0; }
</style>
