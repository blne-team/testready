import { describe, expect, it } from 'vitest'
import { narrationLimits, speechParts } from '@testready/shared'
import { lessonClips, type NarrationVoice } from '../../src/learning/lectures/narration-clips'

const voice = { provider: 'fish-audio', model: 's1', voice: 'test-voice', voices: [] } as unknown as NarrationVoice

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

describe('a clip\'s name', () => {
  it('names the voice of the lesson\'s language and its pace, and the default voice for a language without one', async () => {
    const step = [{ id: 's1', say: '先算占用面积。' }]
    const setting = (voices: object[]) => ({ ...voice, voices }) as unknown as NarrationVoice
    const withMandarin = setting([{ language: 'zh', voice: 'mandarin-voice', speed: 1 }])
    const clip = async (setting: NarrationVoice, language: string) => (await lessonClips(setting, language, step))[0]!.parts[0]!.clip
    expect(await clip(withMandarin, 'zh-Hans')).not.toBe(await clip(voice, 'zh-Hans'))
    // A voice at its own pace keeps the name it had before paces.
    expect(await clip(withMandarin, 'zh-Hans')).toBe(await clip({ ...voice, voice: 'mandarin-voice' } as unknown as NarrationVoice, 'zh-Hans'))
    expect(await clip(setting([{ language: 'zh', voice: 'mandarin-voice', speed: 1.1 }]), 'zh-Hans')).not.toBe(await clip(withMandarin, 'zh-Hans'))
    expect(await clip(withMandarin, 'en')).toBe(await clip(voice, 'en'))
  })
})
