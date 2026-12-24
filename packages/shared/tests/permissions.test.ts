import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { effectivePermissions, permissions, permissionsNeeded, type Permission } from '../src/index.ts'

const all = Object.keys(permissions) as Permission[]
/** The built-in roles, as the schema creates them. */
const schema = readFileSync(new URL('../../../design/models/schema.sql', import.meta.url), 'utf8')
const roles = new Map([...schema.matchAll(/INSERT INTO role_permissions \(role_id, permission\) SELECT '([\w-]+)', value FROM json_each\('(\[.*?\])'\)/g)]
  .map(([, role, held]) => [role!, JSON.parse(held!) as Permission[]]))

test('a permission needs what its needs need', () => {
  assert.deepEqual(permissionsNeeded('content.audience.write').sort(), ['content.audience.write', 'content.read', 'content.write'])
  assert.deepEqual(permissionsNeeded('practice.explain').sort(), ['practice.answers', 'practice.explain', 'practice.view'])
  assert.deepEqual(permissionsNeeded('audit.view'), ['audit.view'])
})

test('what a permission needs is in the catalogue, and can be given wherever it can', () => {
  for (const name of all) for (const needed of permissionsNeeded(name)) {
    assert.ok(needed in permissions, `${name} needs ${needed}`)
    const given: readonly string[] = permissions[needed].scopes
    assert.ok(permissions[name].scopes.every(scope => given.includes(scope)), `${name} at a scope where ${needed} cannot be given`)
  }
})

test('a permission without what it needs counts for nothing', () => {
  assert.deepEqual(effectivePermissions(new Set<Permission>(['practice.submit', 'content.discover'])), ['content.discover'])
  assert.deepEqual(effectivePermissions(new Set<Permission>(['practice.submit', 'practice.view'])), ['practice.view', 'practice.submit'])
})

test('every built-in role holds known permissions, all of which count', () => {
  assert.ok(roles.size >= 20)
  for (const [role, held] of roles) {
    assert.deepEqual(held.filter(name => !(name in permissions)), [], role)
    assert.deepEqual(effectivePermissions(new Set(held)).sort(), [...held].sort(), role)
  }
})

test('an owner holds every permission that is not for a personal space', () => {
  assert.deepEqual([...roles.get('owner')!].sort(), all.filter(name => permissions[name].class !== 'personal').sort())
  assert.deepEqual([...roles.get('personal')!].sort(), all.filter(name => permissions[name].class === 'personal').sort())
})
