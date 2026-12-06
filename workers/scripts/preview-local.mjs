import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare'
import { experimental_readRawConfig } from 'wrangler'
import { newId } from '@testready/shared'
import { mockOidc } from '../tests/fixtures/oidc.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const watch = process.argv.includes('--watch')
/** The value of option `name`, such as `--persist <dir>`, or undefined when it is not given. */
function option(name) {
  const flag = process.argv.indexOf(name)
  if (flag < 0) return undefined
  const value = process.argv[flag + 1]
  if (value && !value.startsWith('--')) return value
  console.error('usage: preview-local.mjs [--watch] [--persist <dir>] [--course <dir>]')
  process.exit(2)
}
// `--persist <dir>` keeps the site's database, stored objects and agent OAuth state in `dir` between runs; a run seeds it
// until a seed has succeeded. `--course <dir>` seeds the course pack in `dir` (see `catalog/learning-pack.ts`) instead
// of the test fixture.
const persistDir = option('--persist')
const persist = persistDir && resolve(root, persistDir)
const courseDir = option('--course')
const course = courseDir && resolve(root, courseDir)
const port = Number(process.env.TESTREADY_PREVIEW_PORT ?? 8790)
const host = '127.0.0.1'
const origin = `http://localhost:${port}`
const oidc = mockOidc(origin)
const accounts = { learner: 'learner@preview.test', owner: 'owner@preview.test' }
// Both Workers as deployed: the site's asset routing, so the preview sends exactly the same paths to the Worker before the
// assets, and each Worker's compatibility settings and bindings.
const config = file => experimental_readRawConfig({ config: fileURLToPath(new URL(`../${file}`, import.meta.url)) }).rawConfig
const siteConfig = config('wrangler.toml')
const appConfig = config('wrangler.app.example.toml')
const siteAssets = siteConfig.assets
// One person tries the preview, so its rate limits are looser than a deployment's.
const rateLimits = workerConfig => Object.fromEntries((workerConfig.ratelimits ?? [])
  .map(({ name, namespace_id }) => [name, { namespace_id, simple: { limit: 100, period: 60 } }]))
// A persisted site keeps each storage binding's data under its local id, so these ids never change.
const localIds = {
  DB: 'testready-local-preview', OAUTH_KV: 'testready-local-oauth', LECTURE_RECORDINGS: 'testready-local-lecture-recordings',
  BOARD_MEDIA: 'testready-local-board-media', QUESTION_MEDIA: 'testready-local-question-media', MATERIAL_DOCUMENTS: 'testready-local-material-documents',
}
const localStorage = entries => Object.fromEntries((entries ?? []).map(({ binding }) => {
  if (!Object.hasOwn(localIds, binding)) throw new Error(`Name a local id for the app's ${binding} binding in preview-local.mjs`)
  return [binding, localIds[binding]]
}))
const localEnv = parseEnv(await readFile(new URL('../../.env', import.meta.url), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return ''
  throw error
}))
const env = name => process.env[name] ?? localEnv[name]
// By default the preview lets managers enter any public HTTPS endpoint; keys come from AI_PROVIDER_KEYS or the AI Config page.
const aiEndpoints = env('AI_ALLOWED_ENDPOINTS') ?? '*'
const aiCapabilities = env('AI_CAPABILITIES')
/** The key that encrypts saved AI profiles: kept with a persisted site so its profiles still decrypt, new on every other run. */
async function configKey() {
  if (!persist) return randomBytes(32).toString('base64')
  const file = resolve(persist, 'ai-config-key')
  const saved = await readFile(file, 'utf8').catch(error => error.code === 'ENOENT' ? undefined : Promise.reject(error))
  if (saved) return saved.trim()
  const key = randomBytes(32).toString('base64')
  await mkdir(persist, { recursive: true })
  await writeFile(file, key, { mode: 0o600 })
  return key
}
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
const preview = new Miniflare(convertV4MiniflareOptions({
  // Show the Workers' console output (errors and warnings) in the terminal.
  log: new Log(LogLevel.WARN),
  resourcePersistencePath: persist,
  host,
  port: watch ? 0 : port,
  workers: [
    {
      name: 'site', modules: true, script: site,
      compatibilityDate: siteConfig.compatibility_date, compatibilityFlags: siteConfig.compatibility_flags,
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
      ratelimits: rateLimits(siteConfig),
    },
    {
      name: 'app', modules: true, script: app,
      compatibilityDate: appConfig.compatibility_date, compatibilityFlags: appConfig.compatibility_flags, outboundService: outbound,
      d1Databases: localStorage(appConfig.d1_databases), r2Buckets: localStorage(appConfig.r2_buckets), kvNamespaces: localStorage(appConfig.kv_namespaces),
      bindings: {
        ...oidc.bindings, AI_ALLOWED_ENDPOINTS: aiEndpoints,
        AI_CONFIG_ENCRYPTION_KEY: await configKey(),
        AI_PROVIDER_KEYS: env('AI_PROVIDER_KEYS') ?? '{}',
        ...(aiCapabilities && { AI_CAPABILITIES: aiCapabilities }),
        ...capabilitySecrets,
      },
      ratelimits: rateLimits(appConfig),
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
  if (!persist || !await seeded(db)) await seed(db)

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

/** A persisted site is seeded once it has the preview accounts, which the seed writes at the end of its one transaction. */
async function seeded(db) {
  if (!await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").first()) return false
  return (await db.prepare('SELECT COUNT(*) AS count FROM users WHERE email IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(Object.values(accounts))).first('count')) === Object.keys(accounts).length
}

/**
 * The schema, the catalog (the test fixture or the `--course` pack) and the two preview accounts, in one batch: the
 * catalog is built before the database is touched, and a batch is one transaction, so a failed seed leaves the database
 * empty for the next run to seed.
 */
async function seed(db) {
  // A course pack's SQL can be several megabytes, above the default output buffer.
  const catalog = execFileSync(process.execPath, ['workers/scripts/catalog-sql.mjs', ...course ? ['--course', course] : []],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const roles = Object.entries(accounts).map(([role, email]) => ({ role, email, id: newId() }))
  const learner = roles.find(({ role }) => role === 'learner')
  await db.batch([
    ...schema.queries.map(query => db.prepare(query)),
    ...catalog.trim().split('\n').map(query => db.prepare(query)),
    // The preview learner studies, keeps boards and materials, creates learnings of their own, and asks the tutor once an
    // AI profile is set up.
    ...roles.flatMap(({ role, email, id }) => [
      db.prepare('INSERT INTO users (id, email, role) VALUES (?, ?, ?)').bind(id, email, role),
      db.prepare('INSERT INTO auth_identities (issuer, subject, user_id) VALUES (?, ?, ?)').bind(oidc.issuer, role, id),
    ]),
    db.prepare(`INSERT INTO account_permissions (user_id, permission) SELECT ?1, value FROM json_each(?2)`)
      .bind(learner.id, JSON.stringify(['practice.view', 'practice.submit', 'learning.view', 'learning.explain', 'learning.boards', 'learning.create'])),
  ])
}
