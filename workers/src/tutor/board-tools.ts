import { z } from 'zod'
import {
  boardBox, boardColors, boardComponents, boardObject, boardObjectKinds, boardLimits, boardObjectLimits, boardSizes, newId, plotFunctions, plotLimits,
  taughtPageFields, uuidPattern, type BoardBox, type BoardItem, type BoardProposal, type TutorStreamEvent,
} from '@testready/shared'
import { collisions, type PlacedObject } from './board-layout'
import { motionInstructions } from './lesson-instructions'
import { tutorTool } from './tool'

/**
 * The kinds the tutor draws: words, shapes, lines, plots and images. Freehand strokes and document viewers are the
 * learner's; a taught page is written whole with `teach_page`.
 */
const tutorDrawings = boardObject('board').options.filter(member => boardComponents[member.shape.kind.value].board.tutorDraw)
/** A new item as the tutor describes it: a board object of one of its kinds, without the id the board gives it. */
const drawnItem = z.discriminatedUnion('kind', tutorDrawings
  .map(member => (member as z.ZodObject).omit({ id: true, ...'anchor' in member.shape ? { anchor: true } : {} })) as
  unknown as [z.ZodObject, ...z.ZodObject[]])

const itemId = z.string().regex(uuidPattern)
const itemIds = z.array(itemId).min(1).max(boardLimits.proposal)
/** The fields of an item the tutor may change; the item, so changed, must still be a valid item of its kind. */
const patch = z.strictObject({
  id: itemId, box: boardBox.optional(), color: z.enum(boardColors).optional(), text: z.string().optional(),
  points: z.array(z.number()).optional().describe('Line and arrow only: x,y pairs in percent of the box'), alt: z.string().optional(),
})
const { coordinate, dimension, minSize } = boardObjectLimits
const clamp = (value: number) => Math.max(-coordinate, Math.min(coordinate, value))

/** The item, if it is a valid board item, or what is wrong with it. */
function checked(item: object): { item: BoardItem } | { error: string } {
  const result = boardObject('board').safeParse(item)
  if (result.success) return { item: result.data }
  const [issue] = result.error.issues
  return { error: `${issue!.path.length ? `${issue!.path.join('.')}: ` : ''}${issue!.message}` }
}

export const partialBoardContext = {
  partialBoard: true,
  coverage: 'Only selected and nearby items are visible. The total number of questions or mistakes on this board is unknown.',
}

// Small, valid calls show how to combine the nested alternatives in the tool schemas.
const plotExample = { items: [{
  kind: 'plot', box: { x: 20, y: 40, width: 480, height: 320 }, x: [-2, 2], xLabel: 'x', yLabel: 'y',
  graphs: [{ fn: '2*x' }, { points: [[-1, -2], [1, 2]], color: 'red' }],
}] }
const pageExample = { page: {
  id: 'example', regions: [{ id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 100, height: 100 } }],
  objects: [{ id: 'dot', region: 'figure', kind: 'ellipse', box: { x: 20, y: 30, width: 10, height: 15 } }],
  steps: [{ id: 'start', say: 'Locate the dot.', ops: [{ op: 'add', id: 'dot', at: { said: 'the dot' } }] }],
} }

const boardInstructions = `The turn data's boardState shows the lesson's fixed objects and the learner's items, each with its id, kind, words and box in board pixels. On a large board you read the selection and nearby items. partialBoard means some items are outside your context. Use read_board to check the layout.
Your answer appears on the canvas alongside your drawing. Put the working on the board and use the accompanying text to explain the result and reasoning without repeating the drawing. When boardState.taught is present, start with that page at its paused step, narration and visible objects. It may be an earlier turn, independent of the editable board.
teach_page puts one replayable page on the board in the lesson format, which the learner plays like the lesson, each step's say spoken as its objects are drawn. A page has regions (a figure region, whose objects have a box in percent of the region, or a flow region, whose objects stack without a box; region boxes are in percent of the page), objects (${boardObjectKinds.filter(kind => boardComponents[kind].page === 'teachable').join(', ')}; drawings and plots in a figure region; text and callouts are Markdown with $…$ math, headings and labels plain words) and steps, each with an id, what it says in one or two sentences, and ops that add, emphasize (underline, circle, highlight) or erase objects of the page. Ids are short names, unique in the page. Build the idea one move per step, in the learner's language, and keep its words in agreement with your reply.
${motionInstructions('teachable')}
A line or arrow has a flat array of points in percent of its own box. For a diagonal across a rectangle, give the line the rectangle's box and points [0, 0, 100, 100]. A shape's alt text is invisible. Use label objects for visible words in the learner's language.
A plot draws graphs on axes over x, a [from, to] range, and y when you fix it: each graph is a function fn of x, such as "x^2 - 1" or "sin(2 pi x)" (numbers, x, pi, e, + - * / ^, brackets and ${plotFunctions.join(', ')}; at most ${plotLimits.expressionChars} characters), or points, [x, y] pairs joined in order when joined is true; at most ${plotLimits.graphs} graphs, with xLabel and yLabel to name the axes. To mark points on a curve, put two entries in the same plot’s graphs array, one fn and one points series containing all the requested coordinates. Separate text labels cannot mark points on the axes. Verify both entries in the tool result.
The learner can keep or undo your changes together. Name sources by title on the board and put numbered citation markers in the accompanying reply. Never claim a change that the tools did not make.`

const pageRequest = `The learner explicitly requested a new page. Use teach_page once. The app places it. If you cannot teach the request within the rules above or placement fails, say why in words.`

const drawingInstructions = `Choose one response for this turn, respecting the learner's requested format and the rules about unanswered questions and evidence:
- For words only, a brief fact or a clarification that needs no visual reference, answer directly. Keep the learner at the current step.
- For a question about a visible detail, local correction, annotation, comparison of visible objects, standalone drawing or picture, use add_items, update_items, connect, arrange or remove_items beside the relevant work. Keep the subject and annotation together in open space within the view box if possible. If there is no room, point to the detail in words. Never cover the learner's work.
- For a new teaching page, a step-by-step explanation, or a worked example where one step leads to the next, call teach_page once, even if the learner did not say "step by step". Keep one coherent sequence on the page. A different worked example gets a fresh page. If more is needed, offer to continue in the next turn. Never mix a new page and loose drawings in one turn. The app places the page. If placement fails, explain what happened.
For a standalone graph, use one add_items call. Adapt these example arguments for the requested function, points and domain:
${JSON.stringify(plotExample)}
Kinds are ${tutorDrawings.map(member => member.shape.kind.value).join(', ')}: text is Markdown, a label is a few plain words, a note is a sticky note in Markdown beside the learner's work. Shapes and lines carry no words; write a label beside or inside them. Colors are ${boardColors.join(', ')}.
Every item has a box: x and y are board pixels from the top left, width and height at least ${minSize} and at most ${dimension}. Fit a new figure within about ${boardSizes.figure.width} by ${boardSizes.figure.height}, with short labels and room between shapes.
Each board result lists collisions as pairs of overlapping ids, with at least one item you added or edited, including overlaps with the lesson's objects. Move or resize your items to clear collisions before you finish, keep labels off lines and arrows, and put your items in empty space beside or below the lesson's objects.
You can edit selected items and your new items, and remove only your new items; the lesson's objects stay as they are.
Point at a learner's item with a note, shape or arrow beside it rather than changing their words. Ask the learner to type or attach a picture of handwritten working you need to read.
Build a drawing one block at a time. After drawing, keep the reply to a short cue or check question and any needed source citations. Do not repeat the board in the reply. Label every arrow with a short label item beside it that says what the arrow means.
In a wiring or circuit diagram, place the nodes and terminals first, then connect the intended endpoints; mark each junction with a ${minSize}-pixel ellipse, and keep wires that cross without connecting visibly apart.
Do not let a sketch imply a size or value it does not state, and keep the words on the board in agreement with your reply.`

/**
 * The board a question is asked on, as the tutor works on it: the learner's items, the lesson's objects at the boxes the
 * browser measured (fixed: they only take part in collisions), and the learner's selection.
 */
export interface WorkingBoard {
  items: BoardItem[]
  lesson: PlacedObject[]
  selection: string[]
  /** Derived from the stored board slice and the learner's graded lesson answers. */
  partialBoard?: boolean
  unansweredStop?: boolean
  newPage?: true
  pageSpot(): Promise<Pick<BoardBox, 'x' | 'y'> | undefined>
}

/**
 * Work on an authorized board copy. The streamed snapshot contains just the changes to preview. A taught page is written
 * in `language`, the learner's. `generatedImages` are the images the tutor generated in this turn, which it may place.
 */
export function boardTools(board: WorkingBoard, language: string, onEvent: (event: TutorStreamEvent) => void, generatedImages: readonly string[]) {
  const instructions = [
    boardInstructions,
    board.newPage ? pageRequest : drawingInstructions,
    board.partialBoard && 'This board is only partly visible. For a whole-board request, begin by saying you can see only part of the board and cannot give a total. Group only visible examples. read_board sees the same subset. Refer to content in the learner’s language and keep internal ids and field names out of the reply.',
    board.unansweredStop && 'The board currently shows an unanswered lesson question. The learner sees the full question. Your copy omits any choices. If asked for its answer, give only a general strategy or an unrelated example. Keep the question, its options, calculations on those options and the result out of all text, drawings and tool calls, even when the learner requests a full solution.',
  ].filter(Boolean).join('\n')
  const original = new Map(board.items.map(item => [item.id, item]))
  let working = new Map(original)
  const selected = new Set(board.selection)
  let position: ReturnType<WorkingBoard['pageSpot']> | undefined
  let draft: BoardProposal = { shapes: [], updates: [] }
  const proposal = () => draft
  const teachingPage = () => draft.shapes.find(item => item.kind === 'lesson')

  /** The board as the tutor reads it: the lesson's objects where they are, and every item with its words and place. */
  function summary() {
    onEvent({ proposal: draft })
    const items = [...working.values()]
    return {
      ...(board.partialBoard && partialBoardContext),
      lesson: board.lesson.map(({ id, kind, box }) => ({ id, kind, box })),
      board: items.map(item => {
        // Step context is already in boardState. Reading the layout must not replay every page's script.
        if (item.kind === 'lesson') return { id: item.id, kind: item.kind, box: item.box, selected: selected.has(item.id) }
        const { points: _points, ...rest } = item as BoardItem & { points?: number[] }
        return { ...rest, selected: selected.has(item.id) }
      }),
      collisions: collisions(items, id => original.get(id) !== working.get(id), board.lesson),
    }
  }

  function mutate(next: Map<string, BoardItem>) {
    const page = teachingPage()
    if (page) return { ...summary(), error: 'This turn already teaches a page. Its position and content are fixed.', pageId: page.id }
    const shapes: BoardItem[] = []
    const updates: BoardItem[] = []
    for (const [id, item] of next) {
      const before = original.get(id)
      if (!before) shapes.push(item)
      else if (before !== item) updates.push(item)
    }
    if (shapes.length + updates.length > boardLimits.proposal) {
      return { ...summary(), error: `A drawing adds or edits at most ${boardLimits.proposal} items.` }
    }
    working = next
    draft = { shapes, updates }
    return summary()
  }

  /** Images come from this turn's generate_image or the board itself. */
  function mediaProblem(item: BoardItem) {
    if (item.kind !== 'image' || generatedImages.includes(item.media)) return
    for (const other of working.values()) if (other.kind === 'image' && other.media === item.media) return
    return 'Use an image id that generate_image returned in this turn or an image already on the board.'
  }

  const canEdit = (id: string) => working.has(id) && (!original.has(id) || selected.has(id))
  const tools = [
    tutorTool('read_board', 'Read the working board, the learner’s selection, and collision pairs involving items you added or edited.', z.object({}), summary),
    tutorTool('teach_page', `Teach one replayable sequence on a fresh page. The app finds space on the board. Minimal example of the argument format: ${JSON.stringify(pageExample)}`, z.strictObject(taughtPageFields),
      async ({ page, macros }) => {
        const taught = teachingPage()
        if (taught) return { ...summary(), error: 'Only one teaching page per turn.', pageId: taught.id }
        const { shapes, updates } = draft
        if (shapes.length || updates.length) return { ...summary(), error: 'Use a separate turn for a teaching page.' }
        const spot = await (position ??= board.pageSpot())
        if (!spot) return { ...summary(), error: 'No open space for a page. Ask the learner to move to an open area.' }
        const made = checked({ id: newId(), kind: 'lesson', box: { ...spot, ...boardSizes.lesson }, lang: language, page, ...macros !== undefined && { macros } })
        if ('error' in made) return { ...summary(), error: made.error }
        return mutate(new Map(working).set(made.item.id, made.item))
      }),
  ]
  if (board.newPage) return { tools, proposal, requestPage: true, instructions }

  tools.push(
    tutorTool('add_items', 'Draw a plot of functions or points, a labelled diagram, or notes on the board.', z.object({
      items: z.array(drawnItem).min(1).max(boardLimits.proposal),
    }), ({ items }) => {
      const added = new Map(working)
      for (const drawn of items) {
        const made = checked({ ...drawn, id: newId() })
        if ('error' in made) return { ...summary(), error: made.error }
        const problem = mediaProblem(made.item)
        if (problem) return { ...summary(), error: problem }
        added.set(made.item.id, made.item)
      }
      return mutate(added)
    }),
    tutorTool('update_items', 'Edit selected or newly added items by id. Include just the fields that change.', z.object({
      items: z.array(patch).min(1).max(boardLimits.proposal),
    }), ({ items }) => {
      if (items.some(item => !canEdit(item.id))) return { ...summary(), error: 'Only selected and newly added items can be edited.' }
      const next = new Map(working)
      for (const change of items) {
        const fields = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined))
        const made = checked({ ...next.get(change.id)!, ...fields })
        if ('error' in made) return { ...summary(), error: made.error }
        next.set(change.id, made.item)
      }
      return mutate(next)
    }),
    tutorTool('connect', 'Draw an arrow from one item to another.', z.object({ from: itemId, to: itemId, color: z.enum(boardColors) }),
      ({ from, to, color }) => {
        const a = working.get(from)?.box
        const b = working.get(to)?.box
        if (!a || !b || from === to) return { ...summary(), error: 'Use two different item ids from the board.' }
        const x1 = clamp(a.x + a.width / 2)
        const y1 = clamp(a.y + a.height / 2)
        const x2 = clamp(b.x + b.width / 2)
        const y2 = clamp(b.y + b.height / 2)
        const width = Math.max(minSize, Math.abs(x2 - x1))
        const height = Math.max(minSize, Math.abs(y2 - y1))
        if (width > dimension || height > dimension) return { ...summary(), error: 'The items are too far apart to connect.' }
        const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width, height }
        const percent = (value: number, start: number, length: number) => (value - start) / length * 100
        const made = checked({ id: newId(), kind: 'arrow', color, box,
          points: [percent(x1, box.x, width), percent(y1, box.y, height), percent(x2, box.x, width), percent(y2, box.y, height)] })
        if ('error' in made) return { ...summary(), error: made.error }
        return mutate(new Map(working).set(made.item.id, made.item))
      }),
    tutorTool('arrange', 'Arrange the given selected or new items in a row or grid in the order given.', z.object({
      ids: itemIds, layout: z.enum(['row', 'grid']),
    }), ({ ids, layout }) => {
      if (ids.some(id => !canEdit(id))) return { ...summary(), error: 'Only selected and newly added items can be arranged.' }
      const ordered = [...new Set(ids)].map(id => working.get(id)!)
      const columns = layout === 'row' ? ordered.length : Math.ceil(Math.sqrt(ordered.length))
      const x = Math.min(...ordered.map(item => item.box.x))
      const y = Math.min(...ordered.map(item => item.box.y))
      const width = Math.max(...ordered.map(item => item.box.width)) + boardLimits.layoutGap
      const height = Math.max(...ordered.map(item => item.box.height)) + boardLimits.layoutGap
      const next = new Map(working)
      ordered.forEach((item, index) => next.set(item.id, {
        ...item, box: { ...item.box, x: clamp(x + index % columns * width), y: clamp(y + Math.floor(index / columns) * height) },
      }))
      return mutate(next)
    }),
    tutorTool('remove_items', 'Remove items you added in this turn.', z.object({ ids: itemIds }), ({ ids }) => {
      if (ids.some(id => !working.has(id) || original.has(id))) return { ...summary(), error: 'Only items added in this turn can be removed.' }
      const next = new Map(working)
      for (const id of ids) next.delete(id)
      return mutate(next)
    }),
  )
  return { tools, proposal, requestPage: false, instructions }
}
