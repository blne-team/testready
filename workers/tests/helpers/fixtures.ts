import { env } from 'cloudflare:workers'
import { item, learnerQuotaDefaults, newId, practiceSetRequests, type AttemptReviewPage, type AuditEvent, type PracticeSetChanges, type SavedQuestion, type ItemInput, type ItemResponse, type LearnerQuotas, type Question } from '@testready/shared'
import { digest } from '../../src/platform/digest'
import type { AccountScope } from '../../src/platform/request'
import { account, api, call, directSession, expectStatus, json, manage, session, sessionToken } from './api'

/** The learner grants of the Search tutor, and of practice. */
export const searching = ['search.view', 'search.explain']
export const practising = ['practice.view', 'practice.submit', 'practice.answers']

/** Account roles and grants set up directly in D1, so a test can start from the access it is about. */
export interface AccountSetup {
  role?: 'learner' | 'manager' | 'owner'
  /** Learner permissions granted to the account itself. */
  permissions?: string[]
  /** Account-wide staff permissions. */
  management?: string[]
  /** Signs in through the real passkey ceremony, for tests about the account's sign-in methods. */
  passkey?: boolean
}

export interface TestAccount {
  cookie: string
  id: string
  /** The digest of the session token, as the session is stored. */
  digest: string
}

/**
 * Signs in an account for `subject` (a new one the first time in a test) and gives it the requested role and grants. It
 * skips the sign-in ceremonies, which the identity tests cover, since every other test only needs a signed-in session.
 */
export async function signedIn(subject: string, { role, permissions = [], management = [], passkey }: AccountSetup = {}): Promise<TestAccount> {
  const { id, cookie } = passkey ? await ceremonySession(subject) : await directSession(subject)
  const statements = [
    env.DB.prepare('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)').bind(id, JSON.stringify(permissions)),
    env.DB.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)').bind(id, JSON.stringify(management)),
  ]
  if (role) statements.push(env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, id))
  await env.DB.batch(statements)
  return { cookie, id, digest: await digest(sessionToken(cookie)) }
}

export const owner = (subject = 'owner', setup: Omit<AccountSetup, 'role'> = {}) => signedIn(subject, { ...setup, role: 'owner' })

async function ceremonySession(subject: string) {
  const cookie = await session(subject)
  return { id: (await account(cookie)).id, cookie }
}

/** The scope a repository acts in for `account`'s session, as a request gives it, on database `db`. */
export const scopeOf = (account: TestAccount, db: D1Database = env.DB): AccountScope =>
  ({ db, actor: account.id, session: Promise.resolve(account.digest) })

export async function accessRevision(id: string) {
  return (await env.DB.prepare('SELECT access_revision FROM users WHERE id = ?').bind(id).first<number>('access_revision'))!
}

export const sql = (query: string, ...args: unknown[]) => env.DB.prepare(query).bind(...args).run()

/** Gives account `userId` quotas of its own: the site's defaults with `quotas` in their place. */
export const ownQuotas = (userId: string, quotas: Partial<LearnerQuotas>) => {
  const { fileBytes, textBytes, learnings, boards, answerChars } = { ...learnerQuotaDefaults, ...quotas }
  return sql(`INSERT INTO account_quotas (user_id, file_bytes, text_bytes, learnings, boards, answer_chars) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET file_bytes = excluded.file_bytes, text_bytes = excluded.text_bytes, learnings = excluded.learnings,
      boards = excluded.boards, answer_chars = excluded.answer_chars`, userId, fileBytes, textBytes, learnings, boards, answerChars)
}

/**
 * A value for a field the site keeps unique, such as a group, profile or skill name or an email's local part: `label`
 * with the random end of a new id, since every test in a file shares its database. A kebab-case label stays a valid
 * tutor skill name.
 */
export const unique = (label: string) => `${label}-${newId().replaceAll('-', '').slice(-10)}`

/** The last audit entry recorded before the current test started; the setup marks it before each test. */
let auditMark = 0
export async function markAudit() {
  auditMark = (await env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM manager_audit').first<number>('id'))!
}

/**
 * The audit entries the current test recorded, as the account of `cookie` reads them, newest first. Unless `joins`,
 * without the `account.joined` entries of the accounts the test signed in, which every account records when it claims
 * its invitation.
 */
export async function auditEvents(cookie: string, { joins = false } = {}): Promise<AuditEvent[]> {
  const { events }: { events: AuditEvent[] } = await json(await manage(cookie, '/audit'))
  return events.filter(event => event.id > auditMark && (joins || event.action !== 'account.joined'))
}

/** The actions of `auditEvents`, newest first. */
export const auditActions = async (cookie: string, options?: { joins?: boolean }) => (await auditEvents(cookie, options)).map(event => event.action)

/** Grants learner permissions directly to account `id`. */
export const grant = (id: string, ...permissions: string[]) =>
  sql('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)', id, JSON.stringify(permissions))

/** The `count` column of the first row `query` returns. */
export const count = async (query: string, ...args: unknown[]) => (await env.DB.prepare(query).bind(...args).first<number>('count'))!

export const ids = (rows: { id: string }[]) => rows.map(row => row.id)

/**
 * Creates a learner group with a permission policy and members through the staff API, as an owner account kept for
 * group administration. Members must be learners or managers.
 */
export async function group(name: string, permissions: string[] = [], members: string[] = []) {
  const id = newId()
  const { cookie } = await signedIn('group-administrator', { role: 'owner' })
  await expectStatus(manage(cookie, `/groups/${id}`, 'PUT', { name }), 204)
  if (permissions.length) await expectStatus(manage(cookie, `/groups/${id}/permissions`, 'PUT', { permissions, revision: 0 }), 200)
  for (const member of members) await expectStatus(manage(cookie, `/groups/${id}/members`, 'POST', { account: member }), 204)
  return id
}

export const generation = { source: 'A series circuit provides one current path.', sourceName: '', typeCounts: { single_choice: 2 }, difficulty: 'medium' }

/** A question of a practice set with a new id: `written` read as an import reads it. */
export const asQuestion = (written: ItemInput): Question => ({ id: newId(), item: item.parse(written) })

/** A choice of options `texts`, the ones at `correct` right; `multiple` lets the learner choose several. */
export const choiceItem = (prompt: string, texts: string[], correct: number[], multiple = false, explanation = ''): ItemInput =>
  ({ prompt, explanation, interaction: { kind: 'choice', multiple, options: texts.map((text, index) => ({ text, correct: correct.includes(index) })) } })

/** Responses to a question: options chosen by letter (`'AC'`), blanks typed, or a written answer. */
export const choose = (letters: string): ItemResponse => ({ kind: 'choice', selected: [...letters.toLowerCase()].sort() })
export const typed = (...values: string[]): ItemResponse => ({ kind: 'textEntry', values })
export const written = (text: string): ItemResponse => ({ kind: 'extendedText', text })

/** One question of each form, as the application stores them; the written answer is judged by the model. */
export const mixedQuestions = (): Question[] => [
  asQuestion(choiceItem('What is constant in a series circuit?', ['Current', 'Power'], [0], false, 'One path carries one current.')),
  asQuestion(choiceItem('Which statements describe a series circuit?', ['One path', 'Two paths', 'Equal current'], [0, 2], true)),
  asQuestion(choiceItem('A series circuit has parallel paths.', ['True', 'False'], [1])),
  asQuestion({ prompt: 'The unit of resistance is the ___.', interaction: { kind: 'textEntry', blanks: [{ accepted: ['ohm'] }] } }),
  asQuestion({ prompt: 'Why must a circuit be closed?', interaction: { kind: 'extendedText', reference: 'A closed path is needed.' } }),
]

/**
 * A practice set save request (`practiceSetBatch`) that writes `questions` at their positions in one request, as the
 * editor's first save of a set does; a set learners practise unless `examOnly`.
 */
export const practiceSetSave = ({ questions, examOnly = false, ...draft }: {
  collectionId: string; title: string; examOnly?: boolean; questions: { id: string; item: ItemInput }[]; revision: number | null
}) => ({ ...draft, examOnly, questions: questions.map((question, position) => ({ ...question, position })), moved: [], removed: [] })

export interface Practice {
  collection: string
  slug: string
  questions: Question[]
}

/** Publishes `questions` as a practice set in a new published collection, through the staff API; an exam-only set with `examOnly`. */
export async function publishedPractice(cookie: string, questions: Question[], audience: { groupIds?: string[]; title?: string; examOnly?: boolean } = {}): Promise<Practice> {
  const collection = newId()
  const slug = newId()
  const groupIds = audience.groupIds ?? []
  await expectStatus(manage(cookie, `/collections/${collection}`, 'PUT', {
    title: audience.title ?? 'Practice collection', audience: groupIds.length ? 'groups' : 'signed_in', groupIds, revision: null,
  }), 200)
  // The set is saved in the requests the editor sends (`practiceSetRequests`), each at the revision the one before answered.
  const { questions: positioned } = practiceSetSave({ collectionId: collection, title: 'Practice set', questions, revision: null })
  let revision: number | null = null
  for (const request of practiceSetRequests({ collectionId: collection, title: 'Practice set', examOnly: audience.examOnly ?? false }, { questions: positioned as PracticeSetChanges['questions'], moved: [], removed: [] })) {
    revision = (await json(await manage(cookie, `/practice-sets/${slug}`, 'PUT', { ...request, revision }))).practiceSet.revision
  }
  await expectStatus(manage(cookie, `/practice-sets/${slug}/publish`, 'POST', { revision }), 200)
  await expectStatus(manage(cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  return { collection, slug, questions }
}

export const question = (prompt = 'Original question'): Question => asQuestion(choiceItem(prompt, ['First', 'Second'], [1], false, 'Explanation'))

/**
 * Sends the request that starts practice attempt `id` with `body`: a set's release, and the mode or the lecture whose
 * checkpoint it is. The attempt's path and id, and the response.
 */
export function attemptStart(cookie: string, body: object, id = newId()) {
  const path = `${api}/practice/attempts/${id}`
  return { path, id, response: call(path, { cookie, method: 'PUT', body }) }
}

/** Starts a practice attempt of `set` at a new path: its path and id, and the attempt. */
export async function startAttempt(cookie: string, set: { slug: string; version: number }) {
  const { path, id, response } = attemptStart(cookie, set)
  return { path, id, attempt: (await json(await response)).attempt }
}

/**
 * Every question of a finished attempt's review, read page by page as the browser reads it, from the attempt's address
 * `path`; a `SavedQuestion` each.
 */
export async function reviewOf(cookie: string, path: string) {
  const questions: SavedQuestion[] = []
  let cursor: string | null = null
  do {
    const page: AttemptReviewPage = await json(await call(`${path}/review${cursor === null ? '' : `?cursor=${cursor}`}`, { cookie }))
    for (const question of page.questions) {
      if (question.state !== 'available') throw new Error(`Question ${question.position} is unavailable`)
      questions.push(question)
    }
    cursor = page.nextCursor
  } while (cursor !== null)
  return questions
}

/** Sends an attempt command and returns the updated attempt. */
export function command(cookie: string, path: string, expectedRevision: number, action: unknown, mutationId: string = newId()) {
  return call(path, { cookie, method: 'PATCH', body: { expectedRevision, mutationId, action } })
}

/** Answers the first four mixed questions (single choice wrongly) and moves to the written answer; returns the revision. */
export async function reachShortAnswer(cookie: string, path: string, questions: Question[]) {
  let revision = 0
  for (const [position, response] of [choose('B'), choose('CA'), choose('B'), typed('ＯＨＭ。')].entries()) {
    revision = (await json(await command(cookie, path, revision, { type: 'answer', questionId: questions[position]!.id, response }))).attempt.revision
    revision = (await json(await command(cookie, path, revision, { type: 'move', position: position + 1 }))).attempt.revision
  }
  return revision
}
