import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aiCapabilities, aiEndpointError, aiProviderIds, aiProvidersFor, allowsAiEndpoint, hostedAiProviders, normalizeAiEndpoint, suggestedAiEndpoints } from '../src/settings/hosted-ai.ts'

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
  assert.deepEqual(suggestedAiEndpoints(listed), ['https://api.openai.com/v1'])
  assert.deepEqual(suggestedAiEndpoints({ any: false, endpoints: ['https://integrate.api.nvidia.com/v1'] }), ['https://integrate.api.nvidia.com/v1'])
})

test('lists the providers that serve each use from the one registry, each with a usable API root', () => {
  for (const use of ['text', ...aiCapabilities] as const) {
    const providers = aiProvidersFor(use)
    assert.ok(providers.length > 0, use)
    for (const [provider, entry] of Object.entries(hostedAiProviders)) {
      assert.equal((providers as string[]).includes(provider), (entry.serves as readonly string[]).includes(use), `${provider} for ${use}`)
    }
  }
  // A provider's own API root is an endpoint a deployment can approve as written, and one a site with any endpoint is offered.
  for (const { baseURL } of Object.values(hostedAiProviders)) {
    if (!baseURL) continue
    assert.equal(normalizeAiEndpoint(baseURL), baseURL)
    assert.ok(suggestedAiEndpoints({ any: true, endpoints: [] }).includes(baseURL), baseURL)
  }
})

test('every provider requires deployment approval and only providers with no fixed root allow other endpoints', () => {
  const any = { any: true, endpoints: [] }
  for (const provider of aiProviderIds) {
    const root = hostedAiProviders[provider].baseURL
    const endpoint = root ?? 'https://gateway.example/v1'
    assert.equal(aiEndpointError({ any: false, endpoints: [] }, provider, endpoint), 'ai_endpoint_unavailable', provider)
    assert.equal(aiEndpointError({ any: false, endpoints: [endpoint] }, provider, endpoint), null, provider)
    assert.equal(aiEndpointError(any, provider, endpoint + '/extra'), root ? 'ai_endpoint_mismatch' : null, provider)
  }
})
