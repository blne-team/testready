import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import type { LectureNarration, LectureSlide } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { lectureNarrationClip } from './api'

const timing = { charsPerSecond: 16, captionChars: 125 }
/** A clip fetched ahead of its beat; `ready` settles once its bytes are in `url` or the fetch failed. */
type BufferedClip = { controller: AbortController; ready: Promise<void>; url?: string }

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

export const presentationRates = [0.75, 1, 1.25, 1.5, 1.75] as const
const rate = ref<number>(1)

export function useLecturePresentation(
  slides: Ref<LectureSlide[]>, narration: Ref<LectureNarration | null>, lectureId: string, answered?: (id: string) => boolean,
) {
  const i18n = useI18nStore()
  const index = ref(0)
  const slide = computed(() => slides.value[index.value])
  const active = ref(false)
  const captions = ref(true)
  const caption = ref('')
  const playing = ref(false)
  const loading = ref(false)
  const failed = ref(false)
  const waiting = ref(false)
  const beat = ref<number>()
  const visibleBeat = computed(() => active.value ? beat.value : undefined)
  const blockNext = computed(() => active.value && !!answered && slide.value?.layout === 'quiz' && !answered(slide.value.id))

  let beatIndex = 0
  let finished = false
  let elapsed = 0
  let lastTick = 0
  let animation = 0
  let player: HTMLAudioElement | undefined
  let playingClip: string | undefined
  /** The clip the media element's source holds. */
  let loadedClip: string | undefined
  let listeners: AbortController | undefined
  const clips = new Map<string, BufferedClip>()

  function clearSource() {
    loadedClip = undefined
    if (!player?.hasAttribute('src')) return
    player.removeAttribute('src')
    player.load()
  }

  function releaseClips(keep: Set<string | undefined>) {
    for (const [id, entry] of clips) {
      if (keep.has(id)) continue
      entry.controller.abort()
      if (entry.url) URL.revokeObjectURL(entry.url)
      clips.delete(id)
    }
  }

  function clipAt(slide: LectureSlide | undefined, position: number) {
    return slide && narration.value?.[slide.id]?.[position]
  }

  function bufferAhead(current: string | undefined) {
    const upcoming = [clipAt(slide.value, beatIndex + 1), clipAt(slides.value[index.value + 1], 0)]
    releaseClips(new Set([current, ...upcoming]))
    for (const id of upcoming) {
      if (!id || id === current || clips.has(id)) continue
      const controller = new AbortController()
      const entry: BufferedClip = { controller, ready: Promise.resolve() }
      clips.set(id, entry)
      entry.ready = fetch(lectureNarrationClip(lectureId, id), { signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error('Clip preload failed')
        const blob = await response.blob()
        if (!controller.signal.aborted) entry.url = URL.createObjectURL(blob)
      }).catch(() => {
        if (clips.get(id) === entry) clips.delete(id)
      })
    }
  }

  function pause() {
    if (playing.value && !playingClip) elapsed += (performance.now() - lastTick) * rate.value / 1000
    playing.value = false
    loading.value = false
    listeners?.abort()
    listeners = undefined
    player?.pause()
    cancelAnimationFrame(animation)
  }

  function reset() {
    playingClip = undefined
    beatIndex = 0
    elapsed = 0
    finished = false
    failed.value = false
    waiting.value = false
    beat.value = undefined
    caption.value = ''
  }

  function advance() {
    if (blockNext.value) return
    if (index.value + 1 < slides.value.length) enter(index.value + 1, true)
    else waiting.value = false
  }

  function finishSlide() {
    pause()
    finished = true
    beat.value = undefined
    caption.value = ''
    if (blockNext.value) waiting.value = true
    else advance()
  }

  function finishBeat() {
    pause()
    playingClip = undefined
    elapsed = 0
    beatIndex++
    if (beatIndex >= (slide.value?.narration.length ?? 0)) finishSlide()
    else {
      playing.value = true
      startBeat()
    }
  }

  function startBeat() {
    const current = slide.value?.narration[beatIndex]
    if (!current) { finishSlide(); return }

    const previous = playingClip
    const clip = playingClip = clipAt(slide.value, beatIndex)
    const media = clip ? (player ??= new Audio()) : undefined
    let totalChars = 0
    const lines = splitCaptions(current.say, i18n.contentLocale).map(text => {
      totalChars += text.length
      return { text, end: totalChars }
    })
    const readingDuration = Math.max(1, current.say.length) / timing.charsPerSecond

    function sample() {
      const duration = media?.duration ?? readingDuration
      const position = media?.currentTime ?? elapsed
      const offset = Number.isFinite(duration) && duration > 0 ? totalChars * position / duration : 0
      caption.value = (lines.find(line => line.end > offset) ?? lines.at(-1))?.text ?? ''
    }

    function tick(now: number) {
      if (!media) elapsed += (now - lastTick) * rate.value / 1000
      lastTick = now
      sample()
      if (!media && elapsed >= readingDuration) finishBeat()
      else animation = requestAnimationFrame(tick)
    }

    function begin() {
      loading.value = false
      beat.value = beatIndex
      sample()
      lastTick = performance.now()
      cancelAnimationFrame(animation)
      animation = requestAnimationFrame(tick)
    }

    if (!media || !clip) {
      clearSource()
      bufferAhead(clip)
      begin()
      return
    }
    const resume = clip === previous && clip === loadedClip && !media.error
    if (resume && media.ended) { finishBeat(); return }
    bufferAhead(clip)
    loading.value = true
    const controller = listeners = new AbortController()
    const options = { signal: controller.signal }
    function fail() {
      if (options.signal.aborted) return
      pause()
      failed.value = true
    }
    media.addEventListener('playing', begin, options)
    media.addEventListener('waiting', () => { loading.value = true }, options)
    media.addEventListener('ended', finishBeat, options)
    media.addEventListener('error', fail, options)

    // Reuse the media element across clips to keep the browser's playback permission. A clip fetched ahead plays from
    // its bytes, once they arrive, so each clip is requested once; a clip not fetched ahead streams.
    const start = () => {
      if (!resume) {
        if (clip !== loadedClip || media.error) media.src = clips.get(clip)?.url ?? lectureNarrationClip(lectureId, clip)
        else media.currentTime = 0
        loadedClip = clip
      }
      media.preservesPitch = true
      media.playbackRate = rate.value
      void media.play().catch(fail)
    }
    const buffering = resume ? undefined : clips.get(clip)
    if (buffering && !buffering.url) void buffering.ready.then(() => { if (!options.signal.aborted) start() })
    else start()
  }

  function play() {
    if (!slide.value || playing.value || waiting.value) return
    if (!active.value || finished) reset()
    active.value = true
    failed.value = false
    playing.value = true
    startBeat()
  }

  function enter(next: number, autoplay = playing.value) {
    if (!slides.value[next] || (next > index.value && blockNext.value)) return
    pause()
    index.value = next
    reset()
    if (autoplay) play()
  }

  function replay() {
    enter(index.value, true)
  }

  function exit() {
    pause()
    clearSource()
    releaseClips(new Set())
    player = undefined
    reset()
    active.value = false
  }

  watch(rate, (speed, previous) => {
    if (playingClip && player) player.playbackRate = speed
    else if (playing.value) {
      const now = performance.now()
      elapsed += (now - lastTick) * previous / 1000
      lastTick = now
    }
  }, { flush: 'sync' })
  onUnmounted(exit)
  return { index, slide, active, playing, loading, failed, rate, caption, captions, visibleBeat, waiting, blockNext, enter, play, pause, advance, replay, exit }
}
