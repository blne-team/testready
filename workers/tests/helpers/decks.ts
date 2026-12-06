import { newId, type LectureDeck, type LectureSlide } from '@testready/shared'

export const spoken = 'First identify the two quantities in the example. Read their units before you calculate, and check the result against the value you predicted at the start.'

export const slideFields = (title = 'Read the units') => ({
  id: newId(), title, narration: [{ say: spoken, focus: 'title' }], sources: [],
})

export function simpleDeck(...additional: LectureSlide[]): LectureDeck {
  return {
    slides: [
      { ...slideFields('The winding method'), layout: 'title', subtitle: '', objectives: ['Explain the method.'] },
      { ...slideFields(), layout: 'concept', points: ['Compare the quantities.'], visual: null, callout: null },
      { ...slideFields('Check your estimate'), layout: 'concept', points: ['Predict a range.'], visual: null, callout: null },
      ...additional,
      { ...slideFields('What to remember'), layout: 'summary', points: ['Check the units.'] },
    ],
  }
}

export const labelledDeck = () => ({
  slides: simpleDeck().slides.map(({ id: _id, ...slide }) => ({ ...slide, sources: [] as string[] })),
})
