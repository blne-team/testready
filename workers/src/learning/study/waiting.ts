import { homeLimits, type LearnerHome } from '@testready/shared'
import { lectureOpens } from '../../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { attemptOpens, learningMistakes, openMistakes, setMistakes } from '../../catalog/questions/attempts'
import { courseTables } from '../../catalog/courses'
import { examOpens, examQuestions, setOpens } from '../../catalog/questions/releases'
import { sqlNow } from '../../platform/clock'

type Running = { id: string; title: string; attemptId: string; deadlineAt: number }
type Place = { kind: 'learning' | 'set'; id: string; title: string; count: number }

/** What waits for a member beside the lesson they are in: exams, of the courses on their Home alone, and mistakes wherever they made them. */
export class Waiting extends ScopedRepository {
  async all(): Promise<LearnerHome['waiting']> {
    const [running, exams, places] = await this.db.batch([
      this.prepare(`${withMe} SELECT a.exam_id AS id, a.title, a.id AS attemptId, a.deadline_at AS deadlineAt FROM attempts a WHERE a.organization_id = ?1 AND a.member_id = ${me}
        AND a.kind = 'exam' AND a.status = 'in_progress' AND a.deadline_at > ${sqlNow} AND ${attemptOpens} ORDER BY a.deadline_at LIMIT 1`),
      this.prepare(`${withMe}, ${courseTables} SELECT e.id, json_extract(e.publication, '$.title') AS title, json_extract(e.publication, '$.minutes') AS minutes, ${examQuestions('e.publication', 'e.collection_id')} AS questionCount
        FROM courses CROSS JOIN collection_exams e INDEXED BY collection_exams_collection ON e.organization_id = ?1 AND e.collection_id = courses.id WHERE courses.home AND ${examOpens('e', 'practice.submit')} AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.organization_id = ?1 AND a.exam_id = e.id AND a.member_id = ${me})
        ORDER BY title COLLATE NOCASE, e.id LIMIT ${homeLimits.exams}`),
      // Practising a set also asks what a learning's checkpoints ask, so a set is named only for mistakes no learning holds.
      this.prepare(`${withMe}, ${openMistakes}, ${learningMistakes(lectureOpens('l', 'g'), (set, collection) => setOpens(set, collection, 'practice.submit'))}, ${setMistakes}
        SELECT 'learning' AS kind, g.id, json_extract(g.publication, '$.title') AS title, COUNT(*) AS count, MAX(missed.submission_order) AS latest
          FROM learning_mistakes missed JOIN learnings g ON g.organization_id = ?1 AND g.id = missed.learning_id GROUP BY g.id
        UNION ALL SELECT 'set', d.id, d.title, COUNT(*), MAX(missed.submission_order) FROM set_mistakes missed JOIN practice_sets d ON d.organization_id = ?1 AND d.id = missed.practice_set_id
          WHERE ${setOpens('d.id', 'd.collection_id', 'practice.submit')} GROUP BY d.id
          HAVING SUM(NOT EXISTS (SELECT 1 FROM learning_mistakes held WHERE (held.practice_set_id, held.question_id) = (missed.practice_set_id, missed.question_id))) > 0
        ORDER BY latest DESC LIMIT ${homeLimits.mistakes}`),
    ])
    const exam = running!.results[0] as Running | undefined
    return {
      exam: exam ? { id: exam.id, title: exam.title, attemptId: exam.attemptId, remainingMs: Math.max(0, exam.deadlineAt - Date.now()) } : null,
      exams: exams!.results as LearnerHome['waiting']['exams'],
      mistakes: (places!.results as Place[]).map(({ kind, id, title, count }) => ({ place: { kind, id, title }, count })),
    }
  }
}
