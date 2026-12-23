import type { Component } from 'vue'
import type { MaterialView } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import PagedOriginal from './PagedOriginal.vue'
import PlayedOriginal from './PlayedOriginal.vue'

/** How originals of one view are shown: what draws them, and how a place in one is named. */
interface OriginalView {
  /** Draws the original from `OriginalProps` (`originalProps.ts`); without it the material shows its sections' text alone. */
  component?: Component
  position: TextKey
  caption: TextKey
}

/**
 * The one registry of how a material's original is drawn, which the board's document viewer and the material's own page
 * share. A format names its view in the shared formats (`materialFormats`); a new way to draw one is a component and an entry here.
 */
export const originalViews: Record<MaterialView, OriginalView> = {
  pdf: { component: PagedOriginal, position: 'boardPagePosition', caption: 'boardDocumentCaption' },
  slides: { component: PagedOriginal, position: 'boardSlidePosition', caption: 'boardSlideCaption' },
  audio: { component: PlayedOriginal, position: 'boardSectionPosition', caption: 'boardSectionCaption' },
  video: { component: PlayedOriginal, position: 'boardSectionPosition', caption: 'boardSectionCaption' },
  text: { position: 'boardSectionPosition', caption: 'boardSectionCaption' },
}
