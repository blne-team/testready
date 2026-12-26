import { newId } from '@testready/shared'

type Answer = Record<string, { id: string; revision: number }>
type Step = string | [tool: string, input: object]

const page = {
  id: 'fire', regions: [{ id: 'notes', kind: 'flow', box: { x: 5, y: 5, width: 90, height: 90 } }],
  objects: [{ id: 'title', region: 'notes', kind: 'heading', text: 'Three things a fire needs' }, { id: 'rule', region: 'notes', kind: 'text', text: 'Heat, fuel and air.' }],
  steps: [{ id: 's1', say: 'A fire needs three things.', ops: [{ op: 'add', id: 'title' }] }, { id: 's2', say: 'Take one away, and it goes out.', ops: [{ op: 'add', id: 'rule' }] }],
}

/**
 * What the journeys' model does for a teacher or an office, a step at a time, from what its tools have answered so far: a
 * tool to call, or what it says at the end.
 */
export function drafted(told: string, on: { id?: string }, answers: Answer[]): Step {
  if (told.includes('Draft a path on fire safety')) {
    const lecture = (answers[0] as unknown as { modules: { lectures: { id: string; revision: number }[] }[] } | undefined)?.modules[0]!.lectures[0]
    const steps: (() => Step)[] = [
      () => ['save_learning', { courseId: on.id, title: 'Fire safety', description: 'How a fire starts and stops.', modules: [{ title: 'The basics', lectures: [{ title: 'What a fire needs', objectives: 'Name the three things a fire needs.' }] }] }],
      () => ['write_lesson', { lectureId: lecture!.id, revision: lecture!.revision, lang: 'en', order: [page.id], pages: [page] }],
      // It looks at the page as learners see it, and puts right what it finds.
      () => ['view_page', { lectureId: lecture!.id, page: 1 }],
      () => ['correct_page', { lectureId: lecture!.id, revision: answers[2]!.revision, page: 1, replace: [{ id: 'rule', find: 'Heat, fuel and air.', with: 'Heat, fuel and oxygen.' }] }],
      () => 'I drafted one lecture. It still needs questions.',
    ]
    return steps[answers.length]!()
  }
  if (told.includes('Open this course')) return answers.length ? 'I propose to open it.' : ['publish', { kind: 'course', id: on.id }]
  if (told.includes('group for the evening class')) return answers.length ? 'I propose this group.' : ['save_group', { name: `Evening ${newId().slice(-6)}` }]
  return 'What shall I prepare?'
}
