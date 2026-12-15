import { onMounted, ref } from 'vue'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { hourMs, minuteMs, secondMs } from '@testready/shared'

/** How often the exam clock reads the time: a few times a second, so its seconds turn over on time. */
const clockTickMs = secondMs / 4

export function useExamClock() {
  const now = ref(performance.now())
  const tick = () => { now.value = performance.now() }
  const { pause, resume } = useIntervalFn(tick, clockTickMs, { immediate: false })
  useEventListener(document, 'visibilitychange', tick)
  onMounted(tick)
  return { now, tick, pause, resume }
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
