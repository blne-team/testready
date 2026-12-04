import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { newId } from '@testready/shared/ids'
import { mockOidc } from '../tests/fixtures/oidc.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const watch = process.argv.includes('--watch')
const port = Number(process.env.TESTREADY_PREVIEW_PORT ?? 8790)
const host = '127.0.0.1'
const origin = `http://localhost:${port}`
const oidc = mockOidc(origin)
const accounts = { learner: 'learner@preview.test', owner: 'owner@preview.test' }
const compatibilityDate = '2026-12-01'
const rateLimit = namespace_id => ({ namespace_id, simple: { limit: 100, period: 60 } })
const localEnv = parseEnv(await readFile(new URL('../../.env', import.meta.url), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return ''
  throw error
}))
const env = name => process.env[name] ?? localEnv[name]
// By default the preview lets managers enter any public HTTPS endpoint; keys come from AI_PROVIDER_KEYS or the AI Config page.
const aiEndpoints = env('AI_ALLOWED_ENDPOINTS') ?? '*'
const cfAccountId = env('CLOUDFLARE_ACCOUNT_ID')
const cfApiToken = env('CLOUDFLARE_API_TOKEN')
const workersAi = /^[0-9a-f]{32}$/i.test(cfAccountId ?? '') && !!cfApiToken
const fishApiKey = env('FISH_API_KEY')
// Media capabilities: AI_CAPABILITIES from the environment, otherwise Fish Audio voice when FISH_API_KEY is set.
const fishVoice = { apiKeySecret: 'FISH_API_KEY' }
const aiCapabilities = env('AI_CAPABILITIES') ?? (fishApiKey ? JSON.stringify({
  speech: { provider: 'fish-audio', model: 's2.1-pro', ...fishVoice },
  transcription: { provider: 'fish-audio', model: 'transcribe-2-pro', ...fishVoice },
}) : undefined)
// Each media capability names the secret that holds its provider key; pass every one that the environment sets.
const capabilitySecrets = Object.fromEntries([...new Set(Object.values(aiCapabilities ? JSON.parse(aiCapabilities) : {})
  .map(capability => capability?.apiKeySecret).filter(name => typeof name === 'string'))]
  .flatMap(name => env(name) ? [[name, env(name)]] : []))

async function outbound(request) {
  const url = new URL(request.url)
  if (url.origin === new URL(oidc.issuer).origin) return oidc.identityProvider(request)
  const headers = new Headers()
  for (const name of ['Authorization', 'Content-Type']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const response = await fetch(url, {
    method: request.method, headers, redirect: 'manual', signal: request.signal,
    ...(request.body && { body: await request.arrayBuffer() }),
  })
  // Node fetch has already decompressed the body. Forward only the headers the Worker consumes.
  const contentType = response.headers.get('Content-Type')
  return new Response(response.body, {
    status: response.status, headers: contentType ? { 'Content-Type': contentType } : undefined,
  })
}

const previewAi = `
  import { WorkerEntrypoint } from 'cloudflare:workers'
  export default class extends WorkerEntrypoint {
    async run(model, options) {
      const { ACCOUNT_ID, API_TOKEN } = this.env
      const base = 'https://api.cloudflare.com/client/v4/accounts/' + ACCOUNT_ID + '/ai'
      const speech = model === '@cf/openai/whisper-large-v3-turbo'
      const response = await fetch(base + (speech ? '/run/' + model : '/v1/chat/completions'), {
        method: 'POST', redirect: 'manual',
        headers: { Authorization: 'Bearer ' + API_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(speech ? options : { ...options, model }),
        signal: AbortSignal.timeout(60_000),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error('Workers AI request failed')
      }
      const result = await response.json()
      return speech ? result.result : result
    }
  }
`

async function authorize(request) {
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin' }
  if (request.method === 'GET') {
    return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TestReady preview sign-in</title>
<h1>Sign in to the TestReady preview</h1>
<form method="post">
  <button name="role" value="learner">Continue as learner</button>
  <button name="role" value="owner">Continue as owner</button>
</form>
</html>`, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
  }
  if (request.method !== 'POST') return new Response(null, { status: 405, headers })
  if (request.headers.get('Origin') !== origin) return new Response(null, { status: 403, headers })

  const role = new URLSearchParams(await request.text()).get('role')
  if (!Object.hasOwn(accounts, role)) return new Response('Select a preview account.', { status: 400, headers })
  try {
    const location = oidc.callback(request.url, role, { email: accounts[role] })
    return new Response(null, { status: 303, headers: { ...headers, Location: location } })
  } catch {
    return new Response('Start a new sign-in from TestReady.', { status: 400, headers })
  }
}

async function bundle(entry) {
  const result = await build({
    absWorkingDir: root, entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'browser',
  })
  return result.outputFiles[0].text
}

const [site, app, schema] = await Promise.all([
  bundle('workers/scripts/preview-site.mjs'),
  bundle('workers/src/app.ts'),
  readFile(new URL('../schema.sql', import.meta.url), 'utf8'),
])
const catalog = execFileSync(process.execPath, ['workers/scripts/catalog-sql.mjs', '--preview-lessons'], { cwd: root, encoding: 'utf8' })
const preview = new Miniflare(convertV4MiniflareOptions({
  host,
  port: watch ? 0 : port,
  workers: [
    {
      name: 'site', modules: true, script: site, compatibilityDate,
      assets: watch ? undefined : {
        directory: fileURLToPath(new URL('../../frontend/dist', import.meta.url)),
        binding: 'ASSETS', run_worker_first: true,
        routerConfig: { has_user_worker: true },
        assetConfig: { not_found_handling: 'single-page-application' },
      },
      bindings: { PREVIEW_ORIGIN: origin, PREVIEW_AUTHORIZATION_PATH: oidc.authorizationPath },
      serviceBindings: { APP: 'app', PREVIEW_IDENTITY: authorize },
      ratelimits: { LOGIN_LIMIT: rateLimit('1001') },
    },
    {
      name: 'app', modules: true, script: app, compatibilityDate, compatibilityFlags: ['enable_abortsignal_rpc'],
      d1Databases: { DB: 'testready-local-preview' }, outboundService: outbound,
      r2Buckets: { LESSON_MEDIA: 'testready-local-lesson-media' },
      bindings: {
        ...oidc.bindings, AI_ALLOWED_ENDPOINTS: aiEndpoints,
        AI_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        AI_PROVIDER_KEYS: env('AI_PROVIDER_KEYS') ?? '{}',
        AI_MODEL: env('AI_MODEL') ?? (workersAi ? '@cf/openai/gpt-oss-20b' : ''),
        ...(aiCapabilities && { AI_CAPABILITIES: aiCapabilities }),
        ...capabilitySecrets,
      },
      serviceBindings: workersAi ? { AI: 'preview-ai' } : undefined,
      ratelimits: { ATTEMPT_START_LIMIT: rateLimit('1002'), SEARCH_LIMIT: rateLimit('1004'), LEARNING_AI_LIMIT: rateLimit('1003') },
    },
    ...(workersAi ? [{
      name: 'preview-ai', modules: true, script: previewAi, compatibilityDate,
      bindings: { ACCOUNT_ID: cfAccountId, API_TOKEN: cfApiToken },
    }] : []),
  ],
}))

let stop
const stopped = new Promise(resolve => { stop = resolve })
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
let closeFrontend
try {
  const db = await preview.getD1Database('DB', 'app')
  await db.batch(schema.split(/;[ \t]*(?:\n|$)/).map(query => query.trim()).filter(Boolean).map(query => db.prepare(query)))
  await db.batch(catalog.trim().split('\n').map(query => db.prepare(query)))

  const roles = Object.entries(accounts).map(([role, email]) => ({ role, email, id: newId() }))
  await db.batch(roles.flatMap(({ role, email, id }) => [
    db.prepare('INSERT INTO users (id, created_at, email, role) VALUES (?, ?, ?, ?)').bind(id, Date.now(), email, role),
    db.prepare('INSERT INTO auth_identities (issuer, subject, user_id) VALUES (?, ?, ?)').bind(oidc.issuer, role, id),
  ]))
  const learner = roles.find(({ role }) => role === 'learner')
  await db.prepare("INSERT INTO account_permissions (user_id, permission) VALUES (?1, 'practice.view'), (?1, 'practice.submit'), (?1, 'learning.view'), (?1, 'personal.use')")
    .bind(learner.id).run()

  if (watch) {
    const { startPreviewFrontend } = await import('../../frontend/scripts/preview-dev.mjs')
    closeFrontend = await startPreviewFrontend({ host, port, workerUrl: await preview.ready, authorizationPath: oidc.authorizationPath })
  }
  console.log(`TestReady local ${watch ? 'development' : 'preview'}: ${origin}/#/my-practice`)
  await stopped
} finally {
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
  await Promise.all([closeFrontend?.(), preview.dispose()])
}
