import { computed, onMounted, ref, watch } from 'vue'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { examClockWarnings, hourMs, minuteMs, secondMs } from '@testready/shared'

/** How often the exam clock reads the time: a few times a second, so its seconds turn over on time. */
const clockTickMs = secondMs / 4

export type ClockLevel = 'normal' | 'low' | 'urgent' | 'over'

/**
 * The time an exam has left, counted from what the Worker said was left when it answered and never from the device's own
 * clock. `level` says how urgent it is, and `onOver` is called when the time runs out.
 */
export function useExamClock(onOver: () => void) {
  const now = ref(performance.now())
  const deadline = ref<number | null>(null)
  const { pause, resume } = useIntervalFn(() => { now.value = performance.now() }, clockTickMs, { immediate: false })
  const tick = () => { now.value = performance.now() }
  useEventListener(document, 'visibilitychange', tick)
  onMounted(tick)

  const remaining = computed(() => deadline.value === null ? null : Math.max(0, deadline.value - now.value))
  const level = computed<ClockLevel>(() => remaining.value === null || remaining.value >= examClockWarnings.lowMs ? 'normal'
    : remaining.value === 0 ? 'over' : remaining.value < examClockWarnings.urgentMs ? 'urgent' : 'low')
  watch(level, value => {
    if (value !== 'over') return
    pause()
    onOver()
  })

  /** Counts down from `left` milliseconds, as said at `at`; null stops the clock. */
  function set(left: number | null, at = performance.now()) {
    deadline.value = left === null ? null : at + left
    tick()
    if (left) resume()
    else pause()
  }

  return { remaining, level, set }
}

/** A remaining or used time as a clock shows it, rounded up to the whole second: `h:mm:ss`, or `mm:ss` under an hour. */
export function formatExamClock(milliseconds: number, number: (value: number, options?: Intl.NumberFormatOptions) => string) {
  const time = Math.ceil(Math.max(0, milliseconds) / secondMs) * secondMs
  const hours = Math.floor(time / hourMs)
  const minutes = Math.floor((time % hourMs) / minuteMs)
  const seconds = (time % minuteMs) / secondMs
  const pad = (value: number) => number(value, { minimumIntegerDigits: 2, useGrouping: false })
  return `${hours ? `${number(hours)}:` : ''}${pad(minutes)}:${pad(seconds)}`
}
