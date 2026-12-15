import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import {
  aiUsageEstimate, boardObjectLimits, boardObjectText, inBoardOrder, newId, pageLimits, plotLimits, requestBodyLimits,
  siteLimitDefaults, type BoardChanges, type BoardItem,
} from '@testready/shared'
import { boardVersion, itemsPage, itemWrites, pageStatement, tutorSliceOf, tutorSliceStatements } from '../src/learning/board-items'
import { boardScope } from '../src/learning/boards'
import { cardLayout } from '../src/learning/card-layout'
import { LearningMistakeRepository } from '../src/learning/mistakes'
import { api, call, expectStatus, json } from './helpers/api'
import { keptOnBoard, readBoard, saveBoard } from './helpers/boards'
import { asQuestion, choiceItem, choose, command, grant, ownQuotas, publishedPractice, scopeOf, signedIn, sql, startAttempt } from './helpers/fixtures'
import { lectureFixture } from './helpers/learning'
import { exportedRecords } from './helpers/export'

/**
 * A published learning open to every signed-in account, whose reader keeps boards in it, with one board of their own;
 * `publishAll` publishes its lecture too.
 */
async function boardFixture() {
  const fixture = await lectureFixture()
  // Its collection is live, with nothing in it to publish.
  await sql('UPDATE collections SET published_at = ? WHERE id = (SELECT collection_id FROM learnings WHERE id = ?)', Date.now(), fixture.learningId)
  await expectStatus(fixture.author(`/learnings/${fixture.learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  const reader = await signedIn('board-reader', { permissions: ['learning.view', 'learning.boards'] })
  const learningPath = `${api}/learning/learnings/${fixture.learningId}`
  const boardId = newId()
  await expectStatus(call(`${learningPath}/boards/${boardId}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'Large board' } }), 200)
  return { ...fixture, reader, learningPath, boardId, items: `${learningPath}/boards/${boardId}/items` }
}

const note = (text: string): BoardItem => ({ id: newId(), kind: 'note', box: { x: 0, y: 0, width: 240, height: 156 }, text, color: 'yellow' })
/** A pen stroke of `count` points, as long ones are drawn. */
const stroke = (count: number): BoardItem => ({
  id: newId(), kind: 'stroke', box: { x: 10, y: 10, width: 900, height: 600 }, color: 'ink',
  points: Array.from({ length: count * 2 }, (_, index) => Number(((index * 37) % 10000 / 100).toFixed(2))),
})

/** Changes as saves within the save body limit, as the browser sends them (`boardSaves`). */
function saves({ put, remove }: BoardChanges) {
  const room = requestBodyLimits.board - 64
  const batches: BoardChanges[] = [{ put: [], remove: [] }]
  let size = 0
  const add = (bytes: number, entry: (save: BoardChanges) => void) => {
    if (size + bytes > room) {
      batches.push({ put: [], remove: [] })
      size = 0
    }
    entry(batches.at(-1)!)
    size += bytes + 1
  }
  for (const item of put) add(JSON.stringify(item).length, save => save.put.push(item))
  for (const id of remove) add(id.length + 2, save => save.remove.push(id))
  return batches
}

/** The milliseconds `work` takes, on average over `runs` runs (the Workers clock ticks in whole milliseconds). */
function cpu(work: () => unknown, runs = 20) {
  const start = performance.now()
  for (let run = 0; run < runs; run++) work()
  return (performance.now() - start) / runs
}

describe('board items', () => {
  it('save a board of 2,000 items a change at a time, read it in pages, and stay within a request\'s CPU', async () => {
    const { reader, items: path, boardId, learningId } = await boardFixture()
    const items = Array.from({ length: 2000 }, (_, index) => index % 2 ? stroke(300) : note(`Note ${index}: ${'words '.repeat(40)}`))
    let revision = 0
    const batches = saves({ put: items, remove: [] })
    for (const batch of batches) {
      expect(await json(await saveBoard(reader.cookie, path, revision, batch.put, batch.remove))).toEqual({ revision: revision + 1 })
      revision++
    }
    expect(batches.length).toBeGreaterThan(10)
    const whole = await readBoard(reader.cookie, path)
    expect(whole.revision).toBe(revision)
    expect(whole.items).toEqual(inBoardOrder(items))
    expect(whole.pages).toBeGreaterThan(10)

    // A change saves only what changed: an item moved, one erased and one added.
    const moved = { ...items[1]!, box: { ...items[1]!.box, x: 400 } }
    const added = note('Added later')
    expect(await json(await saveBoard(reader.cookie, path, revision, [moved, added], [items[2]!.id]))).toEqual({ revision: revision + 1 })
    const after = await readBoard(reader.cookie, path)
    expect(after.items).toHaveLength(2000)
    expect(after.items.find(item => item.id === moved.id)).toEqual(moved)
    expect(after.items.at(-1)).toEqual(added)
    expect(after.items.some(item => item.id === items[2]!.id)).toBe(false)
    // The account export holds every item, one record each.
    expect((await exportedRecords(reader.cookie)).filter(record => record.kind === 'boardItem')).toHaveLength(2000)

    // Each save is within the body limit; what the largest takes is measured with the other saves (`cpu-budget.test.ts`).
    expect(JSON.stringify({ revision, ...batches[0] }).length).toBeLessThanOrEqual(requestBodyLimits.board)
    // A page read: the rows D1 answers, decoded and answered as JSON.
    const args = [reader.id, reader.digest, boardId, learningId]
    const { results } = await pageStatement(env.DB, boardScope(false), args, null).all()
    const pageBytes = JSON.stringify(results).length
    const pageMs = cpu(() => JSON.stringify({ content: itemsPage(JSON.parse(JSON.stringify(results)) as unknown[]) }))
    // The tutor's read with a question: the slice D1 answers (selection first, then nearest the view, within the site's
    // budget), decoded and written into the turn's board state; and, for comparison, the whole board it read before.
    const view = { x: 0, y: 0, width: 1600, height: 1000 }
    const answered = await env.DB.batch([...tutorSliceStatements(env.DB, boardScope(false), args, [items[1]!.id], view)])
    const sliceBytes = JSON.stringify(answered.map(result => result.results)).length
    const sliceMs = cpu(() => JSON.stringify(tutorSliceOf(JSON.parse(JSON.stringify(answered)) as { results: unknown[] }[])!.items
      .map(item => ({ id: item.id, kind: item.kind, box: item.box, text: boardObjectText(item).slice(0, siteLimitDefaults.tutorObjectChars) }))))
    const slice = tutorSliceOf(answered)!
    const all = await env.DB.prepare('SELECT item FROM board_items WHERE board_id = ? ORDER BY id').bind(boardId).all<{ item: string }>()
    const wholeMs = cpu(() => JSON.parse(JSON.stringify(all.results)).map((row: { item: string }) => JSON.parse(row.item)))
    console.info(`board CPU: page read ${pageMs.toFixed(2)} ms (${pageBytes} bytes, `
      + `${results.length} items); the tutor's slice ${sliceMs.toFixed(2)} ms (${sliceBytes} bytes, ${slice.items.length} of 2000 items); `
      + `the whole board, as the tutor read it before, ${wholeMs.toFixed(2)} ms (${JSON.stringify(all.results).length} bytes)`)
    expect(pageBytes).toBeLessThan(pageLimits.boardBytes * 1.2)
    expect(slice.items.length + slice.unread).toBe(2000)
    expect(slice.items.some(item => item.id === items[1]!.id)).toBe(true)
    expect(sliceMs).toBeLessThan(5)
  }, 120_000)

  it('give the tutor the selection, then the items nearest the view, within the site\'s budget', async () => {
    const { reader, items: path, boardId, learningId } = await boardFixture()
    const at = (x: number, y: number, text: string): BoardItem => ({ id: newId(), kind: 'note', box: { x, y, width: 200, height: 100 }, text, color: 'yellow' })
    const far = at(50_000, 50_000, 'Selected, far away')
    const near = [at(0, 0, 'Nearest'), at(400, 0, 'Second'), at(900, 0, 'Third')]
    const others = Array.from({ length: 20 }, (_, index) => at(5000 + index * 300, 5000, `Elsewhere ${index}`))
    // A long pen stroke near the view costs only its box and colour, not its points.
    const ink = { ...stroke(400), box: { x: 100, y: 200, width: 300, height: 200 } }
    expect(await json(await saveBoard(reader.cookie, path, 0, [far, ...near, ...others, ink]))).toEqual({ revision: 1 })
    const args = [reader.id, reader.digest, boardId, learningId]
    const read = async (selection: string[], view: { x: number; y: number; width: number; height: number } | null) =>
      tutorSliceOf(await env.DB.batch([...tutorSliceStatements(env.DB, boardScope(false), args, selection, view)]))!
    // What each item costs the budget: its JSON as the tutor reads it, a stroke without its points.
    const sizes = async (ids: string[]) => env.DB.prepare(`SELECT COALESCE(SUM(length(CASE WHEN json_extract(item, '$.kind') = 'stroke'
        THEN json_remove(item, '$.points') ELSE item END)), 0) AS size
      FROM board_items WHERE board_id = ? AND id IN (SELECT value FROM json_each(?))`).bind(boardId, JSON.stringify(ids)).first<number>('size')

    // A budget that holds the selection and the four items nearest the view's middle, and not one more.
    const wanted = (await sizes([far, ...near, ink].map(item => item.id)))!
    const budgetTokens = Math.floor((wanted + (await sizes([others[0]!.id]))! - 1) / aiUsageEstimate.charsPerToken)
    await sql('UPDATE site_limits SET tutor_board_tokens = ? WHERE id = 1', budgetTokens)
    try {
      const slice = await read([far.id], { x: -200, y: -200, width: 800, height: 600 })
      const ids = slice.items.map(item => item.id)
      expect(ids).toContain(far.id)
      expect(ids).toEqual(expect.arrayContaining([...near, ink].map(item => item.id)))
      expect(ids.some(id => others.some(item => item.id === id))).toBe(false)
      expect(slice.unread).toBe(others.length)
      // The stroke comes as the tutor reads it: its box, without its points.
      const { points: _points, ...inkBox } = ink as BoardItem & { points: number[] }
      expect(slice.items.find(item => item.id === ink.id)).toEqual(inkBox)
      expect(await sizes(ids)).toBeLessThanOrEqual(budgetTokens * aiUsageEstimate.charsPerToken)
      // Viewing elsewhere reads what is there instead.
      const elsewhere = await read([], { x: 5000, y: 4800, width: 1200, height: 600 })
      expect(elsewhere.items.map(item => item.id)).toEqual(expect.arrayContaining(others.slice(0, 3).map(item => item.id)))
      expect(elsewhere.items.some(item => item.id === far.id)).toBe(false)
      // Without a view, the selection's middle is where the tutor looks.
      const bySelection = await read([others[19]!.id], null)
      expect(bySelection.items.map(item => item.id)).toEqual(expect.arrayContaining(others.slice(17).map(item => item.id)))
    } finally {
      await sql('UPDATE site_limits SET tutor_board_tokens = ? WHERE id = 1', siteLimitDefaults.tutorBoardTokens)
    }
  })

  it('refuse a stale save, and keep kept tutor items the learner no longer sees, out of every read', async () => {
    const { reader, items: path, boardId } = await boardFixture()
    const mine = note('Mine')
    expect(await json(await saveBoard(reader.cookie, path, 0, [mine]))).toEqual({ revision: 1 })
    // Another tab saved since: the save changes nothing and says so.
    expect(await json(await saveBoard(reader.cookie, path, 0, [], [mine.id]), 409)).toEqual({ error: 'board_changed' })
    // A tutor note the learner kept that rests on nothing is the learner's like their own items.
    const kept = note('Kept from the tutor')
    await keptOnBoard(boardId, kept)
    // One resting on a section the learner cannot read is on no read of the board, nor in the export.
    const unread = note('Rests on a section out of reach')
    const evidence = [{ materialId: newId(), revision: 0, sectionId: newId() }]
    await keptOnBoard(boardId, unread, evidence)
    const hidden = await readBoard(reader.cookie, path)
    expect(hidden.items).toEqual([mine, kept])
    expect((await exportedRecords(reader.cookie)).filter(record => record.kind === 'boardItem')).toEqual([
      { kind: 'boardItem', boardId, item: mine }, { kind: 'boardItem', boardId, item: kept }])
    // A save of the rest keeps it stored; a save that names it keeps its evidence as stored, so it stays out of sight.
    expect(await json(await saveBoard(reader.cookie, path, hidden.revision, [{ ...mine, text: 'Mine, edited' }], [kept.id]))).toEqual({ revision: 2 })
    expect(await json(await saveBoard(reader.cookie, path, 2, [{ ...unread, text: 'Rewritten' }]))).toEqual({ revision: 3 })
    expect((await readBoard(reader.cookie, path)).items).toEqual([{ ...mine, text: 'Mine, edited' }])
    expect(await env.DB.prepare('SELECT evidence FROM board_items WHERE board_id = ? AND id = ?').bind(boardId, unread.id).first('evidence')).toBe(JSON.stringify(evidence))
  })

  it('fingerprints evidence visibility even when the board revision and number of visible items stay fixed', async () => {
    const { boardId, learningId, reader } = await boardFixture()
    const args = [reader.id, reader.digest, boardId, learningId]
    const scope = boardScope(false)
    const version = () => boardVersion(env.DB, scope, args)
    const material = newId()
    const [first, second] = [newId(), newId()]
    await sql(`INSERT INTO materials (id, user_id, learning_id, revision, published_revision, publication)
      VALUES (?, ?, ?, 0, 0, '{"title":"Evidence","file":null}')`, material, reader.id, learningId)
    await sql("INSERT INTO material_sections (material_id, revision, position, id, locator, text, format) VALUES (?, 0, 0, ?, '', 'Evidence', 'plain')",
      material, first)
    const [a, b] = [note('First evidence'), note('Second evidence')]
    await keptOnBoard(boardId, a, [{ materialId: material, revision: 0, sectionId: first }])
    await keptOnBoard(boardId, b, [{ materialId: material, revision: 0, sectionId: second }])
    const before = await version()
    expect(before).toMatch(/^0:1:/)
    expect(before!.length).toBeLessThan(64)
    const read = async () => tutorSliceOf(await env.DB.batch([...tutorSliceStatements(env.DB, scope, args, [], null)]))
    expect(await read()).toMatchObject({ version: before, items: [expect.objectContaining({ id: a.id })] })

    // Simulate the two evidence references trading visibility with no write to the board.
    await sql('UPDATE material_sections SET id = ? WHERE material_id = ? AND id = ?', second, material, first)
    const after = await version()
    expect(after).toMatch(/^0:1:/)
    expect(after).not.toBe(before)
    expect(await read()).toMatchObject({ version: after, items: [expect.objectContaining({ id: b.id })] })
  })

  it('count a board\'s items toward the learner\'s text quota, letting them remove and shrink what they keep past it', async () => {
    const { reader, items: path, boardId } = await boardFixture()
    const stored = (item: BoardItem) => new TextEncoder().encode(JSON.stringify(item)).length
    const [first, second] = [note('First note'), note('Second, longer note')]
    const quota = stored(first) + stored(second) - 1
    await ownQuotas(reader.id, { textBytes: quota })
    expect(await json(await saveBoard(reader.cookie, path, 0, [first]))).toEqual({ revision: 1 })
    // A save past the quota writes nothing and names the quota and the text kept.
    expect(await json(await saveBoard(reader.cookie, path, 1, [second]), 409)).toEqual({ error: 'text_storage_limit', limit: quota, used: stored(first) })
    // An edit counts by what it adds: a longer note's growth is refused, a shorter one is saved.
    expect(await json(await saveBoard(reader.cookie, path, 1, [{ ...first, text: 'x'.repeat(quota) }]), 409)).toMatchObject({ error: 'text_storage_limit' })
    const shorter = { ...first, text: 'Short' }
    expect(await json(await saveBoard(reader.cookie, path, 1, [shorter]))).toEqual({ revision: 2 })
    // Past a quota the owner lowered, the learner can still move, shrink and remove what they keep.
    await ownQuotas(reader.id, { textBytes: 0 })
    expect(await json(await saveBoard(reader.cookie, path, 2, [{ ...shorter, box: { ...shorter.box, x: 1 } }]))).toEqual({ revision: 3 })
    expect(await json(await saveBoard(reader.cookie, path, 3, [], [first.id]))).toEqual({ revision: 4 })
    expect(await env.DB.prepare('SELECT item_bytes FROM learning_boards WHERE id = ?').bind(boardId).first('item_bytes')).toBe(0)
    // The board's bytes follow its items through every write, kept tutor items among them.
    await ownQuotas(reader.id, {})
    const kept = note('Kept from the tutor')
    await keptOnBoard(boardId, kept)
    expect(await json(await saveBoard(reader.cookie, path, 4, [second]))).toEqual({ revision: 5 })
    const { items } = await readBoard(reader.cookie, path)
    expect(await env.DB.prepare('SELECT item_bytes FROM learning_boards WHERE id = ?').bind(boardId).first('item_bytes'))
      .toBe(items.reduce((sum, item) => sum + stored(item), 0))
  })

  it('make a Mistake board of every open mistake, however many', async () => {
    const { reader, staff, learningPath, lectureId, learningId, author, moduleId, revision: lectureRevision } = await boardFixture()
    await expectStatus(author(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    // The lecture's narration is prepared in rounds before it is published.
    for (let round = 0; round < 10 && (await json(await author(`/lectures/${lectureId}/narration`, 'POST'))).remaining; round++);
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: lectureRevision }), 200)
    await grant(reader.id, 'practice.view', 'practice.submit')
    const questions = Array.from({ length: 300 }, (_, index) => asQuestion(choiceItem(`Question ${index + 1}: which is right?`, ['Right', 'Wrong'], [0])))
    const practice = await publishedPractice(staff.cookie, questions)
    // The learning is in the set's collection, and its lecture checks every question of the set.
    await sql('UPDATE learnings SET collection_id = ? WHERE id = ?', practice.collection, learningId)
    await sql("UPDATE learning_lectures SET publication = json_set(publication, '$.practice', json(?)) WHERE id = ?",
      JSON.stringify({ slug: practice.slug, version: 1, questionIds: questions.map(question => question.id) }), lectureId)
    // The learner answers every question wrongly: the first in practice, the others as stored answers of the same attempt.
    const { path, id: attemptId } = await startAttempt(reader.cookie, { slug: practice.slug, version: 1 })
    await json(await command(reader.cookie, path, 0, { type: 'answer', questionId: questions[0]!.id, response: choose('B') }))
    await sql(`INSERT INTO attempt_answers (user_id, attempt_id, position, response, correct, answered_at)
      SELECT user_id, attempt_id, position, ?, 0, ? FROM attempt_items WHERE user_id = ? AND attempt_id = ? AND position > 0`,
    JSON.stringify(choose('B')), Date.now(), reader.id, attemptId)
    const sources = { lesson: 'Lesson', checkpoint: 'Checkpoint' }
    const boardId = newId()
    const mistakeBoard = () => call(`${learningPath}/boards/${boardId}/mistakes`, { cookie: reader.cookie, method: 'PUT', body: { title: 'All my mistakes', sources } })
    // A Mistake board past the learner's text quota is refused whole.
    await ownQuotas(reader.id, { textBytes: 1000 })
    expect(await json(await mistakeBoard(), 409)).toEqual({ error: 'text_storage_limit', limit: 1000, used: 0 })
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM learning_boards WHERE id = ?').bind(boardId).first('count')).toBe(0)
    await ownQuotas(reader.id, {})
    await expectStatus(mistakeBoard(), 200)
    const board = await readBoard(reader.cookie, `${learningPath}/boards/${boardId}/items`)
    // A heading, then the question and the learner's answer of each mistake: nothing left out.
    expect(board.items).toHaveLength(1 + 2 * 300)
    expect(board.items.at(-2)).toMatchObject({ kind: 'note', text: expect.stringContaining('Question 300') })
    const repository = new LearningMistakeRepository(scopeOf(reader))
    const first = await repository.boardPage(learningId, sources, null)
    expect(first.rows).toHaveLength(pageLimits.mistakeBoardItems)
    expect(first.next).not.toBeNull()
    const second = await repository.boardPage(learningId, sources, first.next)
    expect(second.rows[0]![0]!.text).toContain(`Question ${pageLimits.mistakeBoardItems + 1}`)
    const layoutMs = cpu(() => {
      const layout = cardLayout('All my mistakes')
      itemWrites(env.DB, boardId, newId(), { put: [layout.title, ...first.rows.flatMap(layout.add)], remove: [] })
    })
    console.info(`Mistake board first page: laying out and binding ${first.rows.length} mistakes ${layoutMs.toFixed(2)} ms`)
  }, 180_000)

  it('hold strokes of up to the raised point count, and refuse one past it', async () => {
    const { reader, items: path } = await boardFixture()
    const long = stroke(boardObjectLimits.points / 2)
    expect(await json(await saveBoard(reader.cookie, path, 0, [long]))).toEqual({ revision: 1 })
    expect((await saveBoard(reader.cookie, path, 1, [{ ...stroke(boardObjectLimits.points / 2 + 1) }])).status).toBe(400)
  })

  it('take the expressions of one save\'s plots in a save, and refuse more before reading any', async () => {
    const { reader, items: path } = await boardFixture()
    const fn = `${'1 + '.repeat((plotLimits.expressionChars - 1) / 4)}x`
    const plot = (): BoardItem => ({ id: newId(), kind: 'plot', box: { x: 0, y: 0, width: 400, height: 300 }, x: [-5, 5], grid: false,
      graphs: Array.from({ length: plotLimits.graphs }, () => ({ fn, color: 'blue' as const })) })
    expect(await json(await saveBoard(reader.cookie, path, 0, [plot()]))).toEqual({ revision: 1 })
    expect(await json(await saveBoard(reader.cookie, path, 1, [plot(), plot()]), 400)).toEqual({ error: 'plot_expressions_too_long' })
  })
})
