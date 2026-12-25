import { courseLimits, type LecturePicture, type LecturePictures } from '@testready/shared'
import { withQuery } from '@/app/requests/http'
import { orgRead } from '@/app/access/organization'

interface Asked { promise: Promise<LecturePicture | null>; resolve: (picture: LecturePicture | null) => void; reject: (error: unknown) => void }
function newlyAsked() {
  const asked = {} as Asked
  asked.promise = new Promise((resolve, reject) => { Object.assign(asked, { resolve, reject }) })
  return asked
}
/** Who waits for the picture of each lecture asked for and not read yet. */
const waiting = new Map<string, Asked>()
let reading = false

/**
 * A lecture's picture, null when it does not open or has none. A page pictures many, each as it comes near the window: those
 * asked for in one turn, or while others are read, are read together.
 */
export function lecturePicture(lecture: string): Promise<LecturePicture | null> {
  const asked = waiting.get(lecture) ?? newlyAsked()
  waiting.set(lecture, asked)
  if (!reading) void readWaiting()
  return asked.promise
}

async function readWaiting() {
  reading = true
  // Every board that came near the window at once has asked by the next turn.
  await new Promise(done => { setTimeout(done) })
  while (waiting.size) {
    const batch = [...waiting].slice(0, courseLimits.page)
    try {
      const { items, rest } = await orgRead<LecturePictures>(withQuery('/lecture-pictures', { of: batch.map(([lecture]) => lecture).join() }), new AbortController().signal)
      for (const [lecture, asked] of batch) {
        // One answer holds only so much; the rest are asked for again.
        if (rest.includes(lecture)) continue
        waiting.delete(lecture)
        asked.resolve(items.find(picture => picture.lecture === lecture) ?? null)
      }
    } catch (error) {
      for (const [lecture, asked] of batch) {
        waiting.delete(lecture)
        asked.reject(error)
      }
    }
  }
  reading = false
}
