import equal from 'fast-deep-equal'
import { newId, type AssistantChange, type AssistantItemKind, type DraftLessonPages, type LearningWorkspace, type LessonPage, type SyllabusOrder, type LectureDraftRead, type PracticeSetPage, type PracticeSetRequest } from '@testready/shared'
import { kindOf, resourceName } from '../../access/sql/names'
import { ScopedRepository } from '../../access/repository'
import { actingMember } from '../../access/sql/rule'
import type { AgentCalls, ApiCall } from '../../mcp/app-call'
import type { ToolAnswer } from '../../mcp/tools/tool'

type Input = Record<string, unknown>
/**
 * What puts a draft back as it was: requests made one after another, each at the revision the one before it left; or, for
 * one the run `created`, its deletion.
 */
/** A learning's modules in order, each with its lectures in order, by their ids. */
type Arrangement = [module: string, lectures: string[]][]
interface Undo {
  calls: ApiCall[]; revision: number; created?: true
  /** Where the parts of a learning stood before its syllabus was ordered, and as it was left, which is what they must still be. */
  order?: { was: Arrangement; left: Arrangement }
}

/** How a tool's draft is read before it changes and put back afterwards. */
interface Draft {
  kind: AssistantItemKind
  /** The record the call saves; none when it creates one. */
  id: (input: Input) => string | undefined
  /** The record in the tool's answer. */
  saved: (body: never) => { id: string; title: string; revision: number }
  /** What restores it, read before the call. */
  before?: (calls: AgentCalls, id: string, input: Input) => Promise<ApiCall | null>
  /** The stored files that the body of a restoring request shows. */
  files?: (body: unknown) => string[]
  /** One restoring request in place of two of the same record, the first of which has what was there longest. */
  merged?: (first: ApiCall, second: ApiCall) => ApiCall
  /** Where a record it created is deleted. */
  path: (id: string) => string
}

const read = async <T>({ json }: AgentCalls, path: string) => {
  const { status, body } = await json({ method: 'GET', path })
  return status === 200 ? body as T : null
}
const put = (path: string, body: object): ApiCall => ({ method: 'PUT', path, body })
const pick = <T extends object, K extends keyof T>(from: T, ...keys: K[]) => Object.fromEntries(keys.map(key => [key, from[key]])) as Pick<T, K>
const authoring = (kind: string) => (id: string) => `/authoring/${kind}/${id}`

type Made = { id: string; title: string; revision: number }
type Syllabus = Pick<LearningWorkspace, 'modules' | 'lectures'>
const arrangementOf = ({ modules, lectures }: Syllabus): Arrangement => modules.map(({ id }) => [id, lectures.filter(lecture => lecture.moduleId === id).map(lecture => lecture.id)])
/** `arrangement` without the parts that `other` does not have. */
function shared(arrangement: Arrangement, other: Arrangement): Arrangement {
  const known = new Set(other.flat(2))
  return arrangement.filter(([module]) => known.has(module)).map(([module, lectures]) => [module, lectures.filter(lecture => known.has(lecture))])
}
/** The syllabus `now` arranged as it `was`. What was made since stays in its module, after the others. */
function arrangedAs(was: Arrangement, now: Syllabus) {
  const [here, revisions] = [new Set(now.lectures.map(({ id }) => id)), new Map([...now.modules, ...now.lectures].map(({ id, revision }) => [id, revision]))]
  const places = new Map(was.filter(([module]) => revisions.has(module)).map(([module, lectures]) => [module, lectures.filter(lecture => here.has(lecture))]))
  const placed = new Set([...places.values()].flat())
  for (const { id } of now.modules) if (!places.has(id)) places.set(id, [])
  for (const { id, moduleId } of now.lectures) if (!placed.has(id)) places.get(moduleId)!.push(id)
  const at = (id: string) => ({ id, revision: revisions.get(id)! })
  return { modules: [...places].map(([module, lectures]) => ({ ...at(module), lectures: lectures.map(at) })) } satisfies SyllabusOrder
}
type LessonBody = { lang: string; macros?: Record<string, string>; order: string[]; pages: LessonPage[] }
type SetBody = PracticeSetRequest

/** The draft lesson of a lecture whole; null when it has none. */
async function wholeLesson(calls: AgentCalls, id: string) {
  const first = await read<LectureDraftRead>(calls, `/authoring/lectures/${id}`)
  if (!first?.lecture.lesson) return null
  const pages = [...first.lesson.pages]
  for (let after = first.lesson.nextCursor; after !== null;) {
    const next = await read<DraftLessonPages>(calls, `/authoring/lectures/${id}/lesson?cursor=${after}`)
    if (!next) return null
    pages.push(...next.pages)
    after = next.nextCursor
  }
  return { header: first.lecture.lesson, pages }
}

/** A draft lesson as a save of some of its pages changes it: `written` names those, of the pages as they were. */
const lessonDraft = (written: (input: Input, pages: LessonPage[]) => unknown[]): Draft => ({
  kind: 'lecture', id: input => input.lectureId as string, saved: body => body, path: authoring('lectures'),
  async before(calls, id, input) {
    const now = await wholeLesson(calls, id)
    if (!now) return { method: 'DELETE', path: `/authoring/lectures/${id}/lesson` }
    const { version: _version, ...header } = now.header
    const changes = written(input, now.pages)
    return put(`/authoring/lectures/${id}/lesson`, { ...header, order: now.pages.map(page => page.id), pages: now.pages.filter(page => changes.includes(page.id)) } satisfies LessonBody)
  },
  files: body => (body as LessonBody).pages.flatMap(page => page.objects.flatMap(object => 'media' in object ? object.media : [])),
  merged(first, second) {
    if (first.method === 'DELETE') return first
    const [older, newer] = [first.body as LessonBody, second.body as LessonBody]
    const known = new Set(older.pages.map(page => page.id))
    return { ...first, body: { ...older, pages: [...older.pages, ...newer.pages.filter(page => !known.has(page.id) && older.order.includes(page.id))] } }
  },
})

const drafts: Record<string, Draft> = {
  save_course: {
    kind: 'course', id: input => input.courseId as string | undefined, saved: ({ collection }: { collection: { id: string; title: string; revision: number } }) => collection, path: id => `/collections/${id}`,
    async before(calls, id) {
      const now = await read<{ collection: { title: string; summary: string; subjectId: string | null } }>(calls, `/collections/${id}`)
      return now && put(`/collections/${id}`, pick(now.collection, 'title', 'summary', 'subjectId'))
    },
  },
  save_learning: {
    kind: 'learning', id: input => input.learningId as string | undefined, saved: ({ learning }: { learning: { id: string; title: string; revision: number } }) => learning, path: authoring('learnings'),
    async before(calls, id) {
      const now = await read<{ workspace: LearningWorkspace }>(calls, `/authoring/learnings/${id}`)
      return now && put(`/authoring/learnings/${id}`, pick(now.workspace.learning, 'title', 'description', 'references'))
    },
  },
  save_module: {
    kind: 'module', id: input => input.moduleId as string | undefined, saved: ({ module }: { module: { id: string; title: string; revision: number } }) => module, path: authoring('modules'),
    async before(calls, id, { learningId }) {
      const module = (await read<{ workspace: LearningWorkspace }>(calls, `/authoring/learnings/${learningId as string}`))?.workspace.modules.find(entry => entry.id === id)
      return module ? put(`/authoring/modules/${id}`, pick(module, 'learningId', 'title', 'description')) : null
    },
  },
  save_lecture: {
    kind: 'lecture', id: input => input.lectureId as string | undefined, saved: ({ lecture }: { lecture: { id: string; title: string; revision: number } }) => lecture, path: authoring('lectures'),
    async before(calls, id) {
      const now = await read<LectureDraftRead>(calls, `/authoring/lectures/${id}`)
      return now && put(`/authoring/lectures/${id}`, pick(now.lecture, 'learningId', 'title', 'objectives', 'references', 'practice', 'announced'))
    },
  },
  save_practice_set: {
    kind: 'practice_set', id: input => input.setId as string | undefined, saved: ({ practiceSet }: { practiceSet: { id: string; title: string; revision: number } }) => practiceSet, path: id => `/practice-sets/${id}`,
    async before(calls, id, { questions, remove }) {
      const touched = new Set([...(questions as { id?: string }[]).flatMap(question => question.id ?? []), ...remove as string[]])
      const kept: SetBody['questions'] = []
      let set: PracticeSetPage['practiceSet'] | undefined
      for (let after: string | null = ''; after !== null;) {
        const page: PracticeSetPage | null = await read(calls, `/practice-sets/${id}${after && `?cursor=${encodeURIComponent(after)}`}`)
        if (!page) return null
        set = page.practiceSet
        kept.push(...page.items.filter(question => touched.has(question.id)).map(question => ({ ...question, image: question.image ?? null })))
        after = page.nextCursor
      }
      return put(`/practice-sets/${id}`, { ...pick(set!, 'collectionId', 'title', 'examOnly'), questions: kept, moved: [], removed: [] } satisfies SetBody)
    },
    files: body => (body as SetBody).questions.flatMap(question => question.image?.id ?? []),
    merged(first, second) {
      const [older, newer] = [first.body as SetBody, second.body as SetBody]
      const known = new Set([...older.questions.map(question => question.id), ...older.removed])
      return { ...first, body: { ...older, questions: [...older.questions, ...newer.questions.filter(question => !known.has(question.id))], removed: [...new Set([...older.removed, ...newer.removed])] } }
    },
  },
  save_exam: {
    kind: 'exam', id: input => input.examId as string | undefined, saved: ({ exam }: { exam: { id: string; title: string; revision: number } }) => exam, path: id => `/exams/${id}`,
    async before(calls, id) {
      const now = await read<{ exam: { collectionId: string; title: string; minutes: number; passPercent: number; sections: object[] } }>(calls, `/exams/${id}`)
      return now && put(`/exams/${id}`, pick(now.exam, 'collectionId', 'title', 'minutes', 'passPercent', 'sections'))
    },
  },
  write_lesson: lessonDraft(({ pages }) => (pages as { id: string }[]).map(page => page.id)),
  correct_page: lessonDraft(({ page }, pages) => pages.slice(page as number - 1, page as number).map(({ id }) => id)),
}

/** What a tool that others would notice does, in the names of those it is about. */
type Proposal = Pick<AssistantChange, 'act' | 'item'> & { whom?: string; role?: string; names?: Partial<AssistantChange['names']>; parts?: string[] }
const proposals: Record<string, (input: never) => Proposal> = {
  publish: ({ kind, id, withdraw, parts }: { kind: AssistantItemKind | 'guide'; id: string; withdraw?: boolean; parts?: { id: string }[] }) =>
    ({ act: withdraw ? 'withdrew' : 'published', item: { kind: kind === 'guide' ? 'learning' : kind, id }, parts: parts?.map(part => part.id) }),
  set_access({ place, give, take, open, refuse }: { place: string; give?: { to: string; role: string; until: number | null }; take?: { from: string; role: string }; open?: { opening: 'free' | 'given' | null }; refuse?: { member: string } }) {
    const item = { kind: 'organization' as const, id: place }
    if (give) return { act: 'gave_role', item, whom: give.to, role: give.role, names: { until: give.until } }
    if (take) return { act: 'took_role', item, whom: take.from, role: take.role }
    return open ? { act: open.opening === 'free' ? 'opened' : open.opening === 'given' ? 'closed' : 'follows', item } : { act: 'refused', item, whom: refuse!.member }
  },
  save_group({ groupId, name, add, remove }: { groupId?: string; name?: string; add?: string; remove?: string }) {
    const item = groupId ? { kind: 'group' as const, id: groupId } : null
    if (!item) return { act: 'group_created', item, names: { item: name! } }
    if (name !== undefined) return { act: 'group_renamed', item, names: { item: name } }
    return add === undefined ? { act: 'group_removed', item, whom: remove! } : { act: 'group_added', item, whom: add }
  },
  save_settings: ({ section, value, expected }: { section: string; value: unknown; expected: unknown }) => ({ act: 'settings_saved', item: null, names: { item: JSON.stringify(value), section, before: JSON.stringify(expected) } }),
}
/** The kinds of resources as the assistant's changes name them. */
const itemKinds: Record<string, AssistantItemKind> = { collection: 'course', set: 'practice_set', space: 'person' }

type Row = Pick<AssistantChange, 'id' | 'act' | 'state'> & { itemKind: AssistantItemKind | null; itemId: string | null; names: string; undoable: number }
export const changeFields = "change.id, change.act, change.state, change.item_kind AS itemKind, change.item_id AS itemId, change.names, change.undo IS NOT NULL AS undoable"
export const changeOf = ({ itemKind, itemId, names, undoable, ...row }: Row): AssistantChange =>
  ({ ...row, item: itemKind && itemId ? { kind: itemKind, id: itemId } : null, names: JSON.parse(names) as AssistantChange['names'], undo: undoable === 1 && row.state === 'done' })
/** Where the drafts of each kind are. */
const tables = { course: 'collections', learning: 'learnings', module: 'learning_modules', lecture: 'learning_lectures', practice_set: 'practice_sets', exam: 'collection_exams' } as const
/** Change `change` is of a run of the member's. */
const mine = `change.organization_id = ?1 AND change.run_id IN (SELECT id FROM assistant_runs WHERE organization_id = ?1 AND member_id = ${actingMember})`

/** What the assistant changed for its member, and what it proposes (design/platform/assistant.md#how-it-works). */
export class AssistantChanges extends ScopedRepository {
  private async named(ids: readonly string[]) {
    const { results } = await this.prepare(`SELECT value AS id, ${kindOf('value')} AS kind, ${resourceName('value', kindOf('value'))} AS name FROM json_each(?3)`, JSON.stringify(ids)).all<{ id: string; kind: string | null; name: string | null }>()
    return new Map(results.map(row => [row.id, row]))
  }

  private async one(id: string) {
    const row = await this.prepare(`SELECT ${changeFields} FROM assistant_changes change WHERE ${mine} AND change.id = ?3`, id).first<Row>()
    return row && changeOf(row)
  }

  /** Names the stored files that change `id` puts back, for as long as it can. */
  private shows(id: string, { calls }: Undo, files: Draft['files']) {
    return this.prepare(`INSERT INTO assistant_change_files (organization_id, change_id, key) SELECT ?1, change.id, file.value FROM assistant_changes change, json_each(?4) file WHERE ${mine} AND change.id = ?3
      ON CONFLICT DO NOTHING`, id, JSON.stringify(files ? calls.flatMap(({ body }) => body ? files(body) : []) : []))
  }

  private async add(run: string, change: Pick<AssistantChange, 'act' | 'state' | 'item' | 'names'>, { undo = null, files, proposal = null }: { undo?: Undo | null; files?: Draft['files']; proposal?: object | null }) {
    const id = newId()
    const added = this.prepare(`INSERT INTO assistant_changes (organization_id, id, run_id, position, act, item_kind, item_id, names, state, undo, proposal)
      SELECT ?1, ?3, run.id, (SELECT COUNT(*) FROM assistant_changes WHERE organization_id = ?1 AND run_id = ?4), ?5, ?6, ?7, ?8, ?9, ?10, ?11 FROM assistant_runs run WHERE run.organization_id = ?1 AND run.id = ?4 AND run.member_id = ${actingMember}`,
    id, run, change.act, change.item?.kind ?? null, change.item?.id ?? null, JSON.stringify(change.names), change.state, undo && JSON.stringify(undo), proposal && JSON.stringify(proposal))
    await this.db.batch([added, ...undo ? [this.shows(id, undo, files)] : []])
    return (await this.one(id))!
  }

  /**
   * Makes a draft's change with `call`, and keeps what puts it back. A record a run changes more than once is one change,
   * which goes back to how it was before the first.
   */
  async drafted(run: string, tool: string, input: Input, calls: AgentCalls, call: () => Promise<ToolAnswer>): Promise<{ answer: ToolAnswer; changes: AssistantChange[] }> {
    if (tool === 'order_syllabus') return this.ordered(run, input.learningId as string, calls, call)
    const draft = drafts[tool]
    if (!draft) return { answer: await call(), changes: [] }
    const given = draft.id(input)
    const restore = given && draft.before ? await draft.before(calls, given, input) : null
    const answer = await call()
    if (answer.status >= 400) return { answer, changes: [] }
    const saved = draft.saved(answer.body as never)
    const id = given ?? saved.id
    const known = await this.known(run, id)
    const added = tool === 'save_practice_set' && restore ? { ...restore, body: { ...restore.body as SetBody, removed: (answer.body as { questionIds: string[] }).questionIds.filter(question => !(restore.body as SetBody).questions.some(old => old.id === question)) } } : restore
    if (!known) {
      const name = saved.title ?? (await this.named([id])).get(id)?.name ?? ''
      const undo: Undo | null = given ? added && { calls: [added], revision: saved.revision } : { calls: [{ method: 'DELETE', path: draft.path(id) }], revision: saved.revision, created: true }
      const changes = [await this.add(run, { act: given ? 'changed' : 'created', state: 'done', item: { kind: draft.kind, id }, names: { item: name } }, { undo, files: draft.files })]
      // A learning made with its modules and lectures is as many things, each of which can be taken back.
      const made = (answer.body as { modules?: { module: Made; lectures: Made[] }[] }).modules ?? []
      for (const { module, lectures } of made) for (const [kind, part] of [['module', module], ...lectures.map(lecture => ['lecture', lecture] as const)] as const) {
        changes.push(await this.add(run, { act: 'created', state: 'done', item: { kind, id: part.id }, names: { item: part.title } }, { undo: { calls: [{ method: 'DELETE', path: authoring(`${kind}s`)(part.id) }], revision: part.revision, created: true } }))
      }
      return { answer, changes }
    }
    const undo = known.undo === null ? null : JSON.parse(known.undo) as Undo
    if (undo) {
      const at = undo.calls.findIndex(entry => entry.path === added?.path)
      const steps = undo.created || !added ? undo.calls : at < 0 ? [...undo.calls, added] : undo.calls.map((entry, index) => index === at ? draft.merged?.(entry, added) ?? entry : entry)
      const goesBack: Undo = { ...undo, calls: steps, revision: saved.revision }
      await this.db.batch([this.prepare(`UPDATE assistant_changes AS change SET undo = ?4, names = json_set(names, '$.item', COALESCE(?5, json_extract(names, '$.item'))) WHERE ${mine} AND change.id = ?3`,
        known.id, JSON.stringify(goesBack), saved.title ?? null), this.shows(known.id, goesBack, draft.files)])
    }
    return { answer, changes: [(await this.one(known.id))!] }
  }

  /** The change a run made of record `id`, which its next one joins. */
  private known(run: string, id: string) {
    return this.prepare(`SELECT change.id, change.undo FROM assistant_changes change WHERE ${mine} AND change.run_id = ?3 AND change.item_id = ?4 AND change.state = 'done'`, run, id).first<{ id: string; undo: string | null }>()
  }

  /** Orders a syllabus with `call`, and keeps where its parts stood, which the learning goes back to. */
  private async ordered(run: string, id: string, calls: AgentCalls, call: () => Promise<ToolAnswer>): Promise<{ answer: ToolAnswer; changes: AssistantChange[] }> {
    const before = (await read<{ workspace: LearningWorkspace }>(calls, `/authoring/learnings/${id}`))?.workspace
    const answer = await call()
    if (answer.status >= 400 || !before) return { answer, changes: [] }
    const now = answer.body as Syllabus
    const [was, left] = [arrangementOf(before), arrangementOf(now)]
    if (equal(was, left)) return { answer, changes: [] }
    await this.moved(before, now)
    const known = await this.known(run, id)
    if (!known) return { answer, changes: [await this.add(run, { act: 'changed', state: 'done', item: { kind: 'learning', id }, names: { item: before.learning.title } }, { undo: { calls: [], revision: before.learning.revision, order: { was, left } } })] }
    const undo = known.undo === null ? null : JSON.parse(known.undo) as Undo
    // A learning the run made is taken away whole.
    if (undo && !undo.created) {
      await this.prepare(`UPDATE assistant_changes AS change SET undo = ?4 WHERE ${mine} AND change.id = ?3`, known.id, JSON.stringify({ ...undo, order: { was: undo.order?.was ?? was, left } } satisfies Undo)).run()
    }
    return { answer, changes: [(await this.one(known.id))!] }
  }

  /** A part that only changed its place is, for what undoes an earlier change of it, still as that change left it: at its next revision. */
  private async moved(before: Syllabus, now: Syllabus) {
    const from = new Map([...before.modules, ...before.lectures].map(({ id, revision }) => [id, revision]))
    const parts = [...now.modules, ...now.lectures].filter(({ id, revision }) => from.has(id) && from.get(id) !== revision).map(({ id, revision }) => ({ id, from: from.get(id), to: revision }))
    await this.prepare(`UPDATE assistant_changes AS change SET undo = json_set(change.undo, '$.revision', part.value ->> 'to') FROM json_each(?3) part
      WHERE ${mine} AND change.state = 'done' AND change.undo IS NOT NULL AND change.item_id = part.value ->> 'id' AND change.undo ->> '$.revision' = part.value ->> 'from'`, JSON.stringify(parts)).run()
  }

  /** Keeps what a tool would change of what others see, for the person to carry out: once, however often a run proposes it. */
  async proposed(run: string, tool: string, input: Input): Promise<AssistantChange> {
    const proposal = { tool, input }
    const same = await this.prepare(`SELECT ${changeFields} FROM assistant_changes change WHERE ${mine} AND change.run_id = ?3 AND change.proposal = ?4`, run, JSON.stringify(proposal)).first<Row>()
    if (same) return changeOf(same)
    const { act, item, whom, role, names = {}, parts = [] } = proposals[tool]!(input as never)
    const found = await this.named([...item ? [item.id] : [], ...whom ? [whom] : [], ...parts])
    const about = item && found.get(item.id)
    const roleName = role && await this.prepare('SELECT name FROM roles WHERE id = ?3 AND (organization_id IS NULL OR organization_id = ?1) AND ?2 IS NOT NULL', role).first<string>('name')
    return this.add(run, {
      act, state: 'waiting', item: item && { ...item, kind: about?.kind ? itemKinds[about.kind] ?? about.kind as AssistantItemKind : item.kind },
      names: { ...names, item: names.item ?? about?.name ?? '', ...whom && { who: found.get(whom)?.name ?? whom }, ...role && { role: { id: role, name: roleName ?? role } }, ...parts.length > 0 && { parts: parts.map(part => found.get(part)?.name ?? '') } },
    }, { proposal })
  }

  /** What a waiting change would do; null when it no longer waits. */
  async waiting(id: string) {
    const kept = await this.prepare(`SELECT change.proposal FROM assistant_changes change WHERE ${mine} AND change.id = ?3 AND change.state = 'waiting'`, id).first<string>('proposal')
    return kept === null ? null : JSON.parse(kept) as { tool: string; input: Input }
  }

  /** Moves a change from one state to another; the change as it is then, null when it was not there or in another state. */
  async move(id: string, from: AssistantChange['state'], to: AssistantChange['state']) {
    const moved = await this.prepare(`UPDATE assistant_changes AS change SET state = ?5 WHERE ${mine} AND change.id = ?3 AND change.state = ?4 RETURNING id`, id, from, to).all()
    return moved.results.length ? this.one(id) : null
  }

  /** Whether nobody has touched a record since it stood at `revision`, and nothing was put in it. */
  private async untouched(kind: AssistantItemKind, id: string, revision: number) {
    const table = tables[kind as keyof typeof tables]
    const held = { learning: 'learning_modules WHERE organization_id = ?1 AND learning_id = ?3', module: 'learning_lectures WHERE organization_id = ?1 AND module_id = ?3' }[kind as 'learning' | 'module']
    return !await this.prepare(`SELECT 1 FROM ${table} WHERE organization_id = ?1 AND ?2 IS NOT NULL AND id = ?3 AND (revision <> ?4 ${held ? `OR EXISTS (SELECT 1 FROM ${held})` : ''})`, id, revision).first()
  }

  /** Puts a draft back as it was before the change, unless it moved on since; what stood in the way, or the change undone. */
  async undo(id: string, calls: AgentCalls): Promise<AssistantChange | 'moved' | null> {
    const kept = await this.prepare(`SELECT change.undo, change.state, change.item_kind AS kind, change.item_id AS item FROM assistant_changes change WHERE ${mine} AND change.id = ?3 AND change.state IN ('done', 'undone') AND change.undo IS NOT NULL`, id).first<{ undo: string; kind: AssistantItemKind; item: string; state: AssistantChange['state'] }>()
    if (!kept) return null
    if (kept.state === 'undone') return this.one(id)
    const { calls: steps, revision, created, order } = JSON.parse(kept.undo) as Undo
    const syllabus = `/authoring/learnings/${kept.item}`
    const standing = order && (await read<{ workspace: LearningWorkspace }>(calls, syllabus))?.workspace
    // Asked before anything is put back: somebody may have moved its parts since.
    if (order && (!standing || !equal(shared(arrangementOf(standing), order.left), shared(order.left, arrangementOf(standing))))) return 'moved'
    const made = created ? { kind: kept.kind, id: kept.item } : null
    let at = revision
    for (const { body, ...step } of steps) {
      if (made && !await this.untouched(made.kind, made.id, at)) return 'moved'
      const { status, body: answer } = await calls.json({ ...step, ...!made && { body: { ...body as object, revision: at } } })
      // What went with what held it needs no undoing.
      if (status === 404 && made) break
      if (status >= 400) return 'moved'
      at = revisionOf(answer) ?? at
    }
    if (order && standing) {
      const { status, body } = await calls.json(put(`${syllabus}/syllabus`, arrangedAs(order.was, standing)))
      if (status >= 400) return 'moved'
      await this.moved(standing, body as Syllabus)
    }
    return this.move(id, 'done', 'undone')
  }
}
/** The revision a save answered, of the record under whichever name, or of a lesson. */
const revisionOf = (answer: unknown) => answer === null ? undefined : (answer as { revision?: number }).revision ?? (Object.values(answer as Record<string, { revision?: number }>)[0])?.revision
