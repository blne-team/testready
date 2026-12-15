import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare'
import { experimental_readRawConfig } from 'wrangler'
import { mebibyte, newId } from '@testready/shared'
import { enabledSkillImports } from '../src/tutor/skill-file.ts'
import { accountLink } from './account-link.mjs'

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
// until a seed has succeeded. It seeds the course pack in `--course <dir>` (see `catalog/learning-pack.ts`), by default
// the test fixture pack, whose published learning holds three sample lessons, and imports the example tutor skills.
const persistDir = option('--persist')
const persist = persistDir && resolve(root, persistDir)
const course = resolve(root, option('--course') ?? 'workers/tests/fixtures/course-pack')
const port = Number(process.env.TESTREADY_PREVIEW_PORT ?? 8790)
const host = '127.0.0.1'
const origin = `http://localhost:${port}`
// The preview's two people. Each signs in with a passkey created through the link the preview prints until they have one.
const accounts = {
  learner: { name: 'Preview learner', email: 'learner@preview.test' },
  owner: { name: 'Preview owner', email: 'owner@preview.test' },
}
/** The most output the course pack's SQL may print: a pack's SQL can be several mebibytes, above the default output buffer. */
const catalogOutputBytes = 64 * mebibyte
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
  DB: 'testready-local-preview', OAUTH_KV: 'testready-local-oauth', FILES: 'testready-local-files',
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
// By default the preview lets managers enter any public HTTPS endpoint; AI keys, models and media capabilities are
// entered in Manage → AI, as on a deployed site.
const aiEndpoints = env('AI_ALLOWED_ENDPOINTS') ?? '*'
/**
 * The key that seals the secrets staff save, such as AI keys and sign-in providers' client secrets: kept with a persisted
 * site so they still open, new on every other run.
 */
async function configKey() {
  if (!persist) return randomBytes(32).toString('base64')
  const file = resolve(persist, 'config-encryption-key')
  const saved = await readFile(file, 'utf8').catch(error => error.code === 'ENOENT' ? undefined : Promise.reject(error))
  if (saved) return saved.trim()
  const key = randomBytes(32).toString('base64')
  await mkdir(persist, { recursive: true })
  await writeFile(file, key, { mode: 0o600 })
  return key
}

async function outbound(request) {
  const url = new URL(request.url)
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
// The preview serves its own copy of the built frontend, so a later build (a release check, say) cannot swap the files
// under a running preview, whose asset list is read once at startup.
const assets = watch ? undefined : await mkdtemp(join(tmpdir(), 'testready-preview-'))
if (assets) await cp(fileURLToPath(new URL('../../frontend/dist', import.meta.url)), assets, { recursive: true })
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
      assets: assets && {
        directory: assets,
        binding: siteAssets.binding,
        run_worker_first: siteAssets.run_worker_first,
        routerConfig: { has_user_worker: true },
        assetConfig: { not_found_handling: siteAssets.not_found_handling },
      },
      bindings: { PREVIEW_ORIGIN: origin },
      serviceBindings: { APP: 'app' },
      ratelimits: rateLimits(siteConfig),
    },
    {
      name: 'app', modules: true, script: app,
      compatibilityDate: appConfig.compatibility_date, compatibilityFlags: appConfig.compatibility_flags, outboundService: outbound,
      d1Databases: localStorage(appConfig.d1_databases), r2Buckets: localStorage(appConfig.r2_buckets), kvNamespaces: localStorage(appConfig.kv_namespaces),
      bindings: {
        APP_ORIGIN: origin, AI_ALLOWED_ENDPOINTS: aiEndpoints,
        CONFIG_ENCRYPTION_KEY: await configKey(),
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
  await printLinks(db)

  if (watch) {
    const { startPreviewFrontend } = await import('../../frontend/scripts/preview-dev.mjs')
    closeFrontend = await startPreviewFrontend({ host, port, workerUrl: await preview.ready })
  }
  console.log(`TestReady local ${watch ? 'development' : 'preview'}: ${origin}/#/learning`)
  await stopped
} finally {
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
  await Promise.all([closeFrontend?.(), preview.dispose()])
  if (assets) await rm(assets, { recursive: true, force: true })
}

/** A persisted site is seeded once it has the preview accounts, which the seed writes at the end of its one transaction. */
async function seeded(db) {
  if (!await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").first()) return false
  return (await db.prepare('SELECT COUNT(*) AS count FROM users WHERE email IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(Object.values(accounts).map(({ email }) => email))).first('count')) === Object.keys(accounts).length
}

/** The example tutor skills (`tutor-skills/`, one folder per skill): each folder's `SKILL.md`, imported with `enabledSkillImports`. */
async function exampleSkills() {
  const folder = join(root, 'tutor-skills')
  const skills = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isDirectory())
  return Promise.all(skills.map(({ name: skill }) => readFile(join(folder, skill, 'SKILL.md'), 'utf8')))
}


/**
 * The schema, the course pack, the example tutor skills, enabled, and the two preview accounts, in one batch: the
 * catalog is built before the database is touched, and a batch is one transaction, so a failed seed leaves the database
 * empty for the next run to seed.
 */
async function seed(db) {
  const catalog = execFileSync(process.execPath, ['workers/scripts/catalog-sql.mjs', '--course', course],
    { cwd: root, encoding: 'utf8', maxBuffer: catalogOutputBytes })
  const roles = Object.entries(accounts).map(([role, { name, email }]) => ({ role, name, email, id: newId() }))
  const learner = roles.find(({ role }) => role === 'learner')
  const skills = await exampleSkills()
  await db.batch([
    ...schema.queries.map(query => db.prepare(query)),
    ...catalog.trim().split('\n').map(query => db.prepare(query)),
    ...enabledSkillImports(db, skills),
    // The preview learner studies, keeps boards and materials, creates learnings of their own, and asks the tutor once an
    // AI profile is set up.
    ...roles.map(({ role, name, email, id }) => db.prepare('INSERT INTO users (id, name, email, role) VALUES (?, ?, ?, ?)').bind(id, name, email, role)),
    db.prepare(`INSERT INTO account_permissions (user_id, permission) SELECT ?1, value FROM json_each(?2)`)
      .bind(learner.id, JSON.stringify(['practice.view', 'practice.submit', 'practice.answers', 'learning.view', 'learning.explain', 'learning.boards', 'learning.create'])),
  ])
}

/** Prints a link for each preview person who has no passkey yet: their invitation, or a recovery once they joined. */
async function printLinks(db) {
  const { results } = await db.prepare(`SELECT id, email FROM users WHERE email IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (SELECT 1 FROM passkeys WHERE user_id = users.id)`).bind(JSON.stringify(Object.values(accounts).map(({ email }) => email))).all()
  for (const { id, email } of results) {
    const link = await accountLink(id, origin)
    await db.prepare(link.sql).run()
    const role = Object.keys(accounts).find(key => accounts[key].email === email)
    console.log(`Create the preview ${role}'s passkey: ${link.url}`)
  }
}
