import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { lessonPlaybackPace, type LessonPlayStep } from '@testready/shared'
import { claimSpeech } from '@/ui/speechOutput'

type Sources = readonly string[] | undefined
/** Prepared narration, speech fetched on demand, or reading time when there is no recording. */
export type StepAudio = (step: LessonPlayStep['step'], signal: AbortSignal) => Sources | Promise<Sources>
type Cursor = { clip: number; seconds: number; progress: number }

/**
 * One clock per player. Only a step that times what it shows or moves samples the clock on animation frames, and only while `animated`
 * (the learner's device shows motion; otherwise the lesson shows each step's settled pose).
 */
export function useStepClock(audio: StepAudio, rate: Ref<number>, events: {
  interrupted: () => void; failed: () => void; ended: () => void
}, animated: () => boolean = () => true) {
  const progress = ref(1)
  let saved: Cursor | undefined
  let active: { stop: () => Cursor; changeRate: () => void } | undefined

  function reset() {
    active?.stop()
    saved = undefined
    progress.value = 1
  }

  function pause() {
    if (active) saved = active.stop()
  }

  function start(step: LessonPlayStep['step'], resume: boolean) {
    const cursor = resume && saved ? saved : { clip: 0, seconds: 0, progress: 0 }
    reset()
    progress.value = cursor.progress
    const controller = new AbortController()
    const claim = claimSpeech(events.interrupted)
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame: number | undefined
    let sample = () => cursor
    let changeRate = () => claim.setRate(rate.value)

    active = {
      stop() {
        const position = sample()
        progress.value = position.progress
        active = undefined
        controller.abort()
        clearTimeout(timer)
        if (frame !== undefined) cancelAnimationFrame(frame)
        claim.release()
        return position
      },
      changeRate: () => changeRate(),
    }

    function finish() {
      reset()
      events.ended()
    }
    function fail() {
      if (controller.signal.aborted) return
      pause()
      events.failed()
    }
    function tick() {
      progress.value = sample().progress
      frame = requestAnimationFrame(tick)
    }
    function read() {
      const words = step.say.split(/\s+/).filter(Boolean).length
      const duration = Math.max(lessonPlaybackPace.minStepMs, words * lessonPlaybackPace.msPerWord)
      // Integrate elapsed time at the previous rate before starting the next interval.
      changeRate = () => {
        clearTimeout(timer)
        const initial = sample().progress
        const started = performance.now()
        const span = duration / rate.value
        sample = () => ({ clip: 0, seconds: 0, progress: Math.min(1, initial + (performance.now() - started) / span) })
        timer = setTimeout(finish, (1 - initial) * span)
      }
      changeRate()
    }
    function begin(sources: Sources) {
      if (controller.signal.aborted) return
      if (!sources?.length) read()
      else {
        const speak = (clip: number, offset = 0) => {
          const count = sources.length
          sample = () => {
            const { seconds, duration } = claim.position()
            const fraction = Number.isFinite(duration) && duration > 0 ? Math.min(1, seconds / duration)
              : clip === cursor.clip ? cursor.progress * count - clip : 0
            return { clip, seconds, progress: (clip + fraction) / count }
          }
          claim.play(sources[clip]!, rate.value, {
            ended: () => clip + 1 < count ? speak(clip + 1) : finish(),
            failed: fail,
          }, offset)
        }
        if (cursor.clip < sources.length) speak(cursor.clip, cursor.seconds)
        else speak(0)
      }
      if ((step.cues?.length || step.ops.some(op => op.at) || step.focus?.some(point => point.at)) && animated()) tick()
    }
    const sources = audio(step, controller.signal)
    if (sources instanceof Promise) sources.then(begin, fail)
    else begin(sources)
  }

  watch(rate, () => active?.changeRate(), { flush: 'sync' })
  onScopeDispose(reset)
  return { progress, start, reset, pause, paused: () => !!saved }
}
