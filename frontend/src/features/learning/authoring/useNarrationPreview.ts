import { computed, watch, type Ref } from 'vue'
import type { LectureDeck, LectureNarration } from '@testready/shared'
import { useLecturePresentation } from '../useLecturePresentation'

/**
 * The narration an author can listen to while editing the deck: the prepared clips of the slides whose narration still
 * reads as when it was prepared. The player plays the selected slide's narration and stops when that slide or its
 * clips change.
 */
export function useNarrationPreview(lectureId: string, deck: Ref<LectureDeck>, saved: {
  deck: Ref<LectureDeck | null>; narration: Ref<LectureNarration | null>
}, selected: Ref<string | undefined>) {
  const narration = computed(() => {
    const prepared = saved.narration.value
    if (!prepared) return null
    const savedBeats = new Map(saved.deck.value?.slides.map(slide => [slide.id, slide.narration]))
    return Object.fromEntries(deck.value.slides.flatMap(({ id, narration }) => {
      const clips = prepared[id]
      const beats = savedBeats.get(id)
      return clips && beats && beats.length === narration.length && beats.every(({ say }, index) => narration[index]?.say === say)
        ? [[id, clips]] : []
    }))
  })
  const slide = computed(() => deck.value.slides.find(entry => entry.id === selected.value))
  const preview = useLecturePresentation(computed(() => slide.value ? [slide.value] : []), narration, lectureId)
  watch([slide, () => narration.value?.[selected.value ?? '']], preview.exit, { deep: true })
  return { narration, preview }
}
