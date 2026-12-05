import { computed, onUnmounted, ref, type Ref } from 'vue'
import { speechLimits, type CanvasItem } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import { canReadAloud, createSpeechPlayback, requestSpeech } from '@/tutor/speech'
import { lectureSteps } from '@testready/shared'

const timing = { charsPerSecond: 16, minStepMs: 4200, minCueMs: 1150, speechTimeoutMs: 15_000, captionChars: 125 }

function splitCaptions(text: string, locale: string) {
  const sentences = new Intl.Segmenter(locale, { granularity: 'sentence' })
  const words = new Intl.Segmenter(locale, { granularity: 'word' })
  return Array.from(sentences.segment(text)).flatMap(({ segment }) => {
    if (segment.length <= timing.captionChars) return [segment.trim()]
    const lines: string[] = []
    let line = ''
    for (const { segment: word } of words.segment(segment)) {
      if (line && line.length + word.length > timing.captionChars) {
        lines.push(line.trim())
        line = ''
      }
      line += word
    }
    if (line.trim()) lines.push(line.trim())
    return lines
  }).filter(Boolean)
}

export function useLecturePresentation(base: Ref<CanvasItem[]>, quizAvailable: (id: string) => boolean, openQuiz: (id: string) => void) {
  const i18n = useI18nStore()
  const session = useHostedSession()
  const steps = computed(() => lectureSteps(base.value))
  const index = ref(-1)
  const step = computed(() => steps.value[index.value])
  const visited = ref(new Set<string>())
  const captions = ref(true)
  const caption = ref('')
  const playing = ref(false)
  const loadingSpeech = ref(false)
  const gate = ref<string>()
  const revealed = ref(0)
  const visible = computed(() => step.value?.items.filter(item => item.cue === undefined ||
    step.value!.cues.indexOf(item.cue) < revealed.value) ?? [])
  let passed = new Set<string>()
  let elapsed = 0
  let finished = false
  let lastTick = 0
  let animation = 0
  let triedSpeech = false
  let speechRequest: AbortController | undefined
  let playback: ReturnType<typeof createSpeechPlayback> | undefined
  let narration: AudioBuffer | undefined
  let duration = 0
  let captionStops: { text: string; end: number }[] = []
  let captionLength = 0

  function pause() {
    if (playing.value && !loadingSpeech.value && narration && playback) elapsed = Math.max(elapsed, playback.position() * 1000)
    playing.value = false
    playback?.pause()
    cancelAnimationFrame(animation)
  }

  function releaseSpeech() {
    speechRequest?.abort()
    speechRequest = undefined
    playback?.pause()
    narration = undefined
    loadingSpeech.value = false
  }

  function checkQuiz() {
    const quiz = visible.value.find(item => item.kind === 'quiz' && quizAvailable(item.id) && !passed.has(item.id))
    if (!quiz) return false
    gate.value = quiz.id
    pause()
    openQuiz(quiz.id)
    return true
  }

  function tick(now: number) {
    if (!playing.value || !step.value) return
    elapsed = narration && playback ? Math.max(elapsed, playback.position() * 1000) : elapsed + now - lastTick
    lastTick = now
    const captionPosition = Math.min(captionLength, elapsed * captionLength / duration)
    caption.value = captionStops.find(part => part.end >= captionPosition)?.text ?? ''
    // Advance one cue at a time so that quizzes still interrupt if the browser was in the background.
    if (revealed.value < step.value.cues.length &&
        elapsed >= duration * revealed.value / step.value.cues.length) {
      revealed.value++
      if (checkQuiz()) return
    }
    if (elapsed >= duration && revealed.value === step.value.cues.length) {
      if (index.value + 1 < steps.value.length) enter(index.value + 1, true)
      else { finished = true; pause() }
      return
    }
    animation = requestAnimationFrame(tick)
  }

  function run() {
    if (narration && playback && !playback.play(narration, elapsed / 1000, () => { elapsed = duration })) {
      // A browser may decline to activate audio. Keep the cue schedule on the reading clock.
      narration = undefined
    }
    cancelAnimationFrame(animation)
    lastTick = performance.now()
    animation = requestAnimationFrame(tick)
  }

  async function prepareSpeech(text: string) {
    const request = speechRequest = new AbortController()
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timing.speechTimeoutMs)])
    loadingSpeech.value = true
    try {
      const player = playback ??= createSpeechPlayback()
      const blob = await requestSpeech(text.slice(0, speechLimits.textChars), i18n.contentLocale, signal)
      signal.throwIfAborted()
      const buffer = await player.decode(blob)
      signal.throwIfAborted()
      narration = buffer
      duration = buffer.duration * 1000
    } catch {
      if (speechRequest !== request) return
      releaseSpeech()
    }
    loadingSpeech.value = false
    if (playing.value) run()
  }

  function play() {
    if (!step.value || playing.value) return
    if (gate.value) {
      openQuiz(gate.value)
      return
    }
    if (finished) {
      enter(index.value, true)
      return
    }
    if (checkQuiz()) return
    playing.value = true
    const text = step.value.frame.narration?.trim()
    if (text && !triedSpeech && canReadAloud(session.account)) {
      triedSpeech = true
      void prepareSpeech(text)
    } else if (!loadingSpeech.value) run()
  }

  function enter(next: number, autoplay = playing.value) {
    if (next < 0 || next >= steps.value.length) return
    pause()
    releaseSpeech()
    index.value = next
    revealed.value = 0
    elapsed = 0
    finished = false
    triedSpeech = false
    gate.value = undefined
    passed = new Set()
    const current = step.value!
    visited.value.add(current.frame.id)
    const text = current.frame.narration?.trim() ?? ''
    captionLength = 0
    captionStops = splitCaptions(text, i18n.contentLocale).map(text => ({ text, end: captionLength += text.length }))
    caption.value = captionStops[0]?.text ?? ''
    const readingLength = text.length || current.items.reduce((sum, item) => sum + item.text.length, 0)
    duration = Math.max(timing.minStepMs, readingLength * 1000 / timing.charsPerSecond, (current.cues.length + 1) * timing.minCueMs)
    if (!checkQuiz() && autoplay) play()
  }

  function passQuiz(id: string, showNext = true) {
    if (gate.value !== id) return
    passed.add(id)
    gate.value = undefined
    if (showNext) checkQuiz()
  }

  function exit() {
    pause()
    releaseSpeech()
    playback?.close()
    playback = undefined
    index.value = -1
    gate.value = undefined
  }

  onUnmounted(exit)
  return { steps, step, index, visited, caption, captions, playing, loadingSpeech, visible, gate, enter, pause, play, exit, passQuiz }
}
