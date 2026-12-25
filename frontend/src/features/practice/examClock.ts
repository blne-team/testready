import { computed, onMounted, ref, watch } from 'vue'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { examClockWarnings, secondMs } from '@testready/shared'

/** How often the exam clock reads the time: a few times a second, so its seconds turn over on time. */
const clockTickMs = secondMs / 4

export type ClockLevel = 'normal' | 'low' | 'urgent' | 'over'

/** How far the device's clock may run ahead of the page's before the device must have slept, or its clock was set. */
const sleptMs = 2 * secondMs

/**
 * The time an exam has left, counted from what the Worker said was left when it answered and never from the device's own
 * clock. `level` says how urgent it is, and `ask` is called when the Worker has to say again: when the time runs out, and
 * when the device slept, during which some browsers stop the page's clock.
 */
export function useExamClock(ask: () => void) {
  const now = ref(performance.now())
  const deadline = ref<number | null>(null)
  /** By how much the device's clock is ahead of the page's, which stays the same while both run. */
  const ahead = () => Date.now() - performance.now()
  let apart = ahead()
  function tick() {
    const slept = ahead() - apart
    apart += slept
    now.value = performance.now()
    if (deadline.value === null || slept < sleptMs) return
    // As much is gone as far as the device can tell, until the Worker says.
    deadline.value -= slept
    if (remaining.value) ask()
  }
  const { pause, resume } = useIntervalFn(tick, clockTickMs, { immediate: false })
  useEventListener(document, 'visibilitychange', tick)
  onMounted(tick)

  const remaining = computed(() => deadline.value === null ? null : Math.max(0, deadline.value - now.value))
  const level = computed<ClockLevel>(() => remaining.value === null || remaining.value >= examClockWarnings.lowMs ? 'normal'
    : remaining.value === 0 ? 'over' : remaining.value < examClockWarnings.urgentMs ? 'urgent' : 'low')
  watch(level, value => {
    if (value !== 'over') return
    pause()
    ask()
  })

  /** Counts down from `left` milliseconds, as said at `at`; null stops the clock. */
  function set(left: number | null, at = performance.now()) {
    deadline.value = left === null ? null : at + left
    apart = ahead()
    now.value = performance.now()
    if (left) resume()
    else pause()
  }

  return { remaining, level, set }
}
