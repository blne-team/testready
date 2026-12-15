import { computed, inject, provide, ref, shallowRef, type InjectionKey } from 'vue'
import equal from 'fast-deep-equal'
import type { RouteLocationRaw } from 'vue-router'
import type { CitationSource, CitedSection } from '@testready/shared'
import { hostedRequest } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'

/** The section a citation names, after the Worker rechecks that the learner may still read it where it was cited. */
async function citedSection(source: CitationSource, signal: AbortSignal) {
  return (await hostedRequest<{ section: CitedSection }>('/tools/citations', signal, 'POST', source)).section
}

/**
 * The full material in Learning's reader at the cited section, for a citation opened in a learning: from its tutor, a
 * lesson or a board. Search and Practice have no reader page.
 */
function readerRoute({ place, materialId, revision, sectionId }: CitationSource): RouteLocationRaw | null {
  if (place.kind === 'search' || place.kind === 'practice') return null
  return { name: 'learning-material', params: { learningId: place.learningId, materialId, revision: String(revision), sectionId } }
}

/** A citation the sheet opens: its section and place, and the number a tutor reply gives it. */
interface OpenedCitation {
  source: CitationSource
  number?: number
}

function createCitationSheet() {
  const shown = ref(false)
  /** The citation last opened; it stays while the sheet closes, so its content leaves with it. */
  const citation = shallowRef<OpenedCitation | null>(null)
  const section = shallowRef<CitedSection | null>(null)
  const { busy, message, run, cancel } = useRequestTask()
  const reader = computed(() => citation.value && section.value ? readerRoute(citation.value.source) : null)

  function load() {
    const opened = citation.value
    if (!opened) return
    cancel()
    section.value = null
    void run(async signal => { section.value = await citedSection(opened.source, signal) }, 'citationUnavailable')
  }

  /** Opens a citation; the section the sheet already holds opens again without asking the Worker. */
  function open(next: OpenedCitation) {
    const loaded = section.value && citation.value && equal(citation.value.source, next.source)
    citation.value = next
    shown.value = true
    if (!loaded) load()
  }

  function close() {
    cancel()
    shown.value = false
  }

  return { shown, citation, section, busy, message, reader, open, close, retry: load }
}

type CitationSheet = ReturnType<typeof createCitationSheet>
const citationSheetKey: InjectionKey<CitationSheet> = Symbol('citation sheet')

function injected() {
  const sheet = inject(citationSheetKey, null)
  if (!sheet) throw new Error('A citation sheet is used outside a component that called provideCitationSheet()')
  return sheet
}

/**
 * Gives the components inside the caller one citation sheet: call it in the page that holds the tutor conversation and the
 * board, and mount `<CitationSheet />` there once.
 */
export function provideCitationSheet() {
  provide(citationSheetKey, createCitationSheet())
}

/** Opens a citation (a tutor reply's, or a board object's) in the sheet provided by an ancestor (`provideCitationSheet`). */
export function useCitationSheet() {
  return { open: injected().open }
}

/** The provided sheet's state, for `CitationSheet.vue`. */
export const useCitationSheetState = injected
