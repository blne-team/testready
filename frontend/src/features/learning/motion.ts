import { computed } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'

const preference = usePreferredReducedMotion()
/**
 * Whether the learner prefers reduced motion: the board's camera cuts instead of gliding, and a page jumps instead of
 * scrolling smoothly. One query for the page's lifetime, which every reader shares.
 */
export const reducedMotion = computed(() => preference.value === 'reduce')
