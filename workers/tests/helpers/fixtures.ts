import { env } from 'cloudflare:workers'
import { newId, QuestionType, type AuditEvent, type Question } from '@testready/shared'
import { account, api, call, json, manage, session, sessionToken } from './api'

/** Account roles and grants set up directly in D1, so a test can start from the access it is about. */
export interface AccountSetup {
  role?: 'learner' | 'manager' | 'owner'
  /** Learner permissions granted to the account itself. */
  permissions?: string[]
  /** Account-wide staff permissions. */
  management?: string[]
}

export interface TestAccount {
  cookie: string
  id: string
  /** The raw session token, as a repository sees it. */
  token: string
}

/** Signs in a new account for `subject` and gives it the requested role and grants. */
export async function signedIn(subject: string, { role, permissions = [], management = [] }: AccountSetup = {}): Promise<TestAccount> {
  const cookie = await session(subject)
  const { id } = await account(cookie)
  const statements = [
    env.DB.prepare('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)').bind(id, JSON.stringify(permissions)),
    env.DB.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)').bind(id, JSON.stringify(management)),
  ]
  if (role) statements.push(env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, id))
  await env.DB.batch(statements)
  return { cookie, id, token: sessionToken(cookie) }
}

export const owner = (subject = 'owner') => signedIn(subject, { role: 'owner' })

export async function tokenDigest(token: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function accessRevision(id: string) {
  return (await env.DB.prepare('SELECT access_revision FROM users WHERE id = ?').bind(id).first<number>('access_revision'))!
}

export const sql = (query: string, ...args: unknown[]) => env.DB.prepare(query).bind(...args).run()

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
  await expectNoContent(manage(cookie, `/groups/${id}`, 'PUT', { name }))
  if (permissions.length) await expectSaved(manage(cookie, `/groups/${id}/permissions`, 'PUT', { permissions, revision: 0 }))
  for (const member of members) await expectNoContent(manage(cookie, `/groups/${id}/members/${member}`, 'PUT'))
  return id
}

export const generation = { source: 'A series circuit provides one current path.', sourceName: '', typeCounts: { single_choice: 2 }, difficulty: 'medium' }


/** One generated question of each type, normalized by the application. */
export async function mixedQuestions(cookie: string): Promise<Question[]> {
  const typeCounts = { single_choice: 1, multi_choice: 1, true_false: 1, fill_blank: 1, short_answer: 1 }
  return (await json(await call(`${api}/tools/generate`, { cookie, method: 'POST', body: { ...generation, typeCounts } }))).questions
}

export interface Practice {
  collection: string
  resource: string
  questions: Question[]
}

/** Publishes `questions` as a practice resource in a new published collection, through the staff API. */
export async function publishedPractice(cookie: string, questions: Question[], audience: { groupIds?: string[]; title?: string } = {}): Promise<Practice> {
  const collection = newId()
  const resource = newId()
  const groupIds = audience.groupIds ?? []
  await expectSaved(manage(cookie, `/collections/${collection}`, 'PUT', {
    title: audience.title ?? 'Practice collection', audience: groupIds.length ? 'groups' : 'signed_in', groupIds, revision: null,
  }))
  await expectSaved(manage(cookie, `/resources/${resource}`, 'PUT', { collectionId: collection, title: 'Practice set', questions, revision: null }))
  await expectSaved(manage(cookie, `/resources/${resource}/publish`, 'POST', { revision: 0 }))
  await expectSaved(manage(cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }))
  return { collection, resource, questions }
}

async function expectNoContent(response: Promise<Response>) {
  const resolved = await response
  if (resolved.status !== 204) throw new Error(`Expected 204 but received ${resolved.status}: ${await resolved.text()}`)
}

/** Checks that a write answered the record it saved. */
async function expectSaved(response: Promise<Response>) {
  const resolved = await response
  if (resolved.status !== 200) throw new Error(`Expected 200 but received ${resolved.status}: ${await resolved.text()}`)
  await resolved.body?.cancel()
}

export const question = (stem = 'Original question'): Question =>
  ({ id: newId(), type: QuestionType.SingleChoice, stem, options: ['First', 'Second'], answer: 'B', analysis: 'Explanation' })

/** Starts a practice attempt at a new path and returns the path and the attempt. */
export async function startAttempt(cookie: string, set: { slug: string; version: number }) {
  const path = `${api}/practice/attempts/${newId()}`
  const { attempt } = await json(await call(path, { cookie, method: 'PUT', body: set }))
  return { path, attempt, id: path.split('/').at(-1)! }
}

/** Sends an attempt command and returns the updated attempt. */
export function command(cookie: string, path: string, expectedRevision: number, action: unknown, mutationId: string = newId()) {
  return call(path, { cookie, method: 'PATCH', body: { expectedRevision, mutationId, action } })
}

/** Answers the first four mixed questions (single choice wrongly) and moves to the short answer; returns the revision. */
export async function reachShortAnswer(cookie: string, path: string, questions: Question[]) {
  let revision = 0
  for (const [position, option] of ['B', 'CA', 'B', 'ＯＨＭ。'].entries()) {
    revision = (await json(await command(cookie, path, revision, { type: 'answer', questionId: questions[position]!.id, option }))).attempt.revision
    revision = (await json(await command(cookie, path, revision, { type: 'move', position: position + 1 }))).attempt.revision
  }
  return revision
}
