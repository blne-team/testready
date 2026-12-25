import { minuteMs, type AttemptStart, type HostedErrorCode, type PracticeMode } from '@testready/shared'
import { authorize, type Scope } from '../access/access'
import { learningOpens, lectureOpens } from '../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../access/repository'
import { learningMistakes, mistakeOrder, openMistakes, setMistakes } from '../catalog/questions/attempts'
import { examOpens, newestRelease, sectionReleases, setOpens } from '../catalog/questions/releases'

/** Why an attempt did not start. */
export type StartRefusal = Extract<HostedErrorCode, 'sign_in_required' | 'not_allowed' | 'not_found' | 'no_mistakes' | 'exam_changed'>
const refusals = { 401: 'sign_in_required', 403: 'not_allowed', 404: 'not_found' } as const

/** The `attempts` row an origin starts: the columns of its kind as SQL, read `from` where the learner may start it. */
interface AttemptRow { tables?: string[]; columns: Record<string, string>; from: string; args: unknown[] }
/**
 * The questions it asks: a SELECT of `asked` columns from `fresh a`, the attempt just started, in the order `sort` gives.
 * `from` ends in any conditions of its own, so a limit may follow.
 */
interface Questions { tables?: string[]; item: string; from: string; sort: string; args: unknown[] }
const setQuestion = 'q.practice_set_id, q.version, NULL AS lecture_id, NULL AS lecture_revision, q.id AS question_id'
/** The questions `q` of the release attempt `a` pins. */
const releaseQuestions = 'fresh a JOIN catalog_questions q ON (q.organization_id, q.practice_set_id, q.version) = (?1, a.practice_set_id, a.version)'
/** SQLite reads a negative limit as none. */
const atMost = (count: number | undefined) => count ?? -1

/**
 * Where an attempt gets its questions. Starting one is the same for all: write the attempt if the learner may start it,
 * choose its questions and count them, in one transaction. Each kind says which row, which questions, and why not.
 */
abstract class Origin extends ScopedRepository {
  /** The attempt row; its own arguments begin at ?6. */
  protected abstract row(): AttemptRow
  /** The questions; their own arguments begin at ?5. */
  protected abstract questions(): Questions
  /** Why `begin` started nothing. */
  abstract refusal(): Promise<StartRefusal>

  /** Starts attempt `id`. `digest` names what was asked for, so a repeated start changes nothing. */
  async begin(id: string, digest: string) {
    const { tables = [], columns, from, args } = this.row()
    const asked = this.questions()
    const fresh = `fresh AS (SELECT * FROM attempts begun WHERE (begun.organization_id, begun.member_id, begun.id, begun.start_digest) = (?1, ${me}, ?3, ?4)
      AND NOT EXISTS (SELECT 1 FROM attempt_items n WHERE (n.organization_id, n.member_id, n.attempt_id) = (?1, begun.member_id, begun.id)))`
    await this.db.batch([
      this.prepare(`${[withMe, ...tables].join(', ')} INSERT INTO attempts (organization_id, member_id, id, start_digest, updated_at, status, position, revision, question_count, ${Object.keys(columns).join(', ')})
        SELECT ?1, ${me}, ?3, ?4, ?5, 'in_progress', 0, 0, 0, ${Object.values(columns).join(', ')} FROM ${from} ON CONFLICT DO NOTHING`, id, digest, Date.now(), ...args),
      this.prepare(`${[withMe, ...asked.tables ?? [], fresh].join(', ')}, asked AS MATERIALIZED (SELECT ${asked.item}, ${asked.sort} AS sort FROM ${asked.from})
        INSERT INTO attempt_items (organization_id, member_id, attempt_id, position, practice_set_id, version, lecture_id, lecture_revision, question_id)
        SELECT ?1, a.member_id, a.id, ROW_NUMBER() OVER (ORDER BY asked.sort) - 1, asked.practice_set_id, asked.version, asked.lecture_id, asked.lecture_revision, asked.question_id
        FROM fresh a JOIN asked`, id, digest, ...asked.args),
      this.prepare(`${withMe} UPDATE attempts SET question_count = (SELECT COUNT(*) FROM attempt_items n WHERE (n.organization_id, n.member_id, n.attempt_id) = (?1, attempts.member_id, attempts.id))
        WHERE (organization_id, member_id, id, start_digest, question_count) = (?1, ${me}, ?3, ?4, 0)`, id, digest),
    ])
  }

  /** The refusal when the learner may not practise at `place`; null when they may. */
  protected async refusedAt(place: string): Promise<StartRefusal | null> {
    const decision = await authorize(this.scope, 'practice.submit', place)
    return decision.allowed ? null : refusals[decision.status]
  }
  protected async holds(sql: string, ...args: unknown[]) {
    return !!await this.prepare(`SELECT 1 ${sql}`, ...args).first()
  }
}

/** How a mode chooses among the questions of a set's release: from which rows, in what order, and what there must be. */
const draws: Record<PracticeMode, { tables: string[]; from: string; sort: string; needs: string }> = {
  sequential: { tables: [], from: releaseQuestions, sort: 'q.position', needs: '1' },
  random: { tables: [], from: releaseQuestions, sort: 'random()', needs: '1' },
  mistakes: {
    tables: [openMistakes, setMistakes], sort: 'q.position', needs: 'EXISTS (SELECT 1 FROM set_mistakes missed WHERE missed.practice_set_id = r.practice_set_id)',
    from: `${releaseQuestions} JOIN set_mistakes missed ON (missed.practice_set_id, missed.version, missed.question_id) = (q.practice_set_id, q.version, q.id)`,
  },
}

/** A practice set at its newest release, in a mode. */
class SetOrigin extends Origin {
  private readonly draw
  private static readonly offered = `practice_sets d JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id AND ${newestRelease('r')} WHERE d.organization_id = ?1`

  constructor(scope: Scope, private readonly start: Extract<AttemptStart, { kind: 'set' }>) {
    super(scope)
    this.draw = draws[start.mode]
  }

  protected row() {
    return {
      tables: this.draw.tables, columns: { kind: "'set'", mode: '?7', collection_id: 'd.collection_id', practice_set_id: 'd.id', version: 'r.version', title: 'r.title' },
      from: `${SetOrigin.offered} AND d.id = ?6 AND ${setOpens('d.id', 'd.collection_id', 'practice.submit')} AND ${this.draw.needs}`, args: [this.start.setId, this.start.mode],
    }
  }
  protected questions() {
    return { ...this.draw, item: setQuestion, from: `${this.draw.from} ORDER BY sort LIMIT ?5`, args: [atMost(this.start.count)] }
  }
  async refusal() {
    const refused = await this.refusedAt(this.start.setId)
    if (refused) return refused
    // A released set always has questions, so where it opens only having no mistakes keeps an attempt from starting.
    return await this.holds(`FROM ${SetOrigin.offered} AND d.id = ?3 AND ${setOpens('d.id', 'd.collection_id', 'practice.submit')}`, this.start.setId) ? 'no_mistakes' : 'not_found'
  }
}

/** The checkpoint of a published lecture: its questions in its author's order, at the release the lecture keeps. */
class CheckpointOrigin extends Origin {
  constructor(scope: Scope, private readonly start: Extract<AttemptStart, { kind: 'checkpoint' }>) { super(scope) }

  protected row() {
    return {
      columns: { kind: "'checkpoint'", collection_id: 'g.collection_id', practice_set_id: 'r.practice_set_id', version: 'r.version', title: 'r.title', checkpoint_lecture_id: 'l.id' },
      from: `learning_lectures l JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id JOIN catalog_releases r
        ON (r.organization_id, r.practice_set_id, r.version) = (?1, l.checkpoint_set_id, json_extract(l.publication, '$.practice.version'))
        WHERE l.organization_id = ?1 AND l.id = ?6 AND ${lectureOpens('l', 'g')} AND ${setOpens('r.practice_set_id', 'g.collection_id', 'practice.submit')}`, args: [this.start.lectureId],
    }
  }
  protected questions() {
    return {
      item: setQuestion, sort: 'chosen.key', args: [], from: `${releaseQuestions} JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = a.checkpoint_lecture_id
        JOIN json_each(l.publication, '$.practice.questionIds') chosen ON chosen.value = q.id`,
    }
  }
  async refusal() { return 'not_found' as const }
}

/** The learner's open mistakes in a learning, in syllabus order: its lessons' questions and its checkpoints'. */
class MistakesOrigin extends Origin {
  private readonly tables = [openMistakes, learningMistakes(lectureOpens('l', 'g'), (set, collection) => setOpens(set, collection, 'practice.submit'))]

  constructor(scope: Scope, private readonly start: Extract<AttemptStart, { kind: 'mistakes' }>) { super(scope) }

  protected row() {
    return {
      tables: this.tables, columns: { kind: "'mistakes'", collection_id: 'g.collection_id', learning_id: 'g.id', title: "json_extract(g.publication, '$.title')" },
      from: `learnings g WHERE g.organization_id = ?1 AND g.id = ?6 AND ${learningOpens('g')} AND EXISTS (SELECT 1 FROM learning_mistakes WHERE learning_id = g.id)`, args: [this.start.learningId],
    }
  }
  protected questions() {
    return {
      tables: this.tables, item: 'missed.practice_set_id, missed.version, missed.lecture_id, missed.lecture_revision, missed.question_id', sort: `ROW_NUMBER() OVER (ORDER BY ${mistakeOrder.map(column => `missed.${column}`).join(', ')})`,
      from: 'fresh a JOIN learning_mistakes missed ON missed.learning_id = a.learning_id ORDER BY sort LIMIT ?5', args: [atMost(this.start.count)],
    }
  }
  async refusal() {
    return await this.holds(`FROM learnings g WHERE g.organization_id = ?1 AND g.id = ?3 AND ${learningOpens('g')}`, this.start.learningId) ? 'no_mistakes' : 'not_found'
  }
}

/** A published exam, at the terms the learner read: each section draws its count at random, and all are asked in random order. */
class ExamOrigin extends Origin {
  constructor(scope: Scope, private readonly start: Extract<AttemptStart, { kind: 'exam' }>) { super(scope) }

  protected row() {
    const term = (name: string) => `json_extract(e.publication, '$.${name}')`
    return {
      columns: { kind: "'exam'", collection_id: 'e.collection_id', exam_id: 'e.id', title: term('title'), pass_percent: term('passPercent'), started_at: '?5', deadline_at: `?5 + ${term('minutes')} * ${minuteMs}` },
      from: `collection_exams e WHERE e.organization_id = ?1 AND e.id = ?6 AND e.published_revision = ?7 AND ${examOpens('e', 'practice.submit')}`, args: [this.start.examId, this.start.revision],
    }
  }
  protected questions() {
    return {
      item: 'practice_set_id, version, NULL AS lecture_id, NULL AS lecture_revision, question_id', sort: 'random()', args: [],
      from: `(SELECT q.practice_set_id, q.version, q.id AS question_id, json_extract(s.value, '$.count') AS wanted, ROW_NUMBER() OVER (PARTITION BY s.key ORDER BY random()) AS drawn
        FROM fresh a JOIN collection_exams e ON e.organization_id = ?1 AND e.id = a.exam_id JOIN ${sectionReleases('e.publication', 'e.collection_id')}
          JOIN catalog_questions q ON (q.organization_id, q.practice_set_id, q.version) = (?1, r.practice_set_id, r.version)) WHERE drawn <= wanted`,
    }
  }
  /** One who may take the exam read terms that no longer stand: it was published again, or withdrawn. */
  async refusal() { return await this.refusedAt(this.start.examId) ?? 'exam_changed' }
}

const origins: { [Kind in AttemptStart['kind']]: new (scope: Scope, start: Extract<AttemptStart, { kind: Kind }>) => Origin } = {
  set: SetOrigin, checkpoint: CheckpointOrigin, mistakes: MistakesOrigin, exam: ExamOrigin,
}
/** The origin that starts `start`. */
export const originOf = <Kind extends AttemptStart['kind']>(scope: Scope, start: Extract<AttemptStart, { kind: Kind }>): Origin =>
  new (origins[start.kind as Kind])(scope, start)
