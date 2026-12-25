import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useQueryCache } from '@pinia/colada'
import { assistantJob, assistantNeeds, newId, type AssistantChange, type AssistantEvent, type AssistantTurn } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useSave } from '@/app/queries'
import { useSession } from '@/app/session'
import { requestMessage, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { assistantApi } from './api'
import { useHere } from './place'
import type { Picture } from './usePicture'

/** A question under way: what it asked, and the answer as far as it has come. */
export interface Asking { id: string; question: string; about: string | null; picture: Picture | null; text: string; tool: string | null; changes: AssistantChange[] }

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
  const failed = shallowRef<{ message: RequestMessage; question: string; about: string | null; picture: Picture | null } | null>(null)
  /** What they pointed at for their next question, and whether that question is about the page at all. */
  const about = ref<string | null>(null)
  const aboutPage = ref(true)
  watch(() => here.value.label, () => { aboutPage.value = true })
  let request: AbortController | undefined

  /** The latest thing it changed, for a page that shows it. What pages keep of it is read again. */
  const lastChange = shallowRef<AssistantChange>()
  const queries = useQueryCache()
  function changed(change: AssistantChange) {
    lastChange.value = change
    if (change.state !== 'waiting' && change.state !== 'declined') void queries.invalidateQueries({ key: organizationKey(organization.current?.organization.id, []) })
  }
  const replaced = (changes: readonly AssistantChange[], change: AssistantChange) =>
    changes.some(entry => entry.id === change.id) ? changes.map(entry => entry.id === change.id ? change : entry) : [...changes, change]
  /** What the person did about a change shows in the turn it was made in. */
  function settled(change: AssistantChange) {
    turns.value = turns.value.map(turn => turn.changes.some(entry => entry.id === change.id) ? { ...turn, changes: replaced(turn.changes, change) } : turn)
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

  function hear(event: AssistantEvent) {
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
  }, { onSaved: () => undefined })
  /** Why it failed, for the one change it was about, or for the several of an answer it was about `together`. */
  const refused = (changes: readonly AssistantChange[], together: boolean) => settling.value.length > 1 === together && changes.some(({ id }) => settling.value.includes(id)) ? settle.message.value : null

  async function ask(question: string, pointed: string | null = about.value, picture: Picture | null = null) {
    if (asking.value || !question.trim()) return
    const [controller, id] = [new AbortController(), newId()]
    request = controller
    const { place } = here.value
    asking.value = { id, question: question.trim(), about: pointed, picture, text: '', tool: null, changes: [] }
    failed.value = about.value = null
    try {
      if (picture) await assistantApi.show(picture.id, picture.blob, controller.signal)
      if (asking.value?.id !== id) return
      await assistantApi.ask(conversation.value, {
        id, previous: turns.value.at(-1)?.index ?? 0, place: aboutPage.value ? place : { kind: 'page', page: 'none' }, question: question.trim(), locale: i18n.locale, ...pointed && { about: pointed }, ...picture && { picture: picture.id },
      }, controller.signal, hear)
      if (asking.value?.id === id) throw new Error('The answer broke off')
    } catch (error) {
      if (asking.value?.id !== id) return
      const { question: asked, about: at, picture: shown } = asking.value
      asking.value = null
      if (!controller.signal.aborted) {
        session.handleDenied(error)
        failed.value = { message: requestMessage(error, 'assistantFailed'), question: asked, about: at, picture: shown }
      }
    }
  }
  /** Stops the answer under way; the question comes back, to change it or ask it again. */
  function stop() {
    const run = asking.value
    if (!run) return null
    asking.value = null
    // The Worker is told first: it goes on for a page that only went away.
    void assistantApi.stop(run.id).catch(() => undefined).finally(() => {
      request?.abort()
      // What it changed until then is kept with the question.
      if (run.changes.length) void read(conversation.value, new AbortController().signal).catch(() => undefined)
    })
    return run.changes.length ? null : run
  }

  /** Opens an earlier conversation, or the part of this one before what is shown. */
  async function read(id: string, signal: AbortSignal, earlier: number | null = null) {
    const page = await assistantApi.read(id, earlier, signal)
    if (signal.aborted) return
    if (earlier === null) {
      begin()
      conversation.value = id
      turns.value = page.turns
    } else turns.value = [...page.turns, ...turns.value]
    before.value = page.before
  }

  /** Opens beside the page, for a question that begins from something on it. */
  function point(words: string) {
    about.value = words
    open.value = true
  }
  return { available, open, shown, job, here, conversation, turns, before, asking, failed, about, aboutPage, lastChange, begin, ask, stop, read, point, settle: settle.save, busy: settle.busy, refused }
})
