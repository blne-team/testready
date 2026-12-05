import { ref, watch, type Ref } from 'vue'

/** Keeps a requested position until the recording has metadata. */
export function useMediaSeek(player: Ref<HTMLMediaElement | undefined>, source: () => string, loadOnSeek = false) {
  const ready = ref(false)
  const failed = ref(false)
  let pending: number | undefined

  watch(source, () => {
    ready.value = false
    failed.value = false
    pending = undefined
  }, { flush: 'sync' })

  function seek(timeMs: number, focus = false) {
    const media = player.value
    if (!media || failed.value) return
    if (ready.value) media.currentTime = Math.max(0, Math.min(timeMs / 1000, media.duration))
    else {
      const loading = pending !== undefined
      pending = timeMs
      if (loadOnSeek && !loading) media.load()
    }
    if (focus) media.focus({ preventScroll: true })
  }

  function metadata() {
    ready.value = true
    failed.value = false
    if (pending === undefined) return
    const time = pending
    pending = undefined
    seek(time)
  }

  function playbackError() {
    failed.value = true
    ready.value = false
    pending = undefined
  }

  function moment(fallback = 0) {
    return pending ?? (ready.value && player.value ? Math.round(player.value.currentTime * 1000) : fallback)
  }

  return { ready, failed, seek, metadata, playbackError, moment }
}
