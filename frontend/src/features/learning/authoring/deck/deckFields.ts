import { inject, type InjectionKey } from 'vue'
import { deckLimits, newId, type LectureSlide, type SlideFocusName, type SlideLayout, type SlideVisual } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'

export const layoutLabels: Record<SlideLayout, MessageKey> = {
  title: 'deckLayoutTitle', concept: 'deckLayoutConcept', formula: 'deckLayoutFormula', example: 'deckLayoutExample',
  compare: 'deckLayoutCompare', table: 'deckLayoutTable', visual: 'deckLayoutVisual', quiz: 'deckLayoutQuiz', summary: 'deckLayoutSummary',
}
export const layouts = Object.keys(layoutLabels) as SlideLayout[]

export const visualLabels: Record<SlideVisual['kind'], MessageKey> = {
  diagram: 'deckVisualDiagram', formula: 'deckVisualFormula', image: 'deckVisualImage', page: 'deckVisualPage', clip: 'deckVisualClip',
}

export function makeSlide(layout: SlideLayout): LectureSlide {
  const common = { id: newId(), title: '', narration: [{ say: '', focus: null }], sources: [] }
  switch (layout) {
    case 'title': return { ...common, layout, subtitle: '', objectives: [''] }
    case 'concept': return { ...common, layout, points: [''], visual: null, callout: null }
    case 'formula': return { ...common, layout, tex: '', legend: [{ symbol: '', meaning: '' }], note: '' }
    case 'example': return { ...common, layout, problem: '', steps: ['', ''], check: '', visual: null }
    case 'compare': return { ...common, layout, columns: [{ heading: '', points: [''] }, { heading: '', points: [''] }] }
    case 'table': return { ...common, layout, header: ['', ''], rows: [['', '']], note: '' }
    case 'visual': return { ...common, layout, visual: makeVisual('diagram'), caption: '' }
    case 'quiz': return { ...common, layout, question: { slug: '', id: '', version: 1 } }
    case 'summary': return { ...common, layout, points: [''] }
  }
}

export function makeVisual(kind: SlideVisual['kind']): SlideVisual {
  switch (kind) {
    case 'diagram': return { kind, direction: 'across', nodes: [diagramNode('A'), diagramNode('B')], edges: [{ from: 'A', to: 'B', label: '' }] }
    case 'formula': return { kind, tex: '' }
    case 'image': return { kind, media: '', alt: '' }
    case 'page': return { kind, materialId: '', revision: 1, page: 1 }
    case 'clip': return { kind, startMs: 0 }
  }
}

const diagramNode = (id: string) => ({ id, label: '', shape: 'box' as const })
/** A new node takes the first free letter; a diagram has fewer nodes than letters until it is full. */
const nodeIds = Array.from({ length: deckLimits.diagramNodes }, (_, index) => String.fromCharCode('A'.charCodeAt(0) + index))
export function addDiagramNode(visual: Extract<SlideVisual, { kind: 'diagram' }>) {
  const ids = new Set(visual.nodes.map(node => node.id))
  const id = nodeIds.find(candidate => !ids.has(candidate))
  if (id) visual.nodes.push(diagramNode(id))
}

const focusLabels: Record<SlideFocusName, MessageKey> = {
  title: 'deckSlideTitle', subtitle: 'deckSubtitle', objective: 'deckObjective', point: 'deckPoint',
  visual: 'deckVisual', callout: 'deckCallout', problem: 'deckProblem', check: 'deckCheck', note: 'deckNote',
  caption: 'deckCaption', formula: 'deckVisualFormula', step: 'deckStep', legend: 'deckLegend', column: 'deckColumn', row: 'deckRow',
}
export function focusLabel(focus: string, t: (key: MessageKey, values?: Record<string, string | number>) => string) {
  const [field, index] = focus.split(':')
  const label = t(focusLabels[field as SlideFocusName])
  return index === undefined ? label : t('deckNumbered', { label, n: Number(index) + 1 })
}

type Issues = (path: string) => readonly string[]
export const deckIssues: InjectionKey<Issues> = Symbol('deck validation')
export const useDeckIssues = () => inject(deckIssues, () => [])

export function removeFocus(slide: LectureSlide, field: string, removed: number) {
  for (const beat of slide.narration) {
    const [name, index] = beat.focus?.split(':') ?? []
    if (name !== field || index === undefined) continue
    if (Number(index) === removed) beat.focus = null
    else if (Number(index) > removed) beat.focus = `${name}:${Number(index) - 1}`
  }
}
