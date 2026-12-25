import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { assistantJob, assistantNeeds, newId, type AssistantChange, type AssistantEvent, type AssistantTurn } from '@testready/shared'
import { about, useKept, useSave } from '@/app/requests/data'
import { HostedRequestError } from '@/app/requests/http'
import { useOrganization } from '@/app/access/organization'
import { useSession } from '@/app/access/session'
import { requestMessage, type RequestMessage } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { assistantApi, pictureUrl } from './api'
import { useHere } from './place'
import type { Picture } from './panel/usePicture'

const prepared = about('teaching')

/** A question under way: what it asked, and the answer as far as it has come. `shown` is where its picture is; `picture` has its bytes on the page that asked. */
export interface Asking { id: string; question: string; about: string | null; shown: string | null; picture: Picture | null; text: string; tool: string | null; changes: AssistantChange[] }

/**
 * The assistant beside the pages (design/platform/assistant.md): one conversation at a time, which stays as the person
 * goes from page to page. Each question says where it was asked, and what they pointed at.
 */
export const useAssistant = defineStore('assistant', () => {
  const [organization, session, i18n, route, here] = [useOrganization(), useSession(), useI18nStore(), useRoute(), useHere()]
  const job = computed(() => assistantJob(here.value.place))
  /** It is there where the person has a model and may be helped, and not while it sleeps or on a page of no organization. */
  const available = computed(() => !!organization.current?.tutorModel && route.meta.for === 'member' && !here.value.asleep && assistantNeeds[job.value].some(organization.may))

  const open = ref(false)
  const shown = computed(() => open.value && available.value)
  const conversation = ref(newId())
  const turns = shallowRef<AssistantTurn[]>([])
  /** Where the turns before those shown begin; null when all are. */
  const before = ref<number | null>(null)
  const asking = ref<Asking | null>(null)
  const failed = shallowRef<{ message: RequestMessage; question: string; about: string | null; picture: Picture | null; shown: string | null } | null>(null)
  /** What they pointed at for their next question, and whether that question is about the page at all. */
  const about = ref<string | null>(null)
  const aboutPage = ref(true)
  watch(() => here.value.label, () => { aboutPage.value = true })
  let request: AbortController | undefined

  const kept = useKept()
  /** It changed something people prepare or manage, which the page they are on shows as it is now. */
  function changed({ state }: AssistantChange) {
    if (state === 'waiting' || state === 'declined') return
    prepared.changed()
    void kept.renew()
  }
  const replaced = (changes: readonly AssistantChange[], change: AssistantChange) =>
    changes.some(entry => entry.id === change.id) ? changes.map(entry => entry.id === change.id ? change : entry) : [...changes, change]
  /** What the person did about a change shows in the turn it was made in. */
  function settled(change: AssistantChange) {
    const has = ({ changes }: Pick<Asking, 'changes'>) => changes.some(entry => entry.id === change.id)
    turns.value = turns.value.map(turn => has(turn) ? { ...turn, changes: replaced(turn.changes, change) } : turn)
    if (asking.value && has(asking.value)) asking.value = { ...asking.value, changes: replaced(asking.value.changes, change) }
    changed(change)
  }

  function begin() {
    request?.abort()
    conversation.value = newId()
    turns.value = []
    before.value = about.value = asking.value = failed.value = null
    aboutPage.value = true
  }
  // What was said belongs to one person in one organization.
  watch(() => organization.current?.member.id, () => {
    begin()
    open.value = false
  })

  /** Hears what comes for a page that still listens. */
  const hearing = (signal: AbortSignal) => (event: AssistantEvent) => { if (!signal.aborted) hear(event) }
  function hear(event: AssistantEvent) {
    if ('asked' in event) {
      const { id, question, about: at, picture } = event.asked
      const mine = asking.value?.id === id ? asking.value.picture : null
      // All that came of it follows, so what was heard before is heard again.
      asking.value = { id, question, about: at, shown: mine?.preview ?? (picture && pictureUrl(picture)), picture: mine, text: '', tool: null, changes: [] }
      return
    }
    const run = asking.value
    if (!run) return
    if ('text' in event) asking.value = { ...run, text: run.text + event.text, tool: null }
    else if ('restart' in event) asking.value = { ...run, text: '' }
    else if ('tool' in event) asking.value = { ...run, tool: event.tool }
    else if ('change' in event) {
      asking.value = { ...run, changes: replaced(run.changes, event.change) }
      changed(event.change)
    }
    else {
      turns.value = [...turns.value, event.turn]
      asking.value = null
    }
  }

  /** What the person does about changes, one after another and never two at once: which ones it was, for the card that says why it failed. */
  const settling = ref<readonly string[]>([])
  const settle = useSave(async ({ changes, how }: { changes: readonly AssistantChange[]; how: 'undo' | 'press' | 'decline' }, signal) => {
    settling.value = changes.map(({ id }) => id)
    for (const { id } of changes) settled(await assistantApi.settle(id, how, signal))
  })
  /** Why it failed, for the one change it was about, or for the several of an answer it was about `together`. */
  const refused = (changes: readonly AssistantChange[], together: boolean) => settling.value.length > 1 === together && changes.some(({ id }) => settling.value.includes(id)) ? settle.message.value : null

  async function ask(question: string, pointed: string | null = about.value, picture: Picture | null = null) {
    if (asking.value || !question.trim()) return
    const [controller, id] = [new AbortController(), newId()]
    request = controller
    const { place } = here.value
    asking.value = { id, question: question.trim(), about: pointed, shown: picture?.preview ?? null, picture, text: '', tool: null, changes: [] }
    failed.value = about.value = null
    await listen(id, controller, async () => {
      if (picture) await assistantApi.show(picture.id, picture.blob, controller.signal)
      if (asking.value?.id !== id) return
      await assistantApi.ask(conversation.value, {
        id, previous: turns.value.at(-1)?.index ?? 0, place: aboutPage.value ? place : { kind: 'page', page: 'none' }, question: question.trim(), locale: i18n.locale, ...pointed && { about: pointed }, ...picture && { picture: picture.id },
      }, controller.signal, hearing(controller.signal))
    })
  }

  /** Hears answer `id` to its end, from `source`. The Worker goes on without this page, so a connection that breaks is taken up again, once. */
  async function listen(id: string, { signal }: AbortController, source: () => Promise<void>) {
    const goesOn = () => asking.value?.id === id
    const heard = async (from: () => Promise<void>) => {
      await from()
      if (goesOn()) throw new Error('The answer broke off')
    }
    try {
      await heard(source).catch(async error => {
        if (signal.aborted || !goesOn() || error instanceof HostedRequestError) throw error
        // Where nothing of it is left, what broke it off is what there is to say.
        await heard(() => assistantApi.follow(conversation.value, signal, hearing(signal))).catch(again => { throw again instanceof HostedRequestError && again.status !== 404 ? again : error })
      })
    } catch (error) {
      if (!goesOn()) return
      const { question: asked, about: at, picture, shown } = asking.value!
      asking.value = null
      if (signal.aborted) return
      session.handleDenied(error)
      failed.value = { message: requestMessage(error, 'assistantFailed'), question: asked, about: at, picture, shown }
    }
  }

  /** Goes on with an answer that is on its way in this conversation, begun by another page or before this one was opened anew. */
  async function follow() {
    const [controller, at] = [new AbortController(), conversation.value]
    const { signal } = request = controller
    try {
      await assistantApi.follow(at, signal, hearing(signal))
      if (!signal.aborted && asking.value) throw new Error('The answer broke off')
    } catch (error) {
      if (signal.aborted) return
      if (asking.value) await listen(asking.value.id, controller, () => Promise.reject(error))
      // It ended meanwhile, and is there when the conversation is read, or left nothing.
      else await read(at, signal).catch(() => undefined)
    }
  }
  /** Finds the answer someone left behind when they closed the page, as they open the assistant for the first time since. */
  let looked: string | undefined
  watch(shown, async isShown => {
    const member = organization.current?.member.id
    if (!isShown || looked === member) return
    looked = member
    const at = conversation.value
    const running = await assistantApi.running(new AbortController().signal).catch(error => { session.handleDenied(error) })
    if (!running || conversation.value !== at || asking.value || turns.value.length || failed.value) return
    conversation.value = running.conversation
    turns.value = running.turns
    before.value = running.before
    await follow()
  })
  /** Stops the answer under way; the question comes back, to change it or ask it again. */
  function stop() {
    const run = asking.value
    if (!run) return null
    asking.value = null
    const [stopping, at] = [request, conversation.value]
    // The Worker is told first: it goes on for a page that only went away.
    void assistantApi.stop(at, run.id).catch(() => undefined).finally(() => {
      stopping?.abort()
      // What it changed until then is kept with the question, unless they have gone on from here.
      if (run.changes.length && conversation.value === at && !asking.value) void read(at, new AbortController().signal).catch(() => undefined)
    })
    return run.changes.length ? null : run
  }

  /** Opens an earlier conversation, or the part of this one before what is shown. */
  async function read(id: string, signal: AbortSignal, earlier: number | null = null) {
    const page = await assistantApi.read(id, earlier, signal)
    // The part before belongs to the conversation it was asked for.
    if (signal.aborted || (earlier !== null && conversation.value !== id)) return
    if (earlier === null) {
      begin()
      conversation.value = id
      turns.value = page.turns
      if (page.running) void follow()
    } else turns.value = [...page.turns, ...turns.value]
    before.value = page.before
  }

  /** Opens beside the page, for a question that begins from something on it. */
  function point(words: string) {
    about.value = words
    open.value = true
  }
  return { available, open, shown, job, here, conversation, turns, before, asking, failed, about, aboutPage, begin, ask, stop, read, point, settle: settle.save, busy: settle.busy, refused }
})
