import { validateToolArguments, type ToolCall } from '@earendil-works/pi-ai'
import { boardLimits, boardObjectLimits, boardSizes, newId, type BoardItem } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { boardTools } from '../../src/tutor/board-tools'

const mine: BoardItem = { id: newId(), kind: 'rectangle', box: { x: 0, y: 0, width: 120, height: 80 }, color: 'blue', fill: false, dashed: false }

/** A heading of a lesson page on the board, at the box the browser measured for it. */
const heading = { id: 'title', kind: 'heading' as const, box: { x: 0, y: 300, width: 600, height: 60 } }

/**
 * The board tools over a board holding the learner's rectangle, selected, under a lesson's heading, and a way to call them
 * as the model does.
 */
function tools(generated: string[] = []) {
  const { tools, proposal } = boardTools({ items: [mine], lesson: [heading], pageSpot: async () => ({ x: 0, y: 400 }), selection: [mine.id] }, 'fr', () => {}, generated)
  const call = async (name: string, args: object) => {
    const tool = tools.find(tool => tool.name === name)!
    const input = validateToolArguments(tool, { type: 'toolCall', id: 'call', name, arguments: args as ToolCall['arguments'] })
    return (await tool.execute('call', input, new AbortController().signal)).details as
      { error?: string; board: (BoardItem & { text?: string })[]; lesson: object[]; collisions: [string, string][] }
  }
  return { call, proposal }
}

describe('the tutor\'s board tools', () => {
  it.each(['add_items', 'teach_page'])('accepts the example arguments published with %s', async name => {
    const { tools, instructions } = boardTools({ items: [], lesson: [], selection: [], pageSpot: async () => ({ x: 0, y: 0 }) }, 'en', () => {}, [])
    const tool = tools.find(tool => tool.name === name)!
    const example = name === 'add_items' ? instructions : tool.description
    const args = JSON.parse(example.match(/^.*?(\{"(?:items|page)".*\})$/m)![1]!)
    const result = await tool.execute('example', args, new AbortController().signal)
    expect(result.details).not.toHaveProperty('error')
  })

  it('flags omitted items when the model checks a partial board again', async () => {
    const { tools } = boardTools({ items: [mine], lesson: [], selection: [mine.id], partialBoard: true,
      pageSpot: async () => undefined }, 'en', () => {}, [])
    const read = tools.find(tool => tool.name === 'read_board')!
    const result = await read.execute('read', {} as never, new AbortController().signal)
    expect(result.details).toMatchObject({ partialBoard: true, coverage: expect.stringContaining('unknown'), board: [{ id: mine.id, selected: true }] })
  })

  it('draw board objects of the tutor\'s kinds, checked by the one schema with its defaults', async () => {
    const { call, proposal } = tools()
    const added = await call('add_items', { items: [
      { kind: 'label', box: { x: 0, y: 100, width: 80, height: 24 }, text: 'R1' },
      { kind: 'arrow', box: { x: 0, y: 140, width: 120, height: 16 }, points: [0, 50, 100, 50], color: 'green' },
    ] })
    expect(added.error).toBeUndefined()
    expect(proposal().shapes).toEqual([
      expect.objectContaining({ kind: 'label', text: 'R1', color: 'ink' }),
      expect.objectContaining({ kind: 'arrow', points: [0, 50, 100, 50], color: 'green', dashed: false }),
    ])
  })

  it('refuse kinds the tutor does not draw, colours off the palette, points outside the box and words on a shape', async () => {
    const { call, proposal } = tools()
    const box = { x: 0, y: 100, width: 80, height: 24 }
    for (const item of [
      { kind: 'stroke', box, points: [0, 0, 100, 100] },
      { kind: 'document', box, document: { materialId: newId(), revision: 0 }, page: 1 },
      { kind: 'choice', box, prompt: 'Which?', options: [] },
      { kind: 'note', box, text: 'Off the palette', color: 'mint' },
      { kind: 'line', box, points: [0, 0, 160, 0] },
      { kind: 'rectangle', box, text: 'Inside' },
    ]) await expect(call('add_items', { items: [item] })).rejects.toThrow(/Validation failed/)
    const image = { kind: 'image', box, media: newId(), alt: 'Not generated' }
    expect((await call('add_items', { items: [image] })).error).toBeTruthy()
    expect((await call('update_items', { items: [{ id: mine.id, text: 'A rectangle has no words' }] })).error).toMatch(/text/)
    expect((await call('update_items', { items: [{ id: mine.id, color: 'violet' }] })).error).toBeUndefined()
    expect(proposal()).toEqual({ shapes: [], updates: [{ ...mine, color: 'violet' }] })
  })

  it('draw on a board of any size, adding or editing at most a proposal\'s items at once', async () => {
    const note = (text: string): BoardItem => ({ id: newId(), kind: 'note', box: { x: 0, y: 0, ...boardSizes.note }, text, color: 'yellow' })
    const items = Array.from({ length: 2000 }, () => note('x'.repeat(boardObjectLimits.textChars)))
    const add = boardTools({ items, lesson: [], pageSpot: async () => undefined, selection: [] }, 'fr', () => {}, []).tools.find(tool => tool.name === 'add_items')!
    const label = (y: number) => ({ kind: 'label', box: { x: 0, y, width: 300, height: 24 }, text: 'x'.repeat(boardObjectLimits.labelChars) })
    const added = await add.execute('call', { items: [label(100)] } as never, new AbortController().signal)
    expect((added.details as { error?: string }).error).toBeUndefined()
    const many = Array.from({ length: boardLimits.proposal }, (_, index) => label(200 + index * 30))
    const refused = await add.execute('call', { items: many } as never, new AbortController().signal)
    expect((refused.details as { error?: string }).error).toMatch(new RegExp(`at most ${boardLimits.proposal} items`))
  })

  it('place an image the tutor generated in this turn', async () => {
    const media = newId()
    const { call, proposal } = tools([media])
    expect((await call('add_items', { items: [{ kind: 'image', box: { x: 0, y: 100, width: 200, height: 150 }, media, alt: 'The core' }] })).error).toBeUndefined()
    expect(proposal().shapes).toEqual([expect.objectContaining({ kind: 'image', media, alt: 'The core' })])
  })

  it('read the lesson\'s objects where the browser measured them, and report what overlaps them', async () => {
    const { call } = tools()
    const added = await call('add_items', { items: [{ kind: 'label', box: { x: 20, y: 320, width: 80, height: 24 }, text: 'Here' }] })
    expect(added.lesson).toEqual([heading])
    expect(added.collisions).toEqual([['title', added.board.find(item => item.kind === 'label')!.id]])
    await expect(call('update_items', { items: [{ id: 'title', text: 'Mine now' }] })).rejects.toThrow(/Validation failed/)
  })

  it('plot functions and points, refusing an expression that is not arithmetic of x', async () => {
    const { call, proposal } = tools()
    const box = { x: 200, y: 0, width: 320, height: 200 }
    const plot = { kind: 'plot', box, x: [-2, 2], graphs: [{ fn: 'x^2 - 1' }, { points: [[0, -1], [1, 0]], joined: true, color: 'red' }] }
    expect((await call('add_items', { items: [plot] })).error).toBeUndefined()
    expect(proposal().shapes).toEqual([expect.objectContaining({ kind: 'plot', grid: false, graphs: [{ fn: 'x^2 - 1', color: 'blue' }, expect.objectContaining({ joined: true })] })])
    for (const graphs of [[{ fn: 'alert(1)' }], [{ fn: 'x = 2' }], [{ fn: 'sin(x' }]]) {
      expect((await call('add_items', { items: [{ ...plot, graphs }] })).error, JSON.stringify(graphs)).toBeTruthy()
    }
    expect((await call('add_items', { items: [{ ...plot, x: [2, -2] }] })).error).toBeTruthy()
  })

  it('teach a page in the lesson format, in the learner\'s language, checked like a lesson', async () => {
    const { call, proposal } = tools()
    const page = {
      id: 'idea', regions: [{ id: 'graph', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } }, { id: 'words', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } }],
      objects: [
        { id: 'curve', region: 'graph', box: { x: 0, y: 0, width: 100, height: 100 }, kind: 'plot', x: [-1, 1], graphs: [{ fn: 'x^3' }] },
        { id: 'note', region: 'words', kind: 'text', text: 'It grows fastest far from zero.' },
      ],
      steps: [
        { id: 'draw', say: 'Here is the curve.', ops: [{ op: 'add', id: 'curve' }] },
        { id: 'read', say: 'Now read it.', ops: [{ op: 'add', id: 'note' }, { op: 'emphasize', id: 'curve', mark: 'circle' }] },
      ],
    }
    // A step working on an object it never added, and a question, are refused with what is wrong.
    expect((await call('teach_page', { page: { ...page, steps: [{ id: 'early', say: 'Look', ops: [{ op: 'erase', id: 'note' }] }] } })).error).toMatch(/not on the board yet/)
    const question = { id: 'ask', region: 'words', kind: 'question', item: { prompt: 'Why?', interaction: { kind: 'extendedText', reference: 'Because.' } } }
    await expect(call('teach_page', { page: { ...page, objects: [...page.objects, question] } })).rejects.toThrow(/Validation failed/)
    expect((await call('teach_page', { page })).error).toBeUndefined()
    const original = proposal().shapes[0]!
    const layout = await call('read_board', {})
    expect(layout.board.find(item => item.id === original.id)).toEqual({ id: original.id, kind: 'lesson', box: original.box, selected: false })
    expect((await call('teach_page', { page })).error).toMatch(/one teaching page/)
    expect((await call('update_items', { items: [{ id: original.id, box: mine.box }] })).error).toBeTruthy()
    expect((await call('remove_items', { ids: [original.id] })).error).toBeTruthy()
    expect((await call('add_items', { items: [{ kind: 'label', text: 'Cover', box: original.box }] })).error).toBeTruthy()
    expect(proposal().shapes).toEqual([original])
    expect(proposal().shapes).toEqual([expect.objectContaining({
      kind: 'lesson', lang: 'fr', box: { x: 0, y: 400, ...boardSizes.lesson }, page: expect.objectContaining({ id: 'idea' }),
    })])
  })
})
