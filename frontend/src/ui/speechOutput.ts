/**
 * The page's one speech output: a lecture's narration, a taught page's and a tutor reply read aloud all play through it,
 * one at a time. A player claims it while it plays, with or without sound (a lesson step shown for its reading time
 * holds it too), and plays its clips in the one audio element; claiming it stops the player that held it, and the
 * microphone silences whichever plays.
 */

export interface SpeechClaim {
  /**
   * Plays `source` (a clip's address, or the object URL of a clip just synthesized) at `rate`, while this claim holds the
   * output: `ended` when it has been said, `failed` when it cannot play or breaks off. A play interrupted by the next one,
   * or by a release, is neither.
   */
  play(source: string, rate: number, handlers: { ended: () => void; failed: () => void }): void
  setRate(rate: number): void
  /** Stops this claim's sound and gives the output up. */
  release(): void
}

let element: HTMLAudioElement | undefined
let holder: { stopped: () => void } | undefined

const audio = () => element ??= new Audio()

function quiet() {
  const player = audio()
  player.onended = null
  player.onerror = null
  player.pause()
  player.removeAttribute('src')
}

/** Takes the output for a player, stopping the one that held it; `stopped` is called when another takes it or it is silenced. */
export function claimSpeech(stopped: () => void): SpeechClaim {
  const claim = { stopped }
  const previous = holder
  holder = claim
  if (previous) {
    quiet()
    previous.stopped()
  }
  const holds = () => holder === claim
  return {
    play(source, rate, { ended, failed }) {
      if (!holds()) return
      const player = audio()
      player.src = source
      player.playbackRate = rate
      player.onended = () => { if (holds()) ended() }
      player.onerror = () => { if (holds()) failed() }
      player.play().catch((error: unknown) => {
        if (holds() && !(error instanceof DOMException && error.name === 'AbortError')) failed()
      })
    },
    setRate(rate) {
      if (holds()) audio().playbackRate = rate
    },
    release() {
      if (!holds()) return
      holder = undefined
      quiet()
    },
  }
}

/** Stops whatever plays, as the microphone opens. */
export function silenceSpeech() {
  const previous = holder
  holder = undefined
  if (!previous) return
  quiet()
  previous.stopped()
}
