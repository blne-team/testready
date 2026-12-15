import { env } from 'cloudflare:workers'
import { newId } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import {
  collectionAccess, collectionStaffAccess, groupStaffAccess, learningAccess, liveAccount, ownerRole, siteStaffAccess,
} from '../src/platform/access-sql'
import { account } from './helpers/api'
import { signedIn, sql, type AccountSetup, type TestAccount } from './helpers/fixtures'

/**
 * Every read and write rechecks access in SQL with the predicates of `platform/access-sql.ts`, so a change to an account
 * applies to its next statement, also one that commits a request that started before the change. These tests evaluate
 * each predicate for one account in each state that decides it; the feature tests check that their routes use them.
 */
describe('access predicates', () => {
  it('admit an account exactly as its session, status, role, grants and memberships allow', async () => {
    const [granting, other, audience, assigned] = [newId(), newId(), newId(), newId()]
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO learner_groups (id, name, permissions) VALUES (?1, ?1, '["practice.view","practice.submit"]'), (?2, ?2, '[]')`)
        .bind(granting, other),
      env.DB.prepare(`INSERT INTO collections (id, title, audience, published_at) VALUES (?1, 'Audience', 'groups', 1), (?2, 'Assigned', 'signed_in', 1)`)
        .bind(audience, assigned),
      env.DB.prepare('INSERT INTO collection_groups (collection_id, group_id) VALUES (?, ?)').bind(audience, granting),
    ])
    const member = (who: TestAccount, groupId = granting) => sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', groupId, who.id)
    const groupGrants = (who: TestAccount, groupId: string, permissions: string[]) => sql(
      'INSERT INTO management_grants (user_id, group_id, permission) SELECT ?, ?, value FROM json_each(?)', who.id, groupId, JSON.stringify(permissions))

    /** What each column asks, as the condition of a live account. */
    const columns = {
      learn: learningAccess('practice.write'),
      audience: `EXISTS (SELECT 1 FROM collections c WHERE c.id = '${audience}' AND ${collectionAccess('actor.id')})`,
      site: siteStaffAccess('content.write'),
      group: groupStaffAccess('groups.write', `'${granting}'`),
      collection: collectionStaffAccess('content.read', `'${assigned}'`),
      owner: ownerRole,
    }
    type Column = keyof typeof columns | 'session'
    const everything: Column[] = ['session', 'learn', 'audience', 'site', 'group', 'collection', 'owner']
    const staffGrants = ['groups.read', 'groups.write', 'content.read', 'content.write']

    /** Each state: the account as signed in, a change made after, and the columns that admit it. */
    const states: { name: string; setup?: AccountSetup; change?: (who: TestAccount) => Promise<unknown>; allows: Column[] }[] = [
      { name: 'a learner without grants', allows: ['session'] },
      { name: 'a learner granted directly', setup: { permissions: ['practice.view', 'practice.submit'] }, allows: ['session', 'learn'] },
      { name: 'a learner with half the grants', setup: { permissions: ['practice.view'] }, allows: ['session'] },
      { name: 'a member of a granting group', change: who => member(who), allows: ['session', 'learn', 'audience'] },
      { name: 'a member of another group', change: who => member(who, other), allows: ['session'] },
      { name: 'a learner holding staff grants', setup: { management: staffGrants }, allows: ['session'] },
      { name: 'a manager with site grants', setup: { role: 'manager', management: staffGrants }, allows: ['session', 'site', 'group', 'collection'] },
      { name: 'a manager without grants', setup: { role: 'manager' }, allows: ['session'] },
      { name: 'a manager with grants for the group', setup: { role: 'manager' },
        change: who => groupGrants(who, granting, ['groups.read', 'groups.write']), allows: ['session', 'group'] },
      { name: 'a manager with grants for another group', setup: { role: 'manager' },
        change: who => groupGrants(who, other, ['groups.read', 'groups.write']), allows: ['session'] },
      { name: 'a manager with a group grant but not its read grant', setup: { role: 'manager', management: ['groups.read'] },
        change: who => groupGrants(who, granting, ['groups.write']), allows: ['session'] },
      { name: 'a manager assigned the collection', setup: { role: 'manager' }, allows: ['session', 'collection'],
        change: who => sql("INSERT INTO collection_management_grants (user_id, collection_id, permission) VALUES (?, ?, 'content.read')", who.id, assigned) },
      { name: 'a learner assigned the collection', allows: ['session'],
        change: who => sql("INSERT INTO collection_management_grants (user_id, collection_id, permission) VALUES (?, ?, 'content.read')", who.id, assigned) },
      { name: 'an owner without grants', setup: { role: 'owner' }, allows: ['session', 'learn', 'site', 'group', 'collection', 'owner'] },
      { name: 'an owner demoted to manager', setup: { role: 'owner', management: ['content.read'] },
        change: who => sql("UPDATE users SET role = 'manager' WHERE id = ?", who.id), allows: ['session', 'collection'] },
      ...Object.entries<(who: TestAccount) => Promise<unknown>>({
        'a suspended account': who => sql("UPDATE users SET status = 'suspended' WHERE id = ?", who.id),
        'a revoked session': who => sql('DELETE FROM sessions WHERE token_digest = ?', who.digest),
        'an expired session': who => sql('UPDATE sessions SET expires_at = ? WHERE token_digest = ?', Date.now() - 1, who.digest),
        'a session moved to another account': async who => sql('UPDATE sessions SET user_id = ? WHERE token_digest = ?', (await signedIn('other')).id, who.digest),
      }).map(([name, change]) => ({ name: `an owner in a granting group with ${name}`, setup: { role: 'owner' } as const,
        change: async (who: TestAccount) => { await member(who); await change(who) }, allows: [] })),
    ]

    const admitted = async (who: TestAccount) => {
      const selects = Object.entries(columns).map(([column, condition]) => `${liveAccount('?1', condition, '?2')} AS "${column}"`)
      const row = (await env.DB.prepare(`SELECT ${selects.join(', ')}`).bind(who.id, who.digest).first<Record<string, number>>())!
      const signedInNow = (await account(who.cookie))?.id === who.id
      return everything.filter(column => column === 'session' ? signedInNow : row[column] === 1)
    }
    for (const [index, state] of states.entries()) {
      const who = await signedIn(`access-${index}`, state.setup)
      await state.change?.(who)
      expect(await admitted(who), state.name).toEqual(everything.filter(column => state.allows.includes(column)))
    }
  })
})
