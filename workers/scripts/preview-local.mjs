import { randomBytes } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare'
import { experimental_readRawConfig } from 'wrangler'
import { newId } from '@testready/shared'
import { digest, randomToken } from '../src/platform/crypto/digest.ts'
import { accountLink } from './account-link.mjs'
import { loadCourse } from './course-pack.ts'

const root = fileURLToPath(new URL('../..', import.meta.url))
const watch = process.argv.includes('--watch')
/** The value of option `name`, such as `--persist <dir>`, or undefined when it is not given. */
function option(name) {
  const flag = process.argv.indexOf(name)
  if (flag < 0) return undefined
  const value = process.argv[flag + 1]
  if (value && !value.startsWith('--')) return value
  console.error('usage: preview-local.mjs [--watch] [--persist <dir>] [--course <dir>] [--links <file>] [--outbound <module>]')
  process.exit(2)
}
// `--persist <dir>` keeps the site's database, stored objects and agent OAuth state in `dir` between runs; a run seeds it
// until a seed has succeeded. `--course <dir>` names the course pack the site opens with (see `course-pack.ts`), by
// default the tests' sample, whose learning holds four lessons. `--links <file>` also writes each person's one-time link to
// `file`, as JSON by their part, for the browser tests, which sign in with them. `--outbound <module>` names a module whose
// default export answers the site's requests to providers the tests stand in for, and leaves the rest to the network.
const persistDir = option('--persist')
const persist = persistDir && resolve(root, persistDir)
const course = resolve(root, option('--course') ?? 'workers/tests/fixtures/course-pack')
const linksFile = option('--links')
const standIn = option('--outbound') && (await import(pathToFileURL(resolve(root, option('--outbound'))).href)).default
const port = Number(process.env.TESTREADY_PREVIEW_PORT ?? 8790)
const host = '127.0.0.1'
const origin = `http://localhost:${port}`
// Who is there when the preview opens. Each signs in with a passkey created through the link the preview prints until they
// have one. The owner runs the platform too, the administrator runs the organization and invites whoever else it needs,
// such as authors, and the learner is one they invited.
const people = {
  owner: { name: 'Olivia Owner' },
  admin: { name: 'Amira Admin' },
  learner: { name: 'Lea Learner' },
}
const organization = { name: 'Northfield College', slug: 'northfield' }
// Both Workers as deployed: the site's asset routing, so the preview sends exactly the same paths to the Worker before the
// assets, and each Worker's compatibility settings and bindings.
const config = file => experimental_readRawConfig({ config: fileURLToPath(new URL(`../${file}`, import.meta.url)) }).rawConfig
const siteConfig = config('wrangler.toml')
const appConfig = config('wrangler.app.example.toml')
const siteAssets = siteConfig.assets
// Everyone who uses the preview comes from one address, the browser tests' many people too, so its rate limits are looser
// than a deployment's.
const rateLimits = workerConfig => Object.fromEntries((workerConfig.ratelimits ?? [])
  .map(({ name, namespace_id }) => [name, { namespace_id, simple: { limit: 10_000, period: 60 } }]))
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
  const answered = await standIn?.(request)
  if (answered) return answered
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
      durableObjects: Object.fromEntries(appConfig.durable_objects.bindings.map(({ name, class_name }) => [name, { className: class_name, useSQLite: true }])),
      // Draws the pictures agents see their pages in. The first one downloads the browser it uses.
      browserRendering: appConfig.browser,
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
  if (!persist || !await seeded(db)) await seed(db, (path, init) => preview.dispatchFetch(`${origin}/api/v1${path}`, init))
  await printLinks(db)

  if (watch) {
    const { startPreviewFrontend } = await import('../../frontend/scripts/preview-dev.mjs')
    closeFrontend = await startPreviewFrontend({ host, port, workerUrl: await preview.ready, workerPaths: siteAssets.run_worker_first })
  }
  console.log(`TestReady local ${watch ? 'development' : 'preview'}: ${origin}/#/o/${organization.slug}`)
  await stopped
} finally {
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
  await Promise.all([closeFrontend?.(), preview.dispose()])
  if (assets) await rm(assets, { recursive: true, force: true })
}

/** A persisted site is seeded once its organization is open to the learner, which the seed does last. */
async function seeded(db) {
  if (!await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'accounts'").first()) return false
  if (await db.prepare("SELECT 1 FROM role_assignments given JOIN memberships member ON member.id = given.principal_id WHERE given.role_id = 'learner' AND member.name = ?").bind(people.learner.name).first()) return true
  throw new Error(`An earlier run stopped while seeding ${persist}. Remove that folder and start again.`)
}

/**
 * Sets the site up as its people would, through its own API: the operator creates the organization and owns it, invites its
 * administrator and loads the course, and the administrator invites the learner to it. Only what no
 * request can do is written to the database: the schema, the accounts, and a session for each while the seed runs.
 */
async function seed(db, request) {
  await db.batch(schema.queries.map(query => db.prepare(query)))
  const sessions = {}
  for (const [key, { name }] of Object.entries(people)) {
    const [id, token] = [newId(), randomToken()]
    await db.batch([
      db.prepare('INSERT INTO accounts (id, name, operator, created_at) VALUES (?, ?, ?, ?)').bind(id, name, key === 'owner' ? 1 : 0, Date.now()),
      db.prepare('INSERT INTO sessions (token_digest, account_id, expires_at) VALUES (?, ?, ?)').bind(await digest(token), id, Date.now() + 10 * 60_000),
    ])
    sessions[key] = token
  }
  const as = person => async (path, method, body) => {
    const response = await request(path, {
      method, headers: { Origin: origin, Cookie: `__Host-testready_session=${sessions[person]}`, ...body && { 'Content-Type': 'application/json' } }, ...body && { body: JSON.stringify(body) },
    })
    if (!response.ok) throw new Error(`Seeding failed at ${method} ${path}: ${response.status} ${await response.text()}`)
    return response.status === 204 ? undefined : response.json()
  }
  const owner = as('owner')
  const joinWith = (person, { url }) => as(person)('/account/memberships', 'POST', { token: url.slice(url.lastIndexOf('/') + 1) })
  const created = await owner('/platform/organizations', 'POST', { ...organization, owner: { name: people.owner.name, email: null } })
  await joinWith('owner', created.ownerLink)
  const inside = person => (path, method, body) => as(person)(`/orgs/${created.organization.id}${path}`, method, body)
  /** `host` invites `person`, who joins, and gives them `role` at `place`. */
  const invite = async (host, person, role, place) => {
    const { member, link } = await inside(host)('/members', 'POST', { name: people[person].name, email: null, groupIds: [] })
    await joinWith(person, link)
    await inside(host)(`/access/${place}/${member.id}/${role}`, 'PUT', { expiresAt: null })
  }
  await invite('owner', 'admin', 'administrator', created.organization.id)

  const { coursePack } = await import(pathToFileURL(resolve(course, 'index.ts')).href)
  const collection = await loadCourse(inside('owner'), coursePack, JSON.parse(await readFile(resolve(course, 'learning.json'), 'utf8')))
  await invite('admin', 'learner', 'learner', collection)
  await db.prepare('DELETE FROM sessions').run()
}

/** Prints a link for each person who has no passkey yet, and writes them to the file asked for. */
async function printLinks(db) {
  const { results } = await db.prepare('SELECT id, name FROM accounts WHERE NOT EXISTS (SELECT 1 FROM passkeys WHERE account_id = accounts.id) ORDER BY id').all()
  const links = {}
  for (const { id, name } of results) {
    const link = await accountLink(id, origin)
    await db.prepare(link.sql).run()
    console.log(`Create ${name}'s passkey: ${link.url}`)
    const person = Object.keys(people).find(key => people[key].name === name)
    if (person) links[person] = link.url
  }
  if (linksFile) await writeFile(resolve(root, linksFile), JSON.stringify(links), { mode: 0o600 })
}
