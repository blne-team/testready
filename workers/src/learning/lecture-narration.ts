import { encodeClipTimes, narrationLimits, packBatches, type PreparedNarration } from '@testready/shared'
import { admitMedia, runMediaQueue, siteMedia, synthesizeSpeech } from '../ai/capabilities'
import { auditStatement } from '../platform/audit'
import { AiProviderError, fail, type Bindings, type RequestContext } from '../platform/http'
import { lectureFrom, lectureRead } from '../platform/learning-visibility'
import { AccountRepository, notFound } from '../platform/request'
import { claimed, claimStatement, serveStoredObject, storeObject, uploadedAt, type StoredBytes } from '../platform/stored-objects'
import { lessonStepsOf } from '../platform/lesson-pages'
import { author, learningOfItem, staffLearning, type Role } from './authoring-store'
import { lectureSays, lessonClips, lessonNarration, narrationColumn, says, type SpokenStep } from './narration-clips'

/** Why a lesson's narration was not prepared: the lecture is out of reach, the site has no speech provider, or a limit or the provider refused. */
export type Unprepared = 'missing' | 'unavailable' | 'rate_limited' | 'narration_failed'

/** The answer for a narration that was not prepared. */
export function unprepared(c: RequestContext, reason: Unprepared) {
  switch (reason) {
    case 'missing': return notFound(c)
    case 'unavailable': return fail(c, 'ai_unavailable', 503)
    case 'rate_limited': return fail(c, 'rate_limited', 429)
    case 'narration_failed': return fail(c, 'narration_failed', 502)
  }
}

/**
 * Stores narration clip `clip`, synthesized by `synthesize` only when nothing claimable is stored under it yet
 * (`uploadedAt`), and answers its bytes as stored. A clip is named by what decides its audio (`clipOf`), not by
 * its bytes, and speech differs from one synthesis of the same text to the next: a clip already stored under its name, by
 * an earlier preparation or a concurrent one, is that narration, and is kept as it is rather than synthesized or stored again.
 * Its word times are true of that take alone, so they are stored with it, as its object's metadata (`words`).
 */
async function storedClip(env: Bindings, clip: string, synthesize: () => ReturnType<typeof synthesizeSpeech>) {
  const stored = await uploadedAt(env, clip)
  if (stored !== null) return stored
  const { audio, mediaType, times } = await synthesize()
  // A concurrent preparation that stored its own take of the clip first keeps it (`storeObject`).
  return storeObject(env, clip, audio, mediaType, times ? { words: encodeClipTimes(times) } : {})
}

/** The first of `clips`, each saying `said(clip)`, that one request synthesizes (`narrationLimits`). */
const narrationRound = (clips: readonly string[], said: (clip: string) => string) => packBatches(clips, {
  envelopeBytes: 0, maxBytes: narrationLimits.textBytes, maxEntries: narrationLimits.clipsPerRequest,
  entryBytes: clip => new TextEncoder().encode(said(clip)).length,
})[0] ?? []

/** A step as its row reads it, its operations and cues as JSON. */
type StepRow = Pick<SpokenStep, 'id' | 'say'> & { ops: string; cues: string | null }
const spokenStep = ({ id, say, ops, cues }: StepRow): SpokenStep =>
  ({ id, say, ops: JSON.parse(ops) as SpokenStep['ops'], ...cues && { cues: JSON.parse(cues) as SpokenStep['cues'] } })

/** The prepared narration of one lecture's lesson: synthesizing its clips for authors in rounds, and serving them. */
export class LectureNarration extends AccountRepository {
  constructor(private readonly c: RequestContext, private readonly lectureId: string) { super(c) }

  /**
   * The draft lesson of the lecture as its narration reads it, while the author may `role` it, at `revision` when given:
   * the draft's revision, the lesson's language (null without a lesson), each step in playing order with what it says,
   * and the clips the lecture claims. Only the steps are read, whatever the size of their pages.
   */
  private async draft(role: Role, revision?: number) {
    const from = 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id'
    const where = `l.id = ?3 AND ${author(role)} AND (?4 IS NULL OR l.revision = ?4)`
    const args = [...await this.args(), this.lectureId, revision ?? null] as const
    const [lecture, steps] = await this.db.batch([
      this.db.prepare(`SELECT l.revision, json_extract(l.draft, '$.lesson.lang') AS lang, ${narrationColumn('l.id')} ${from} WHERE ${where}`).bind(...args),
      this.db.prepare(`SELECT json_extract(step.value, '$.id') AS id, json_extract(step.value, '$.say') AS say,
          json_extract(step.value, '$.ops') AS ops, json_extract(step.value, '$.cues') AS cues
        ${from} JOIN ${lessonStepsOf('l.id', 'draft')} WHERE ${where} ORDER BY page.position, step.key`).bind(...args),
    ])
    const row = lecture!.results[0] as { revision: number; lang: string | null; clips: string } | undefined
    return row && { revision: row.revision, lang: row.lang, steps: (steps!.results as unknown as StepRow[]).map(spokenStep), claimed: JSON.parse(row.clips) as string[] }
  }

  /**
   * The clips publishing the draft at `revision` needs, with the site's speech provider (none without one or without a
   * lesson), and how many of them the lecture does not claim yet; null when the author may not read the draft at that
   * revision.
   */
  async needed(revision: number) {
    const draft = await this.draft('read', revision)
    if (!draft) return null
    const voice = (await siteMedia(this.c)).speech
    if (!voice || draft.lang === null) return { clips: [], missing: 0 }
    const clips = [...new Set((await lessonClips(voice, draft.lang, draft.steps)).flatMap(step => step.parts.map(part => part.clip)))]
    const claimed = new Set(draft.claimed)
    return { clips, missing: clips.filter(clip => !claimed.has(clip)).length }
  }

  /**
   * Prepares one round of the narration of the lecture's draft lesson, as an author who may narrate it. Of the distinct
   * clips its steps say that the lecture does not claim, keeps each stored under its name already, and synthesizes at
   * most a round (`narrationRound`) of the others in the lesson's language and stores them (`storedClip`); then
   * claims those clips and names every claimed clip of the lesson for the lecture. Answers the narration so far and how
   * many clips remain for the next round. A provider failure still claims and names the clips made before it, so a retry
   * synthesizes only the rest.
   */
  async prepare(): Promise<PreparedNarration | Unprepared> {
    const { c } = this
    const draft = await this.draft('narrate')
    if (!draft) return 'missing'
    const voice = (await siteMedia(c)).speech
    if (!voice) return 'unavailable'
    if (draft.lang === null) return { revision: draft.revision, narration: null, remaining: 0 }
    const language = draft.lang
    const said = new Map((await lessonClips(voice, language, draft.steps)).flatMap(step => step.parts.map(part => [part.clip, part.say] as const)))
    const claimedNow = new Set(draft.claimed)
    const wanted = [...said.keys()].filter(clip => !claimedNow.has(clip))

    const { results: kept } = await this.db.prepare(`SELECT key AS clip FROM stored_files
      WHERE kind = 'narration_clip' AND key IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(wanted)).all<{ clip: string }>()
    const reused = new Set(kept.map(row => row.clip))
    const missing = wanted.filter(clip => !reused.has(clip))
    const round = narrationRound(missing, clip => said.get(clip)!)
    const speech = round.length ? await admitMedia(c, voice) : null
    if (round.length && !speech) return 'rate_limited'
    const uploads: (StoredBytes & { key: string })[] = []
    const failure = await runMediaQueue(round, narrationLimits.concurrency, async clip => {
      const stored = await storedClip(c.env, clip,
        () => synthesizeSpeech(speech!, { text: said.get(clip)!, language, timed: true, abortSignal: c.req.raw.signal }))
      uploads.push({ key: clip, ...stored })
    })

    // The lecture names each clip that is claimed: one stored now within its claim window, or one claimed already. It
    // names it only while the author may still prepare a draft that says its text.
    const args = [...await this.args(), this.lectureId] as const
    const named = wanted.filter(clip => reused.has(clip) || uploads.some(upload => upload.key === clip)).map(clip => ({ clip, said: said.get(clip)! }))
    const timed = uploads.flatMap(({ key, metadata }) => metadata.words ? [{ clip: key, words: metadata.words }] : [])
    const [, , , , claimedClips] = await this.db.batch([
      claimStatement(this.db, 'narration_clip', uploads),
      this.db.prepare(`INSERT INTO narration_times (clip, words)
        SELECT json_extract(value, '$.clip'), json_extract(value, '$.words') FROM json_each(?)
        WHERE ${claimed('narration_clip', "json_extract(value, '$.clip')")} ON CONFLICT DO NOTHING`).bind(JSON.stringify(timed)),
      this.db.prepare(`INSERT INTO lecture_narration (lecture_id, clip, said)
        SELECT l.id, wanted.clip, wanted.said
        FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN (
          SELECT json_extract(value, '$.clip') AS clip, json_extract(value, '$.said') AS said FROM json_each(?4)) wanted
        WHERE l.id = ?3 AND ${claimed('narration_clip', 'wanted.clip')} AND ${author('narrate')} AND ${says('l.id', 'draft', 'wanted.said')}
        ON CONFLICT DO NOTHING`).bind(...args, JSON.stringify(named)),
      auditStatement(this.db, { actor: this.actor, session: args[1], action: 'lecture.narration_prepared', target: this.lectureId, detail: { revision: draft.revision } },
        { sql: `changes() > 0 AND ${staffLearning(learningOfItem('lecture', '?1'))}`, args: [this.lectureId] }),
      this.db.prepare('SELECT json_group_array(clip) AS clips FROM lecture_narration WHERE lecture_id = ?').bind(this.lectureId),
    ])
    if (failure) {
      if (failure.error instanceof AiProviderError) return 'narration_failed'
      throw failure.error
    }
    const clips = JSON.parse((claimedClips!.results[0] as { clips: string }).clips) as string[]
    if (named.some(({ clip }) => !clips.includes(clip))) return 'narration_failed'
    return {
      revision: draft.revision, narration: await lessonNarration(this.db, voice, language, draft.steps, clips),
      remaining: missing.length - round.length,
    }
  }

  /**
   * Serves a clip the lecture claims: to its authors while its draft or publication says the clip's text, and to learners
   * who can read the published lecture while its publication says it.
   */
  async serve(clip: string) {
    const key = await this.db.prepare(`SELECT n.clip AS key ${lectureFrom} JOIN lecture_narration n ON (n.lecture_id, n.clip) = (l.id, ?4)
      WHERE l.id = ?3 AND ((${author('read')} AND ${lectureSays()}) OR (${lectureRead()} AND ${says('l.id', 'publication', 'n.said')}))`)
      .bind(...await this.args(), this.lectureId, clip).first<string>('key')
    return key ? serveStoredObject(this.c, 'narration_clip', key) : notFound(this.c)
  }
}
