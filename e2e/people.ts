import { test as base, expect, type APIRequestContext, type Browser, type BrowserContext, type BrowserContextOptions, type CDPSession, type Page, type Request } from '@playwright/test'
import { hostedAiProfileDefaults, type AiProvider, newId, practiceSetRequests, type AiConfiguration, type CollectionDetail, type CreatedOrganization, type ItemPage, type MemberInvitation, type Opening, type OrganizationSession, type Question } from '@testready/shared'
import { course, setQuestions } from './course.ts'
import { createHash } from 'node:crypto'
import { audit } from './audit.ts'
import { pdf } from './pdf.ts'
import { origin, organizationSlug, ownerState } from './site.ts'
import { wordsOf, type Words } from './words.ts'

type Credential = Awaited<ReturnType<typeof passkeysOf>>[number]
const passkeysOf = async ({ cdp, authenticatorId }: { cdp: CDPSession; authenticatorId: string }) => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials

/** A device's own authenticator, which answers for the person, as one unlocked by a fingerprint does. */
async function authenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return { cdp, authenticatorId }
}

/** Accepts a one-time link as anyone does: opens it and creates a passkey. */
export async function join(page: Page, link: string, words: Words) {
  const device = await authenticator(page)
  await page.goto(link)
  await page.getByRole('button', { name: words('joinCreatePasskey') }).click()
  await page.waitForURL(url => url.hash.startsWith('#/o/'))
  return device
}

/** What went wrong in a page that its person may never have noticed. */
function watch(page: Page, faults: string[], expected: ReadonlySet<number>) {
  page.on('pageerror', error => faults.push(`uncaught: ${error.message}`))
  page.on('console', message => {
    // A refused request is reported by its response below.
    if (['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource')) faults.push(`${message.type()}: ${message.text()}`)
  })
  page.on('response', response => {
    if (response.status() >= 400 && !expected.has(response.status())) faults.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`)
  })
}

/** Someone using the site, on one device. */
export class Person {
  constructor(readonly name: string, readonly member: string, readonly page: Page, readonly words: Words, private readonly passkeys: () => Promise<Credential[]>,
    private readonly device: (passkeys?: Credential[]) => Promise<Page>, private readonly expected: Set<number>) {}

  /** Opens a page of the organization by its address, as a bookmark does. */
  open = (path = '') => this.page.goto(`/#/o/${organizationSlug}${path}`)
  audit = (where: string) => audit(this.page, where, this.words.locale)
  button = (name: string | RegExp) => this.page.getByRole('button', { name })
  link = (name: string | RegExp) => this.page.getByRole('link', { name })
  /** An answer of this status is part of what the journey is about. */
  expects = (...statuses: number[]) => { for (const status of statuses) this.expected.add(status) }
  /**
   * Waits until the page has asked for all it shows: half a second without a request to the API, and none unanswered. The browser's
   * own `networkidle` is reached once for a document, so it says nothing of a page the site itself went on to.
   */
  async settled() {
    const under = new Set<Request>()
    let last = Date.now()
    const began = (request: Request) => { if (request.url().includes('/api/')) { under.add(request); last = Date.now() } }
    const ended = (request: Request) => { if (under.delete(request)) last = Date.now() }
    this.page.on('request', began).on('requestfinished', ended).on('requestfailed', ended)
    await expect.poll(() => !under.size && Date.now() - last >= 500, { intervals: [100] }).toBe(true)
    this.page.off('request', began).off('requestfinished', ended).off('requestfailed', ended)
  }
  /** The same person at another device, which has their passkeys, as those of an account that syncs them do. */
  async elsewhere() {
    return new Person(this.name, this.member, await this.device(await this.passkeys()), this.words, this.passkeys, this.device, this.expected)
  }
}

/** What the organization's staff do through the API, as the pages for it do. */
export class Staff {
  constructor(private readonly request: APIRequestContext, readonly organization: string, readonly collection: string) {}

  /** What someone may do for the organization `slug`, in their own session. */
  static async open(request: APIRequestContext, slug = organizationSlug) {
    const read = async <T>(path: string) => (await request.get(`/api/v1${path}`)).json() as Promise<T>
    const { memberships } = await read<{ memberships: { organization: { id: string; slug: string } }[] }>('/auth/session')
    const { id } = memberships.find(({ organization }) => organization.slug === slug)!.organization
    await read<OrganizationSession>(`/orgs/${id}/session`)
    const { items } = await read<ItemPage<CollectionDetail>>(`/orgs/${id}/collections`)
    return new Staff(request, id, items.find(({ title }) => title === course.title)?.id ?? '')
  }

  private async send<T>(method: string, path: string, data?: unknown): Promise<T> {
    const response = await this.request.fetch(`/api/v1/orgs/${this.organization}${path}`, { method, data, headers: { Origin: origin } })
    expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true)
    return (response.status() === 204 ? undefined : response.json()) as T
  }
  invite = (name: string) => this.send<MemberInvitation>('POST', '/members', { name, email: null, groupIds: [] })
  /** Gives a role, in the course unless it is for the whole organization. */
  give = (member: string, role: string, place = this.collection) => this.send('PUT', `/access/${place}/${member}/${role}`, { expiresAt: null })
  take = (member: string, role: string) => this.send('DELETE', `/access/${this.collection}/${member}/${role}`)
  /** Opens another course of this title, with one practice set of that name and the sample's questions, or those it `asks`, in no subject. Answers the ids of both. */
  async course(title: string, asks: readonly unknown[] = setQuestions) {
    const { collection: { id: collection } } = await this.send<{ collection: { id: string } }>('POST', '/collections', { title })
    const set = newId()
    const questions = asks.map((item, position) => ({ id: newId(), item, position }) as unknown as Question & { position: number })
    let revision: number | null = null
    for (const request of practiceSetRequests({ collectionId: collection, title, examOnly: false }, { questions, moved: [], removed: [] })) {
      revision = (await this.send<{ practiceSet: { revision: number } }>('PUT', `/practice-sets/${set}`, { ...request, revision })).practiceSet.revision
    }
    await this.send('PUT', `/practice-sets/${set}/publication`, { revision })
    await this.send('PUT', `/collections/${collection}/publication`, {})
    return { collection, set }
  }
  /** Publishes a study material of the course whose original is a PDF with these pages, and answers its id. */
  async handout(collection: string, title: string, pages: string[]) {
    const [id, key] = [newId(), newId()]
    const data = pdf(pages)
    const stored = await this.request.fetch(`/api/v1/orgs/${this.organization}/collections/${collection}/material-files/${key}?name=handout.pdf`,
      { method: 'PUT', data, headers: { Origin: origin, 'Content-Type': 'application/pdf', 'X-Content-SHA256': createHash('sha256').update(data).digest('hex') } })
    expect(stored.ok(), `the original: ${stored.status()}`).toBe(true)
    const { save } = await this.send<{ save: string }>('PUT', `/materials/${id}`, { collectionId: collection, title, edition: '', sourceUrl: '', practiceSetIds: [], file: key, revision: null })
    const sections = pages.map((text, index) => ({ id: newId(), locator: `Page ${index + 1}`, text, format: 'plain', page: index + 1 }))
    await this.send('PUT', `/materials/${id}/sections`, { save, from: 0, sections, last: true })
    await this.send('PUT', `/materials/${id}/publication`, { revision: 0 })
    return id
  }
  /** An organization of its own, for a journey that changes how one is set up: its part of the address, and the link its first owner joins with. */
  async found(name: string) {
    const slug = `e2e-${newId().slice(-12)}`
    const response = await this.request.post('/api/v1/platform/organizations', { data: { name, slug, owner: { name: 'Fay Founder', email: null } }, headers: { Origin: origin } })
    expect(response.status(), `founding ${name}`).toBe(201)
    const { ownerLink } = await response.json() as CreatedOrganization
    return { slug, link: ownerLink.url }
  }
  /** Makes a group of these members; its id. */
  async group(name: string, ...members: string[]) {
    const { id } = await this.send<{ id: string }>('POST', '/groups', { name })
    for (const member of members) await this.send('POST', `/groups/${id}/members`, { member })
    return id
  }
  /** Enters a key for the provider at `address`; its id, and the revision the organization's AI is at then. */
  private async key({ address: endpoint, key: apiKey }: { address: string; key: string }) {
    const { revision } = await (await this.request.get(`/api/v1/orgs/${this.organization}/ai`)).json() as AiConfiguration
    const credentialId = newId()
    await this.send('POST', '/ai/credentials', { revision, id: credentialId, endpoint, name: 'Key', apiKey })
    return { credentialId, revision: revision + 1 }
  }
  /** Has what people say written down by `provider`. */
  async hears({ provider, model, ...place }: { provider: AiProvider; address: string; key: string; model: string }) {
    await this.send('PUT', '/ai/media/transcription', { ...await this.key(place), provider, model, voice: null, voices: [] })
  }
  /** Connects a model of `provider` for everyone. */
  async model({ provider, models, ...place }: { provider: AiProvider; address: string; key: string; models: readonly string[] }) {
    const { revision, credentialId } = await this.key(place)
    await this.send('PUT', `/ai/profiles/${newId()}`, { ...hostedAiProfileDefaults, revision, name: 'Model', makeDefault: true, provider, credentialId, model: models[0], maxTokens: null, temperature: null, topP: null, reasoningEffort: null })
  }
  /** Says who can open an item that had nothing of its own to say. */
  open = (item: string, opening: Opening) => this.send('PUT', `/access/${item}/opening`, { opening, expected: null })
  suspend = (member: string, suspended: boolean) => this.send('PUT', `/members/${member}/status`, { suspended })
}

interface People {
  /** Invites someone, gives them the role, in the course unless told otherwise, and has them join on a device of the learner's kind. */
  arrive: (role?: string, where?: 'organization') => Promise<Person>
  /** Opens the link someone was sent. */
  accept: (name: string, link: string) => Promise<Person>
  /** Someone who has no account here. */
  stranger: () => Promise<{ page: Page; words: Words }>
}

export const test = base.extend<People & { faults: string[]; expected: Set<number>; words: Words; device: (passkeys?: Credential[]) => Promise<Page> }, { staff: Staff }>({
  staff: [async ({ playwright }, use) => {
    const request = await playwright.request.newContext({ baseURL: origin, storageState: ownerState })
    await use(await Staff.open(request))
    await request.dispose()
  }, { scope: 'worker' }],
  words: async ({ locale }, use) => use(await wordsOf(locale ?? 'en')),
  expected: async ({}, use) => use(new Set()),
  // Checked for every test, whatever it was about.
  faults: [async ({}, use) => {
    const faults: string[] = []
    await use(faults)
    expect(faults, 'faults in the pages it opened').toEqual([])
  }, { auto: true }],
  device: async ({ browser, contextOptions, viewport, hasTouch, isMobile, userAgent, deviceScaleFactor, locale, colorScheme, faults, expected }, use) => {
    const contexts: BrowserContext[] = []
    const options: BrowserContextOptions = { ...contextOptions, viewport, hasTouch, isMobile, userAgent, deviceScaleFactor, locale, colorScheme, baseURL: origin }
    await use(async passkeys => {
      const context = await (browser as Browser).newContext(options)
      contexts.push(context)
      const page = await context.newPage()
      watch(page, faults, expected)
      if (passkeys) {
        const { cdp, authenticatorId } = await authenticator(page)
        for (const credential of passkeys) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential })
      }
      return page
    })
    await Promise.all(contexts.map(context => context.close()))
  },
  accept: async ({ device, words, expected }, use) => use(async (name, link) => {
    const page = await device()
    const joined = await join(page, link, words)
    return new Person(name, '', page, words, () => passkeysOf(joined), device, expected)
  }),
  arrive: async ({ staff, device, words, expected }, use) => {
    await use(async (role, where) => {
      const name = `Robin ${crypto.randomUUID().slice(0, 8)}`
      const { member, link } = await staff.invite(name)
      if (role) await staff.give(member.id, role, where && staff.organization)
      const page = await device()
      const joined = await join(page, link.url, words)
      return new Person(name, member.id, page, words, () => passkeysOf(joined), device, expected)
    })
  },
  stranger: async ({ device, words }, use) => use(async () => ({ page: await device(), words })),
})
export { expect }
