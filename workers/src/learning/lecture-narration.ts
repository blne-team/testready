import { narrationLimits, type LectureDeck, type Locale, type PreparedNarration } from '@testready/shared'
import { synthesizeSpeech } from '../ai/capabilities'
import { auditStatement } from '../platform/audit'
import { AiProviderError, type RequestContext } from '../platform/http'
import { lectureFrom } from '../platform/learning-visibility'
import { AccountRepository, notFound } from '../platform/request'
import { contentLocaleSql } from '../platform/site-languages'
import { serveStoredObject } from '../platform/stored-objects'
import { author, learningOfItem, lectureReady, staffLearning } from './authoring-store'
import { deckClips, deckNarration, lectureSays, narrationObjectKey, narrationVoice, says } from './narration-clips'
import { lectureRead } from './repository'

/** Why a deck's narration was not prepared: the lecture is out of reach, the site has no speech provider, or a limit or the provider refused. */
export type Unprepared = 'missing' | 'unavailable' | 'rate_limited' | 'narration_failed'

/** The answer for a narration that was not prepared. */
export function unprepared(c: RequestContext, reason: Unprepared) {
  switch (reason) {
    case 'missing': return notFound(c)
    case 'unavailable': return c.json({ error: 'ai_unavailable' }, 503)
    case 'rate_limited': return c.json({ error: 'rate_limited' }, 429)
    case 'narration_failed': return c.json({ error: 'narration_failed' }, 502)
  }
}

/**
 * Runs `task` on each item, at most `limit` at a time, and stops starting tasks once one fails. Answers the first failure,
 * after the tasks already started have settled.
 */
async function eachLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>) {
  const queue = items[Symbol.iterator]()
  let failure: { error: unknown } | undefined
  const worker = async () => {
    for (let next = queue.next(); !next.done && !failure; next = queue.next()) {
      await task(next.value).catch((error: unknown) => { failure ??= { error } })
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return failure
}

/** The prepared narration of one lecture's deck: synthesizing its clips for authors, and serving them. */
export class LectureNarration extends AccountRepository {
  constructor(private readonly c: RequestContext, private readonly lectureId: string) { super(c) }

  /**
   * Prepares the narration of the lecture's draft deck, as an author who may `role` it, and when given, only at `revision`;
   * to `publish`, only a draft that publishing would accept. Synthesizes each distinct beat whose clip no lecture claims,
   * then claims every clip of the deck for the lecture. Each synthesis is stored under a fresh key, and a clip is reused
   * only by copying the key of a claim that still keeps it, in the statement that claims it: a key the sweep finds
   * unclaimed is never claimed again, so the sweep never deletes the bytes of a claim. A provider failure still claims the
   * clips made before it, so a retry synthesizes only the rest.
   */
  async prepare(role: 'narrate' | 'publish', revision?: number): Promise<PreparedNarration | Unprepared> {
    const { c } = this
    const args = [...await this.args(), this.lectureId] as const
    const publishable = role === 'publish' ? `AND l.published_revision IS NOT l.revision AND ${lectureReady('l.draft', 'l.id', { publishing: true })}` : ''
    const row = await this.db.prepare(`SELECT l.revision, json_extract(l.draft, '$.deck') AS deck, ${contentLocaleSql} AS contentLocale
      FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id
      WHERE l.id = ?3 AND ${author(role)} AND (?4 IS NULL OR l.revision = ?4) ${publishable}`)
      .bind(...args, revision ?? null).first<{ revision: number; deck: string | null; contentLocale: Locale }>()
    if (!row) return 'missing'
    const voice = narrationVoice(c.get('aiMedia').speech, row.contentLocale)
    if (!voice) return 'unavailable'
    const deck = row.deck ? JSON.parse(row.deck) as LectureDeck : null
    if (!deck) return { revision: row.revision, narration: null }
    // A stored deck has at most `narrationLimits.clips` beats, which bounds the work of one request.
    const beats = new Map((await deckClips(voice, deck)).flatMap(slide => slide.beats).map(beat => [beat.clip, beat.say]))

    const { results: kept } = await this.db.prepare(`SELECT DISTINCT clip FROM lecture_narration WHERE clip IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify([...beats.keys()])).all<{ clip: string }>()
    const reused = new Set(kept.map(row => row.clip))
    const missing = [...beats.keys()].filter(clip => !reused.has(clip))
    if (missing.length && !(await c.env.LEARNING_AI_LIMIT.limit({ key: this.actor })).success) return 'rate_limited'
    const stored: { clip: string; key: string }[] = []
    const failure = await eachLimited(missing, narrationLimits.concurrency, async clip => {
      const { audio, mediaType } = await synthesizeSpeech(voice.speech, { text: beats.get(clip)!, language: voice.language, abortSignal: c.req.raw.signal })
      const key = narrationObjectKey()
      await c.env.LECTURE_RECORDINGS.put(key, audio, { httpMetadata: { contentType: mediaType } })
      stored.push({ clip, key })
    })

    // A clip is claimed only with bytes that exist: those stored now, or those another claim still keeps. It is claimed
    // only while the author may still prepare a draft that says its beat.
    const claims = [...[...reused].map(clip => ({ clip, key: null })), ...stored].map(claim => ({ ...claim, said: beats.get(claim.clip)! }))
    const [, , claimed] = await this.db.batch([
      this.db.prepare(`INSERT INTO lecture_narration (lecture_id, clip, said, object_key)
        SELECT l.id, claim.clip, claim.said, claim.object_key
        FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN (
          SELECT json_extract(value, '$.clip') AS clip, json_extract(value, '$.said') AS said, COALESCE(json_extract(value, '$.key'),
            (SELECT kept.object_key FROM lecture_narration kept WHERE kept.clip = json_extract(value, '$.clip') LIMIT 1)) AS object_key
          FROM json_each(?4)) claim
        WHERE l.id = ?3 AND claim.object_key IS NOT NULL AND ${author(role)} AND ${says('l.draft', 'claim.said')}
        ON CONFLICT DO NOTHING`).bind(...args, JSON.stringify(claims)),
      auditStatement(this.db, { actor: this.actor, session: args[1], action: 'lecture.narration_prepared', target: this.lectureId, detail: { revision: row.revision } },
        { sql: `changes() > 0 AND ${staffLearning(learningOfItem('lecture', '?1'))}`, args: [this.lectureId] }),
      this.db.prepare('SELECT json_group_array(clip) AS clips FROM lecture_narration WHERE lecture_id = ?').bind(this.lectureId),
    ])
    if (failure) {
      if (failure.error instanceof AiProviderError) return 'narration_failed'
      throw failure.error
    }
    const clips = JSON.parse((claimed!.results[0] as { clips: string }).clips) as string[]
    return { revision: row.revision, narration: await deckNarration(voice, deck, clips) }
  }

  /**
   * Serves a clip the lecture claims: to its authors while its draft or publication says the clip's beat, and to learners
   * who can read the published lecture while its publication says it. A clip's name decides its audio, so the browser may
   * keep it.
   */
  async serve(clip: string) {
    const key = await this.db.prepare(`SELECT n.object_key ${lectureFrom} JOIN lecture_narration n ON (n.lecture_id, n.clip) = (l.id, ?4)
      WHERE l.id = ?3 AND ((${author('read')} AND ${lectureSays()}) OR (${lectureRead()} AND ${says('l.publication', 'n.said')}))`)
      .bind(...await this.args(), this.lectureId, clip).first<string>('object_key')
    return key
      ? serveStoredObject(this.c, this.c.env.LECTURE_RECORDINGS, key, { immutableForSeconds: narrationLimits.browserCacheSeconds })
      : notFound(this.c)
  }
}
