import type { BoardItem } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** What the learner calls each kind of item on their board. */
export const itemLabels: Record<BoardItem['kind'], TextKey> = {
  note: 'boardNote', text: 'boardText', label: 'boardText', rectangle: 'boardRectangle', ellipse: 'boardEllipse',
  arrow: 'boardArrow', line: 'boardLine', stroke: 'boardPen', image: 'boardImage', document: 'boardDocument', plot: 'boardPlot',
  lesson: 'boardTaughtPage',
}

/** An item's kind as the learner calls it; a highlighter stroke is the highlighter's. */
export const itemLabel = (item: BoardItem): TextKey => item.kind === 'stroke' && item.highlighter ? 'boardHighlighter' : itemLabels[item.kind]
