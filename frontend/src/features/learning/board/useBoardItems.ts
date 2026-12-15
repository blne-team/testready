import { computed, nextTick, ref, watch, type Ref } from 'vue'
import {
  boardLimits, boardObjectLimits, boardSizes, boardTextParts, newId, type BoardBox, type BoardColor, type BoardItem, type BoardProposal,
  type DocumentPageRef, type LearningMaterial,
} from '@testready/shared'
import type BoardStage from './BoardStage.vue'
import {
  boardLayout, defaultItemColors, describedItem, excerptSize, itemSizes, keyboardNudge, type BoardTool, type DocumentItem, type Excerpt, type ItemResize, type NoteAnchor,
} from './board-map'
import type { useBoardMaterials } from './board-materials'
import { notesAt } from './notesAt'
import { useBoardHistory } from './useBoardHistory'
import { useBoardSelection } from './useBoardSelection'
import type { useLearnerBoard } from './useLearnerBoard'
import { pageAt } from './viewerPage'

/** The items whose words the learner edits on the board: notes, text and labels. */
export type WordedItem = Extract<BoardItem, { kind: 'note' | 'text' | 'label' }>
export const isWorded = (item: BoardItem): item is WordedItem => item.kind === 'note' || item.kind === 'text' || item.kind === 'label'
/** What the learner adds from the toolbar, a document viewer, a note linked to one, or an image: an item without its id and box. */
type NewItem = BoardItem extends infer Item ? Item extends BoardItem ? Omit<Item, 'id' | 'box'> : never : never
/** The kinds the toolbar adds in their default size and colour. */
export type ToolKind = 'note' | 'text' | 'rectangle' | 'ellipse' | 'line' | 'arrow'

export interface BoardItemsOptions {
  learner: ReturnType<typeof useLearnerBoard>
  stage: Readonly<Ref<InstanceType<typeof BoardStage> | null | undefined>>
  /** The board's one selection: the learner's items and, on a lecture, the lesson's objects, by id. */
  selected: Ref<string[]>
  mode: Ref<BoardTool>
  readonly: () => boolean
  /** The tutor's drawing to preview on the board until the learner keeps or undoes it. */
  preview: () => BoardProposal | undefined
  /** The materials the board's viewers show, and the sections the board's learning (or lecture) cites, which the tutor may teach from. */
  materials: ReturnType<typeof useBoardMaterials>
  citedSections: () => readonly LearningMaterial[] | undefined
  canAskAboutPages: () => boolean
  pageAskBusy: () => boolean
}

const position = (value: number) => Math.max(-boardObjectLimits.coordinate, Math.min(value, boardObjectLimits.coordinate))
const origin = { x: boardLayout.margin, y: boardLayout.margin }

/**
 * The learner's items on a board and everything they do to them: select, add, edit words and colours, move, resize,
 * erase and remove, as changes they can undo; document viewers with the pages they show and the notes about those pages;
 * the tutor's proposed drawing shown over the items; and what goes to the tutor with a question.
 */
export function useBoardItems(options: BoardItemsOptions) {
  const { learner, stage, selected, mode } = options
  const { items, replace, saving } = learner
  const history = useBoardHistory(items, replace)
  const viewerPages = ref(new Map<string, number>())
  const editing = ref<string>()
  const byId = computed(() => new Map(items.value.map(item => [item.id, item])))
  const ready = computed(() => !learner.conflict.value && !options.readonly())
  const previewItems = computed(() => {
    const preview = options.preview()
    return new Map([...preview?.updates ?? [], ...preview?.shapes ?? []].map(item => [item.id, item]))
  })
  /** The items as the board shows them: the learner's, with the tutor's proposed changes and shapes over them. */
  const stageItems = computed(() => [
    ...items.value.map(item => previewItems.value.get(item.id) ?? item),
    ...[...previewItems.value.values()].filter(item => !byId.value.has(item.id)),
  ])
  const notesByViewer = computed(() => {
    const notes = new Map<string, BoardItem[]>()
    for (const item of items.value) {
      if (item.kind !== 'note' || !item.anchor) continue
      notes.set(item.anchor.item, [...notes.get(item.anchor.item) ?? [], item])
    }
    return notes
  })
  /** The selected items of the learner's own; the rest of the selection is the lesson's. */
  const selectedItems = computed(() => selected.value.flatMap(id => byId.value.get(id) ?? []))
  /** The one selected item, which the selection bar edits. */
  const single = computed(() => selected.value.length === 1 ? byId.value.get(selected.value[0]!) : undefined)

  // Items removed (here, in another tab or by the tutor) leave the selection, their viewer's page and the text editor.
  watch(items, (now, before) => {
    const present = new Set(now.map(item => item.id))
    const removed = new Set(before.flatMap(item => present.has(item.id) ? [] : [item.id]))
    if (removed.size) selected.value = selected.value.filter(id => !removed.has(id))
    for (const id of viewerPages.value.keys()) if (!present.has(id)) viewerPages.value.delete(id)
    if (editing.value && !present.has(editing.value)) editing.value = undefined
  })
  watch(mode, () => { editing.value = undefined })

  function finishEditing() {
    history.seal()
    editing.value = undefined
  }

  const { select, selectItem, selectBox, clearSelection } = useBoardSelection(selected, finishEditing)

  async function editItem(id: string, center = false) {
    const item = byId.value.get(id)
    if (!item || !isWorded(item) || !ready.value) return
    select([id])
    mode.value = 'select'
    await nextTick()
    if (center) stage.value?.center(item.box)
    editing.value = id
  }

  /** Changes one item, the learner's own or one they kept from the tutor, as a change they can undo. */
  function update(id: string, changes: (item: BoardItem) => BoardItem, key?: string) {
    if (!options.readonly()) history.change(items.value.map(item => item.id === id ? changes(item) : item), key)
  }

  function undo() {
    if (!ready.value) return
    finishEditing()
    history.undo()
  }

  function redo() {
    if (!ready.value) return
    finishEditing()
    history.redo()
  }

  /** The learner's items without the given ones; notes linked to a removed item keep their text and lose the link. */
  const without = (removed: ReadonlySet<string>) => items.value.filter(item => !removed.has(item.id)).map(item => {
    if (item.kind !== 'note' || !item.anchor || !removed.has(item.anchor.item)) return item
    const { anchor: _anchor, ...unlinked } = item
    return unlinked
  })

  function erase(ids: string[]) {
    if (ready.value && ids.length) history.change(without(new Set(ids)))
  }

  function move(id: string, x: number, y: number) {
    update(id, item => ({ ...item, box: { ...item.box, x: position(x), y: position(y) } }))
  }

  /** Resizes items as one undoable change. */
  function resize(changes: ItemResize[]) {
    if (options.readonly()) return
    const sized = new Map(changes.map(({ id, box }) => [id, { ...box, x: position(box.x), y: position(box.y) }]))
    const resized = items.value.map(item => sized.has(item.id) ? { ...item, box: sized.get(item.id)! } : item)
    if (resized.some((item, index) => item !== items.value[index])) history.change(resized)
  }

  /** Where a note linked to a document viewer goes: beside the viewer, below what is already there. */
  function besideViewer(viewer: BoardBox, size: { width: number; height: number }) {
    const gap = boardLimits.layoutGap
    const x = position(viewer.x + viewer.width + gap)
    const nextTo = stageItems.value.map(item => item.box).filter(box => box.x < x + size.width + gap && box.x + box.width + gap > x)
    let y = viewer.y
    for (const box of nextTo.sort((a, b) => a.y - b.y)) {
      if (box.y + box.height + gap > y && box.y < y + size.height + gap) y = box.y + box.height + gap
    }
    return { x, y: position(y) }
  }

  /** Adds an item where the learner is looking (beside its document viewer, for a linked note or an excerpt) and selects it. */
  function add(fields: NewItem, size: { width: number; height: number }) {
    if (!ready.value) return false
    const viewer = fields.kind === 'note' && fields.anchor ? byId.value.get(fields.anchor.item) : fields.cites && single.value?.kind === 'document' ? single.value : undefined
    const place = viewer ? besideViewer(viewer.box, size) : stage.value?.freeSpot(size, fields.kind === 'document') ?? origin
    const item = { ...fields, id: newId(), box: { ...place, ...size } } as BoardItem
    if (!history.change([...items.value, item])) return false
    mode.value = 'select'
    selectItem(item.id, false)
    if (viewer || item.kind === 'document') void nextTick(() => stage.value?.revealItems([item]))
    if (isWorded(item) && !item.text) void editItem(item.id)
    return true
  }

  function addTool(kind: ToolKind) {
    switch (kind) {
      case 'note': return add({ kind, text: '', color: defaultItemColors.note }, itemSizes.note)
      case 'text': return add({ kind, text: '', color: defaultItemColors.other }, itemSizes.text)
      case 'rectangle': case 'ellipse': return add({ kind, color: defaultItemColors.shape, fill: false, dashed: false }, itemSizes.shape)
      case 'line': case 'arrow':
        return add({ kind, color: defaultItemColors.shape, points: [0, 50, 100, 50], dashed: false }, { width: itemSizes.segment, height: boardObjectLimits.minSize })
    }
  }

  /** Adds the learner's pen or highlighter stroke as drawn, in the items it takes, as one change. */
  function addStroke(strokes: BoardItem[]) {
    if (ready.value) history.change([...items.value, ...strokes])
  }

  /** Opens a material's document on the board, in a viewer at the given page. */
  function showDocument({ materialId, revision, page }: DocumentPageRef) {
    return add({ kind: 'document', document: { materialId, revision }, page }, boardSizes.document)
  }

  /**
   * Takes what a viewer shows onto the board as an excerpt citing its section, beside the viewer: the learner's selection
   * in it, or else the whole section, in as many text items as its words take, one under another, and selects them.
   */
  function addExcerpt(viewer: DocumentItem, { reference, text, language }: Excerpt) {
    if (!ready.value) return false
    const added: BoardItem[] = []
    for (const part of boardTextParts(text, language)) {
      const size = excerptSize(part)
      const last = added.at(-1)?.box
      const place = last ? { x: last.x, y: position(last.y + last.height + boardLimits.layoutGap) } : besideViewer(viewer.box, size)
      added.push({ id: newId(), kind: 'text', text: part, color: defaultItemColors.other, cites: [reference], box: { ...place, ...size } })
    }
    if (!added.length || !history.change([...items.value, ...added])) return false
    mode.value = 'select'
    select(added.map(item => item.id))
    void nextTick(() => stage.value?.revealItems(added))
    return true
  }

  /** A note added with a document viewer selected is about the page the viewer shows. */
  function addNote(anchor?: NoteAnchor) {
    const viewer = single.value?.kind === 'document' ? single.value : undefined
    anchor ??= viewer && { item: viewer.id, page: pageAt(viewerPages.value, viewer) }
    return add({ kind: 'note', text: '', color: defaultItemColors.note, ...anchor && { anchor } }, itemSizes.note)
  }

  const canJumpToAnchor = (anchor: NoteAnchor) => stageItems.value.find(item => item.id === anchor.item)?.kind === 'document'

  function jumpToAnchor(anchor: NoteAnchor) {
    const item = byId.value.get(anchor.item)
    if (!item || !canJumpToAnchor(anchor)) return
    mode.value = 'select'
    select([item.id])
    stage.value?.center(item.box)
    if (anchor.page !== undefined) viewerPages.value.set(item.id, anchor.page)
  }

  function revealNotes(anchor: NoteAnchor) {
    const notes = notesAt(notesByViewer.value.get(anchor.item) ?? [], anchor.page)
    if (!notes.length) return
    select(notes.map(note => note.id))
    stage.value?.center(notes[0]!.box)
    stage.value?.revealItems(notes)
  }

  /** Whether the tutor can be asked about the page a viewer shows: one of the learner's own materials, or a page the learning cites. */
  function canAskPage(item: DocumentItem) {
    const page = pageAt(viewerPages.value, item)
    return options.canAskAboutPages() && (!!options.materials.material(item.document)?.own || !!options.citedSections()?.some(section =>
      section.viewerPage === page && section.materialId === item.document.materialId && section.revision === item.document.revision))
  }

  /** The page a viewer shows, to ask the tutor about; undefined when it cannot be asked about now. */
  function pageToAsk(item: DocumentItem): DocumentPageRef | undefined {
    if (options.pageAskBusy() || !canAskPage(item)) return undefined
    select([item.id])
    return { ...item.document, page: pageAt(viewerPages.value, item) }
  }

  function nudge(item: BoardItem, event: KeyboardEvent) {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!delta || !ready.value) return
    event.preventDefault()
    const step = event.shiftKey ? keyboardNudge.large : keyboardNudge.step
    move(item.id, item.box.x + delta[0]! * step, item.box.y + delta[1]! * step)
    const updated = byId.value.get(item.id)
    if (updated) stage.value?.center(updated.box)
  }

  /** Removes the selected items, the learner's own and those kept from the tutor alike, as one undoable change. */
  function removeSelection() {
    const chosen = new Set(selectedItems.value.map(item => item.id))
    if (!chosen.size || !ready.value || saving.value) return
    if (history.change(without(chosen))) selected.value = selected.value.filter(id => !chosen.has(id))
  }

  /**
   * Saves the board before a question, since the tutor reads the items the Worker stores, and returns the selected
   * items' ids (possibly none) with, when `attachImage`, a picture of the learner's own drawn shapes among them, which
   * their data alone does not convey. Items kept from the tutor (those with evidence) go by id only. Null when the board
   * could not be saved.
   */
  async function tutorSelection(attachImage: boolean): Promise<{ ids: string[]; image?: string } | null> {
    finishEditing()
    const chosen = selectedItems.value
    if (!await learner.flush()) return null
    const drawn = chosen.filter(item => !describedItem(item) && !item.evidence)
    const image = attachImage && drawn.length ? await stage.value?.snapshot(drawn.map(item => item.id)) : undefined
    return { ids: chosen.map(item => item.id), ...(image && { image }) }
  }

  function changeText(item: WordedItem, text: string) {
    update(item.id, current => ({ ...current, text }) as BoardItem, `text:${item.id}`)
  }

  function changeColor(item: BoardItem, color: BoardColor) {
    update(item.id, current => ({ ...current, color }) as BoardItem)
  }

  return {
    history, ready, editing, viewerPages, notesByViewer, previewItems, stageItems, selectedItems, single,
    select, selectItem, selectBox, clearSelection, editItem, undo, redo, erase, move, resize, addTool, addStroke, showDocument, addNote,
    canJumpToAnchor, jumpToAnchor, revealNotes, addExcerpt, canAskPage, pageToAsk, nudge, removeSelection,
    tutorSelection, changeText, changeColor, finishEditing, add,
  }
}
