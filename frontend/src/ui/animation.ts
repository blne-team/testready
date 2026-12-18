import { lottieMediaType, readAnimation } from '@testready/shared'

/** A file a lesson cannot play as an animation: not Lottie JSON, or one that would load an image or a font from elsewhere. */
export class StoredAnimationError extends Error {
  constructor() {
    super('The animation cannot be played in a lesson.')
  }
}

/** Whether `file` is offered as an animation: Lottie JSON, by its type or its name. */
export const isAnimationFile = (file: File) => file.type === lottieMediaType || /\.json$/i.test(file.name)

/**
 * A Lottie animation the person chose, as a lesson stores it: its JSON once read and found an animation a lesson plays
 * (`readAnimation`), with the media type the Worker stores it under. Throws `StoredAnimationError` when it is not.
 */
export async function storedAnimation(file: Blob): Promise<Blob> {
  const text = await file.text()
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new StoredAnimationError()
  }
  if (!readAnimation(data)) throw new StoredAnimationError()
  return new Blob([text], { type: lottieMediaType })
}
