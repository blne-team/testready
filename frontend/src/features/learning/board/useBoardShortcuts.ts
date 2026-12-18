import { ref, type Ref } from 'vue'
import { onKeyStroke } from '@vueuse/core'

export interface BoardShortcutOptions {
  /** The board's element: a page can keep the board mounted while it shows something else in its place. */
  root: Readonly<Ref<HTMLElement | undefined | null>>
  /** Whether the learner is editing an item's words, when keys belong to the editor. */
  editing: () => boolean
  hasSelection: () => boolean
  removeSelection: () => void
  undo: () => void
  redo: () => void
}

/** Whether keys go to a field the learner types in. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/**
 * The board's keys, as in other whiteboards, unless the learner is typing or the board is out of view: holding Space
 * pans (`spacePan`), Delete and Backspace remove the selection, and Ctrl/Cmd+Z undoes and Shift+Ctrl/Cmd+Z redoes.
 */
export function useBoardShortcuts(options: BoardShortcutOptions) {
  const spacePan = ref(false)
  // A board kept laid out under a phone's page is `visibility: hidden`, which only `visibilityProperty` counts as hidden.
  const shown = () => !!options.root.value?.checkVisibility({ visibilityProperty: true })
  /**
   * Whether a key pressed anywhere on the page, or on the board itself, is for the board: not while typing, and not inside
   * what handles its own keys (`data-own-keys`: a conversation, a viewer, a lesson control).
   */
  const forBoard = (event: KeyboardEvent) => !typing(event.target) &&
    !(event.target instanceof Element && event.target.closest('[data-own-keys]')) && !options.editing() && shown()

  onKeyStroke(' ', event => {
    if (event.repeat || !forBoard(event) || event.target instanceof HTMLButtonElement) return
    spacePan.value = true
    event.preventDefault()
  })
  onKeyStroke(' ', () => { spacePan.value = false }, { eventName: 'keyup' })
  onKeyStroke(['Delete', 'Backspace'], event => {
    if (!forBoard(event) || !options.hasSelection()) return
    if (event.target !== document.body && !(event.target instanceof Node && options.root.value?.contains(event.target))) return
    event.preventDefault()
    options.removeSelection()
  })
  onKeyStroke(['z', 'Z'], event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || !forBoard(event)) return
    event.preventDefault()
    if (event.shiftKey) options.redo()
    else options.undo()
  })

  return { spacePan }
}
