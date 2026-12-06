import { onMounted, ref } from 'vue'
import { useEventListener, useIntervalFn } from '@vueuse/core'

export function useExamClock() {
  const now = ref(performance.now())
  const tick = () => { now.value = performance.now() }
  const { pause, resume } = useIntervalFn(tick, 250, { immediate: false })
  useEventListener(document, 'visibilitychange', tick)
  onMounted(tick)
  return { now, tick, pause, resume }
}

export function formatExamClock(milliseconds: number, number: (value: number, options?: Intl.NumberFormatOptions) => string) {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const pad = (value: number) => number(value, { minimumIntegerDigits: 2, useGrouping: false })
  return `${hours ? `${number(hours)}:` : ''}${pad(minutes)}:${pad(seconds % 60)}`
}
