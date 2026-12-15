/**
 * How the transcript scrolls, in pixels: how far from its end the learner has scrolled before it offers a jump to the
 * latest message, and the space it keeps above a new reply it scrolls to.
 */
export const transcriptScroll = { awayPx: 48, replyMarginPx: 16 } as const

/** A transcript laid out in board units moves the camera instead of a scroll container. */
export interface TranscriptCamera {
  latest(explicit: boolean): void
  prepend(height: number): void
}
