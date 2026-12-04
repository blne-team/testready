import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowsAiEndpoint, defaultAiEndpoint, normalizeAiEndpoint, suggestedAiEndpoints } from '../src/hosted-ai.ts'

test('accepts public HTTPS base URLs and normalizes trailing slashes', () => {
  assert.equal(normalizeAiEndpoint(' https://integrate.api.nvidia.com/v1/ '), 'https://integrate.api.nvidia.com/v1')
  assert.equal(normalizeAiEndpoint('https://API.Example.com'), 'https://api.example.com')
  assert.equal(normalizeAiEndpoint('https://gateway.ai.cloudflare.com/v1/account/gateway/openai'), 'https://gateway.ai.cloudflare.com/v1/account/gateway/openai')
})

test('rejects endpoints that are not public HTTPS hostnames', () => {
  for (const value of [
    'http://api.openai.com/v1', 'https://user:secret@api.openai.com/v1', 'https://api.openai.com/v1?key=1', 'https://api.openai.com/v1#x',
    'https://api.openai.com:8443/v1', 'https://127.0.0.1/v1', 'https://[::1]/v1', 'https://localhost/v1', 'https://model.localhost',
    'https://intranet/v1', 'ftp://api.example.com', '', 'not a url', 'https://example.com/' + 'a'.repeat(500), 42,
  ]) assert.equal(normalizeAiEndpoint(value), null, String(value))
})

test('applies the deployment endpoint policy', () => {
  const listed = { any: false, endpoints: ['https://api.openai.com/v1'] }
  const open = { any: true, endpoints: [] }
  assert.equal(allowsAiEndpoint(listed, 'https://integrate.api.nvidia.com/v1'), false)
  assert.equal(allowsAiEndpoint(open, 'https://integrate.api.nvidia.com/v1'), true)
  assert.equal(defaultAiEndpoint('anthropic', open), 'https://api.anthropic.com/v1')
  assert.equal(defaultAiEndpoint('anthropic', listed), 'https://api.openai.com/v1')
  assert.deepEqual(suggestedAiEndpoints('openai-compatible', open), [])
  assert.deepEqual(suggestedAiEndpoints('openai-compatible', open, ['https://integrate.api.nvidia.com/v1']), ['https://integrate.api.nvidia.com/v1'])
  assert.deepEqual(suggestedAiEndpoints('openai', listed), ['https://api.openai.com/v1'])
})
