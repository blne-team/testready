import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountPermissions, canLearn, learningOperations, mayManageAccount, permissionPrerequisites, type LearningOperation } from '../src/access.ts'

test('a learning operation takes exactly its permissions, each held with its prerequisites', () => {
  for (const [operation, permissions] of Object.entries(learningOperations) as [LearningOperation, readonly string[]][]) {
    assert.equal(canLearn({ permissions: [...permissions] as never }, operation), true, operation)
    for (const missing of permissions) {
      assert.equal(canLearn({ permissions: permissions.filter(permission => permission !== missing) as never }, operation), false, `${operation} without ${missing}`)
    }
    const granted = permissions.at(-1)! as keyof typeof permissionPrerequisites
    assert.deepEqual(new Set([...(permissionPrerequisites[granted] ?? []), granted]), new Set(permissions), operation)
  }
})

test('prerequisites are permissions that come with their own prerequisites, and none requires itself', () => {
  for (const [permission, required] of Object.entries(permissionPrerequisites) as [keyof typeof permissionPrerequisites, readonly string[]][]) {
    for (const prerequisite of required) {
      assert.ok((accountPermissions as readonly string[]).includes(prerequisite), `${permission} needs ${prerequisite}`)
      assert.notEqual(prerequisite, permission)
      for (const inherited of permissionPrerequisites[prerequisite as keyof typeof permissionPrerequisites] ?? []) {
        assert.ok(required.includes(inherited), `${permission} needs ${prerequisite}, which needs ${inherited}`)
      }
    }
  }
})

test('staff manage learners, only the owner manages managers, and nobody manages their own account', () => {
  const owner = { id: 'owner', role: 'owner' } as const
  const manager = { id: 'manager', role: 'manager' } as const
  const learner = { id: 'learner', role: 'learner' } as const
  assert.equal(mayManageAccount(manager, learner), true)
  assert.equal(mayManageAccount(manager, { id: 'other', role: 'manager' }), false)
  assert.equal(mayManageAccount(owner, manager), true)
  assert.equal(mayManageAccount(manager, owner), false)
  assert.equal(mayManageAccount(owner, owner), false)
  assert.equal(mayManageAccount(manager, manager), false)
})
