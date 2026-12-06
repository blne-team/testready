import { inject, type InjectionKey } from 'vue'
import type { LectureSlide, MaterialReference, SlideVisual } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import type { BoardRecording } from '../useLearningCanvas'
import type { useSlideDecks } from '../canvas/slide-decks'

/**
 * The slide body's text size at the design size: the largest a sparse slide reads at (a slide with a visual leaves the
 * visual the room instead) and the smallest a full one steps down to. A reader narrower than `reflowBelow` reflows the
 * slide as a page instead of scaling it down.
 */
export const slideType = { maxBody: 38, maxBodyWithVisual: 30, minBody: 14, reflowBelow: 600 } as const

/**
 * Points or steps up to `shortText` characters in all give a visual beside them the larger share of the slide. A diagram
 * laid out across with `wideDiagramNodes` or more nodes is too wide to read beside text, so it goes below the text instead.
 */
export const slideShares = { shortText: 260, wideDiagramNodes: 4 } as const

/** Whether a slide's visual goes below its text rather than beside it. */
export const visualBelow = (visual: SlideVisual | null) =>
  visual?.kind === 'diagram' && visual.direction === 'across' && visual.nodes.length >= slideShares.wideDiagramNodes

export interface SlideMedia {
  image: (id: string) => string
  document: (ref: Pick<MaterialReference, 'materialId' | 'revision'>) => string
  sourceLabel: (ref: MaterialReference) => string | undefined
  recording?: BoardRecording
}

export const slideContext: InjectionKey<{
  media: () => SlideMedia
  acquire: ReturnType<typeof useSlideDecks>
  focus: (element: string) => 'hidden' | 'active' | undefined
  playMedia: () => void
}> = Symbol('lecture slide')

export const useSlideContext = () => inject(slideContext)!

export type Layout<Name extends LectureSlide['layout']> = Extract<LectureSlide, { layout: Name }>

/** The label of each callout tone, shown on the slide and in the editor. */
export const calloutLabels: Record<NonNullable<Layout<'concept'>['callout']>['tone'], MessageKey> = {
  rule: 'deckCalloutRule', mistake: 'deckCalloutMistake', tip: 'deckCalloutTip',
}
