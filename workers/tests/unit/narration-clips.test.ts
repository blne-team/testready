import { describe, expect, it } from 'vitest'
import { narrationLimits, speechParts } from '@testready/shared'
import { lessonClips, type NarrationVoice } from '../../src/learning/narration-clips'

const voice = { provider: 'fish-audio', model: 's1', voice: 'test-voice' } as NarrationVoice

describe('a step\'s narration in clips', () => {
  it('is said in the speech parts of its text within a clip, each with its own clip, and a silent step in none', async () => {
    const text = Array.from({ length: 200 }, (_, index) => `Sentence ${index + 1} explains one more detail of the method.`).join(' ')
    const [step] = await lessonClips(voice, 'en', [{ id: 's1', say: text }])
    expect(step!.parts.map(part => part.say)).toEqual(speechParts(text, narrationLimits.clipChars))
    expect(step!.parts.length).toBeGreaterThan(1)
    expect(new Set(step!.parts.map(part => part.clip)).size).toBe(step!.parts.length)
    expect(await lessonClips(voice, 'en', [{ id: 's1', say: '' }])).toEqual([])
  })
})
