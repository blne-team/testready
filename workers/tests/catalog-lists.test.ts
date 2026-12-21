import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { newId, pageLimits } from '@testready/shared'
import { api, call, json, manage } from './helpers/api'
import { owner, practising, signedIn } from './helpers/fixtures'

/**
 * Every row of a paged list, following each page's `nextCursor` from `first`: the entries of `key` in the order the pages
 * gave them, and how many pages there were.
 */
async function allPages<T>(cookie: string, path: (cursor: string | null) => string, key: string, size: number) {
  const entries: T[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const page: Record<string, unknown> & { nextCursor: string | null } = await json(await call(path(cursor), { cookie }))
    const listed = page[key] as T[]
    expect(listed.length).toBeLessThanOrEqual(size)
    entries.push(...listed)
    cursor = page.nextCursor
    pages++
  } while (cursor)
  return { entries, pages }
}

const query = (path: string) => (cursor: string | null) => cursor ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : path

/**
 * Published collections the signed-in audience reads, each with practice set releases, published exams and published
 * staff learnings, and own learnings of `learner`: more of each than one page holds, with titles whose order differs
 * from creation order and from case.
 */
async function catalog(learnerId: string, count: number) {
  const now = Date.now()
  const collections = Array.from({ length: 3 }, (_, index) => ({ id: newId(), title: ['beta', 'Alpha', 'gamma'][index]! }))
  const statements = collections.map(({ id, title }) =>
    env.DB.prepare("INSERT INTO collections (id, title, audience, published_at) VALUES (?, ?, 'signed_in', ?)").bind(id, title, now))
  const titled = (index: number) => `${['Zeta', 'eta', 'Theta'][index % 3]} ${String(count - index).padStart(3, '0')}`
  for (let index = 0; index < count; index++) {
    const collection = collections[index % collections.length]!.id
    const title = titled(index)
    statements.push(
      env.DB.prepare('INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (?, ?, 1, ?)').bind(collection, newId(), title),
      env.DB.prepare('INSERT INTO collection_exams (id, collection_id, draft, published_revision, publication) VALUES (?2, ?3, ?1, 0, ?1)')
        .bind(JSON.stringify({ title, minutes: 30, passPercent: 50, sections: [] }), newId(), collection),
      env.DB.prepare('INSERT INTO learnings (id, collection_id, owner_id, draft, published_revision, publication) VALUES (?, ?, ?, ?, 0, ?)')
        .bind(newId(), collection, index % 4 ? null : learnerId, JSON.stringify({ title, description: '', references: [] }),
          JSON.stringify({ title, description: '', references: [] })),
    )
  }
  await env.DB.batch(statements)
  return collections
}

const sortedBy = <T>(entries: T[], ...keys: ((entry: T) => string | number)[]) => [...entries].sort((a, b) => {
  for (const key of keys) {
    const [x, y] = [key(a), key(b)]
    const order = typeof x === 'string' ? x.toLowerCase().localeCompare((y as string).toLowerCase(), 'en') : x - (y as number)
    if (order) return order
  }
  return 0
})

describe('catalog lists', () => {
  it('page the practice sets, exams, learnings and collections a learner sees, each row once and in order', async () => {
    const learner = await signedIn('catalog-lists-learner', { permissions: [...practising, 'learning.view', 'learning.create'] })
    const count = Math.max(pageLimits.practiceSets, pageLimits.exams, pageLimits.learnings) + 7
    const collections = await catalog(learner.id, count)

    const sets = await allPages<{ slug: string; title: string; collectionTitle: string }>(learner.cookie, query(`${api}/catalog/sets`), 'sets', pageLimits.practiceSets)
    expect(sets.pages).toBeGreaterThan(1)
    expect(sets.entries).toHaveLength(count)
    // Practice sets keep their byte order of titles.
    expect(sets.entries).toEqual([...sets.entries].sort((a, b) =>
      a.collectionTitle < b.collectionTitle ? -1 : a.collectionTitle > b.collectionTitle ? 1 : a.title < b.title ? -1 : a.title > b.title ? 1 : a.slug < b.slug ? -1 : 1))
    const one = sets.entries.at(-1)!
    expect(await json(await call(`${api}/catalog/sets?set=${one.slug}`, { cookie: learner.cookie }))).toEqual({ sets: [expect.objectContaining({ slug: one.slug })], nextCursor: null })
    expect((await call(`${api}/catalog/sets?cursor=not-a-cursor`, { cookie: learner.cookie })).status).toBe(400)

    const exams = await allPages<{ id: string; title: string; collectionTitle: string }>(learner.cookie, query(`${api}/exams`), 'exams', pageLimits.exams)
    expect(exams.pages).toBeGreaterThan(1)
    expect(exams.entries).toEqual(sortedBy(exams.entries, exam => exam.collectionTitle, exam => exam.title))
    expect(new Set(exams.entries.map(exam => exam.id)).size).toBe(count)

    const home = await json(await call(`${api}/learning`, { cookie: learner.cookie }))
    expect(home.learnings).toHaveLength(pageLimits.learnings)
    expect(home.collections.map((collection: { title: string }) => collection.title)).toEqual(['Alpha', 'beta', 'gamma'])
    expect(home.nextCollectionsCursor).toBeNull()
    const learnings = [...home.learnings]
    let cursor: string | null = home.nextCursor
    while (cursor) {
      const page = await json(await call(`${api}/learning/learnings?cursor=${encodeURIComponent(cursor)}`, { cookie: learner.cookie }))
      learnings.push(...page.learnings)
      cursor = page.nextCursor
    }
    expect(new Set(learnings.map(learning => learning.id)).size).toBe(count)
    expect(learnings).toEqual(sortedBy(learnings, learning => learning.collectionTitle, learning => learning.collectionId,
      learning => learning.owned ? 1 : 0, learning => learning.title))
    expect(collections).toHaveLength(3)
  })

  it('list what a preview member can open before the collection\'s paid sets and exams, across pages', async () => {
    const learner = await signedIn('catalog-lists-preview-member', { permissions: practising })
    const collection = newId()
    const visitors = newId()
    const count = Math.max(pageLimits.practiceSets, pageLimits.exams) + 5
    // The free items have the titles that sort last, so only their being open puts them first.
    const title = (index: number) => index < 3 ? `Zz free ${index}` : `Paid ${String(index).padStart(3, '0')}`
    const sets = Array.from({ length: count }, (_, index) => ({ slug: newId(), title: title(index), free: index < 3 }))
    const exams = Array.from({ length: count }, (_, index) => ({ id: newId(), title: title(index), free: index < 3 }))
    await env.DB.batch([
      env.DB.prepare("INSERT INTO collections (id, title, audience, published_at) VALUES (?, 'Preview order', 'groups', ?)").bind(collection, Date.now()),
      env.DB.prepare("INSERT INTO learner_groups (id, name, permissions) VALUES (?, 'Preview order visitors', '[]')").bind(visitors),
      env.DB.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').bind(visitors, learner.id),
      env.DB.prepare('INSERT INTO collection_preview_groups (collection_id, group_id) VALUES (?, ?)').bind(collection, visitors),
      ...sets.map(set => env.DB.prepare('INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (?, ?, 1, ?)').bind(collection, set.slug, set.title)),
      ...exams.map(exam => env.DB.prepare('INSERT INTO collection_exams (id, collection_id, draft, published_revision, publication) VALUES (?2, ?3, ?1, 0, ?1)')
        .bind(JSON.stringify({ title: exam.title, minutes: 30, passPercent: 50, sections: [] }), exam.id, collection)),
      ...[...sets.filter(set => set.free).map(set => ['practice_set', set.slug]), ...exams.filter(exam => exam.free).map(exam => ['exam', exam.id])]
        .map(([kind, id]) => env.DB.prepare('INSERT INTO collection_preview_items (collection_id, kind, item_id) VALUES (?, ?, ?)').bind(collection, kind, id)),
    ])
    type Listed = { title: string; collectionTitle: string; paid: object | null }
    const ours = (entries: Listed[]) => entries.filter(entry => entry.collectionTitle === 'Preview order').map(entry => [entry.title, entry.paid !== null])
    const expected = [...sets.filter(set => set.free), ...sets.filter(set => !set.free)].map(set => [set.title, !set.free])

    const listedSets = await allPages<Listed>(learner.cookie, query(`${api}/catalog/sets`), 'sets', pageLimits.practiceSets)
    expect(listedSets.pages).toBeGreaterThan(1)
    expect(ours(listedSets.entries)).toEqual(expected)
    const listedExams = await allPages<Listed>(learner.cookie, query(`${api}/exams`), 'exams', pageLimits.exams)
    expect(listedExams.pages).toBeGreaterThan(1)
    expect(ours(listedExams.entries)).toEqual(expected)
  })

  it('page a collection\'s staff learnings for its managers', async () => {
    const staff = await owner('catalog-lists-owner')
    const learner = await signedIn('catalog-lists-staff-learner')
    // A quarter of the learnings in the first of the three collections are its staff learnings: more than a page.
    const [collection] = await catalog(learner.id, 4 * (pageLimits.collectionLearnings + 3))
    const staffLearnings = (await env.DB.prepare('SELECT COUNT(*) AS count FROM learnings WHERE collection_id = ? AND owner_id IS NULL')
      .bind(collection!.id).first<number>('count'))!
    const listed = await allPages<{ id: string; title: string }>(staff.cookie,
      query(`${api}/learning/authoring/collections/${collection!.id}/learnings`), 'learnings', pageLimits.collectionLearnings)
    expect(listed.pages).toBeGreaterThan(1)
    expect(listed.entries).toHaveLength(staffLearnings)
    expect(listed.entries).toEqual(sortedBy(listed.entries, learning => learning.title))
    expect((await manage(staff.cookie, `/collections/${collection!.id}/practice-sets`)).status).toBe(200)
  })
})
