import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'

const root = `${import.meta.dirname}/..`
const { visibleManagerGroups, firstManagerSection, managerLinks } = (await runnerImport('/src/app/navigation.ts', {
  configFile: false, root, resolve: { alias: { '@': `${root}/src` } },
})).module

test('an AI reader reaches the profiles first and can browse settings without group or site access', () => {
  const reader = { role: 'manager', permissions: ['ai.config.read'] }
  const groups = visibleManagerGroups(reader)
  assert.deepEqual(groups.map(group => group.id), ['ai'])
  const [models] = groups[0].sections
  assert.equal(firstManagerSection(reader), models)
  assert.deepEqual(models.panels.map(panel => panel.path), ['', 'keys', 'media', 'prompt', 'allowance'])
  assert.equal(models.panels[0].name, managerLinks.aiProfile().name)
  assert.equal(groups[0].sections.some(section => section.id === 'ai-groups'), false)
  const delegated = { ...reader, groupDelegations: [{ groupId: 'a', permissions: ['groups.read'] }] }
  assert.ok(visibleManagerGroups(delegated).find(group => group.id === 'ai').sections.some(section => section.id === 'ai-groups'))
})

test('group access alone exposes neither Models nor its settings', () => {
  const groups = visibleManagerGroups({ role: 'manager', permissions: ['groups.read'] })
  assert.deepEqual(groups.map(group => group.id), ['people'])
  assert.deepEqual(visibleManagerGroups({ role: 'learner', permissions: [] }), [])
})
