import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare'
import { experimental_readRawConfig } from 'wrangler'
import { newId } from '@testready/shared'
import { mockOidc } from '../tests/fixtures/oidc.mjs'
import { slideDeck } from './catalog/electrical-fundamentals.ts'
import { slideDeckPdf } from './catalog/slide-deck-pdf.ts'

const root = fileURLToPath(new URL('../..', import.meta.url))
const watch = process.argv.includes('--watch')
const port = Number(process.env.TESTREADY_PREVIEW_PORT ?? 8790)
const host = '127.0.0.1'
const origin = `http://localhost:${port}`
const oidc = mockOidc(origin)
const accounts = { learner: 'learner@preview.test', owner: 'owner@preview.test' }
const compatibilityDate = '2026-12-01'
const rateLimit = namespace_id => ({ namespace_id, simple: { limit: 100, period: 60 } })
// The site's asset routing as deployed, so the preview sends exactly the same paths to the Worker before the assets.
const { rawConfig: { assets: siteAssets } } = experimental_readRawConfig({ config: fileURLToPath(new URL('../wrangler.toml', import.meta.url)) })
const localEnv = parseEnv(await readFile(new URL('../../.env', import.meta.url), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return ''
  throw error
}))
const env = name => process.env[name] ?? localEnv[name]
// By default the preview lets managers enter any public HTTPS endpoint; keys come from AI_PROVIDER_KEYS or the AI Config page.
const aiEndpoints = env('AI_ALLOWED_ENDPOINTS') ?? '*'
const aiCapabilities = env('AI_CAPABILITIES')
// Each media capability names the secret that holds its provider key; pass every one that the environment sets.
const capabilitySecrets = Object.fromEntries([...new Set(Object.values(aiCapabilities ? JSON.parse(aiCapabilities) : {})
  .map(capability => capability?.apiKeySecret).filter(name => typeof name === 'string'))]
  .flatMap(name => env(name) ? [[name, env(name)]] : []))

async function outbound(request) {
  const url = new URL(request.url)
  if (url.origin === new URL(oidc.issuer).origin) return oidc.identityProvider(request)
  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')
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
    absWorkingDir: root, entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'browser', external: ['node:*', 'cloudflare:*'],
  })
  return result.outputFiles[0].text
}

// The schema is split into statements the way the test suite reads it, so string literals may hold semicolons.
const [site, app, [schema]] = await Promise.all([
  bundle('workers/scripts/preview-site.mjs'),
  bundle('workers/src/app.ts'),
  readD1Migrations({ projectPath: fileURLToPath(new URL('..', import.meta.url)), migrationsDir: '.', migrationsPattern: 'schema.sql' }),
])
const catalog = execFileSync(process.execPath, ['workers/scripts/catalog-sql.mjs', '--preview-learning'], { cwd: root, encoding: 'utf8' })
const preview = new Miniflare(convertV4MiniflareOptions({
  // Show the Workers' console output (errors and warnings) in the terminal.
  log: new Log(LogLevel.WARN),
  host,
  port: watch ? 0 : port,
  workers: [
    {
      name: 'site', modules: true, script: site, compatibilityDate,
      assets: watch ? undefined : {
        directory: fileURLToPath(new URL('../../frontend/dist', import.meta.url)),
        binding: siteAssets.binding,
        // The mock identity provider's sign-in page is served by the preview site as well.
        run_worker_first: [...siteAssets.run_worker_first, oidc.authorizationPath],
        routerConfig: { has_user_worker: true },
        assetConfig: { not_found_handling: siteAssets.not_found_handling },
      },
      bindings: { PREVIEW_ORIGIN: origin, PREVIEW_AUTHORIZATION_PATH: oidc.authorizationPath },
      serviceBindings: { APP: 'app', PREVIEW_IDENTITY: authorize },
      ratelimits: { LOGIN_LIMIT: rateLimit('1001') },
    },
    {
      name: 'app', modules: true, script: app, compatibilityDate, compatibilityFlags: ['nodejs_compat'],
      d1Databases: { DB: 'testready-local-preview' }, outboundService: outbound,
      r2Buckets: { LECTURE_RECORDINGS: 'testready-local-lecture-recordings', BOARD_MEDIA: 'testready-local-board-media', MATERIAL_DOCUMENTS: 'testready-local-material-documents' },
      kvNamespaces: { OAUTH_KV: 'testready-local-oauth' },
      bindings: {
        ...oidc.bindings, AI_ALLOWED_ENDPOINTS: aiEndpoints,
        AI_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        AI_PROVIDER_KEYS: env('AI_PROVIDER_KEYS') ?? '{}',
        ...(aiCapabilities && { AI_CAPABILITIES: aiCapabilities }),
        ...capabilitySecrets,
      },
      ratelimits: { ATTEMPT_START_LIMIT: rateLimit('1002'), SEARCH_LIMIT: rateLimit('1004'), LEARNING_AI_LIMIT: rateLimit('1003') },
    },
  ],
}))

let stop
const stopped = new Promise(resolve => { stop = resolve })
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
let closeFrontend
try {
  const db = await preview.getD1Database('DB', 'app')
  await db.batch(schema.queries.map(query => db.prepare(query)))
  await db.batch(catalog.trim().split('\n').map(query => db.prepare(query)))

  // The example slide deck's PDF, which its material names as its original document.
  await (await preview.getR2Bucket('MATERIAL_DOCUMENTS', 'app')).put(`${slideDeck.id}/${slideDeck.documentId}`, slideDeckPdf(slideDeck.slides),
    { httpMetadata: { contentType: 'application/pdf' } })

  const roles = Object.entries(accounts).map(([role, email]) => ({ role, email, id: newId() }))
  await db.batch(roles.flatMap(({ role, email, id }) => [
    db.prepare('INSERT INTO users (id, email, role) VALUES (?, ?, ?)').bind(id, email, role),
    db.prepare('INSERT INTO auth_identities (issuer, subject, user_id) VALUES (?, ?, ?)').bind(oidc.issuer, role, id),
  ]))
  const learner = roles.find(({ role }) => role === 'learner')
  // The preview learner studies, keeps boards and materials, creates learnings of their own, and asks the tutor once an
  // AI profile is set up.
  await db.prepare(`INSERT INTO account_permissions (user_id, permission) SELECT ?1, value FROM json_each(?2)`)
    .bind(learner.id, JSON.stringify(['practice.view', 'practice.submit', 'learning.view', 'learning.explain', 'learning.boards', 'learning.create'])).run()

  if (watch) {
    const { startPreviewFrontend } = await import('../../frontend/scripts/preview-dev.mjs')
    closeFrontend = await startPreviewFrontend({ host, port, workerUrl: await preview.ready, authorizationPath: oidc.authorizationPath })
  }
  console.log(`TestReady local ${watch ? 'development' : 'preview'}: ${origin}/#/learning`)
  await stopped
} finally {
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
  await Promise.all([closeFrontend?.(), preview.dispose()])
}
