# Content

**Status: being built in phase 1.** Built and tested: [collections, practice sets and exams](../../workers/src/management/content/content.ts) as staff write and publish them, and [materials](../../workers/src/catalog/materials/materials.ts) as staff, learners and members with their own use them. So is [authoring learnings and lectures](../../workers/src/learning/authoring/authoring.ts), with their media and narration, and [studying them](../../workers/src/learning/study/study.ts). Practice, the tutor and reviews are next. Part of the [models](README.md). Design: [Access](../platform/access.md), [Preparing lectures with an agent](../authoring-with-agents.md), [Learning](../learning.md).

## Tables

```mermaid
erDiagram
  collections ||--o{ practice_sets : has
  practice_sets ||--o{ practice_set_questions : drafts
  practice_sets ||--o{ catalog_releases : publishes
  catalog_releases ||--o{ catalog_questions : holds
  catalog_questions ||--|| catalog_answer_keys : "answered by"
  collections ||--o{ collection_exams : has
  collections ||--o{ materials : has
  materials ||--o{ material_sections : "at each revision"
  collections ||--o{ learnings : has
  learnings ||--o| learning_guides : has
  learnings ||--o{ learning_modules : has
  learning_modules ||--o{ learning_lectures : has
  learning_lectures ||--o{ lecture_pages : "draft and publication"
  learning_lectures ||--o{ lecture_reviews : "submitted for"
  learning_lectures ||--o{ lecture_narration : says
  learning_lectures ||--o| rewritten_lectures : "rewritten since the daily sweep"
  learning_lectures ||--o{ lecture_media : shows
```

| Table | What changes from today |
| --- | --- |
| `collections` | No audience. Who reads it is a role given at it |
| `practice_sets` | One id for the set and all its releases. A release is the set and a version, with no number of its own |
| `learning_lectures` | `submitted_revision` |
| `lecture_reviews` | New: each submission and what the reviewer answered |
| `narration_times` | New: see [Lessons](lessons.md) |
| All others | The organization in their keys |

**Where a lecture sits.** Until it is published, a lecture is beneath its learning. Publishing moves it beneath its module, and withdrawing moves it back. A trigger does this with the publication, so a preview of one module can never show a lecture that is not published there.

### Reviews on today's schema

Submitting is built before organizations, so it starts in this form. Phase 1 replaces it with the tables above.

```sql
ALTER TABLE learning_lectures ADD COLUMN submitted_revision INTEGER
  CHECK (submitted_revision IS NULL OR submitted_revision = revision);
CREATE TABLE lecture_reviews (
  id TEXT PRIMARY KEY, lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, submitted_by TEXT NOT NULL, submitted_by_name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', submitted_at INTEGER NOT NULL,
  outcome TEXT, reviewed_by TEXT, reviewed_by_name TEXT, comment TEXT, reviewed_at INTEGER,
  CHECK ((outcome IS NULL) = (reviewed_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX lecture_reviews_waiting ON lecture_reviews(lecture_id) WHERE outcome IS NULL;
CREATE INDEX lecture_reviews_lecture ON lecture_reviews(lecture_id, id);
```

## A lecture's life

```mermaid
stateDiagram-v2
  [*] --> Draft : created
  Draft --> Submitted : submitted
  Submitted --> Draft : saved again, or returned
  Submitted --> Published : published by a reviewer
  Draft --> Published : published by someone who may
  Published --> Changed : saved again
  Changed --> Submitted : submitted
  Changed --> Published : published
  Published --> Draft : withdrawn
  Changed --> Draft : withdrawn
```

Learners always see the last publication. *Changed* means there is a newer draft behind it.

## Types

```ts
import type { LectureInput, LessonHeader, LessonPage } from '@testready/shared'

export type LectureState = 'draft' | 'submitted' | 'published' | 'changed'
export interface AuthoredLecture extends LectureInput {
  id: string; learningId: string; moduleId: string; position: number
  revision: number; publishedRevision: number | null; submittedRevision: number | null
  state: LectureState; removable: boolean
}

export interface LectureReview {
  id: string; lectureId: string; revision: number
  submittedBy: { id: string; name: string }; note: string; submittedAt: number
  /** Null while it waits. `superseded` when the draft was saved again or published another way. */
  answer: { outcome: 'published' | 'returned'; by: { id: string; name: string }; comment: string; at: number } | { outcome: 'superseded'; at: number } | null
}

// Why a lecture cannot be submitted or published yet: `Problem`, with `no_lesson` or `narration_missing` (packages/shared/src/authored.ts).

/** One save of a lesson: its header, the order of all its pages, and the pages this save writes. */
export interface LessonSave { header: LessonHeader; order: string[]; pages: LessonPage[] }
```

## Classes

```mermaid
classDiagram
  class ContentRepository {
    +collections(cursor)
    +createCollection(title)
    +renameCollection(id, title, revision)
    +setPaidNote(id, note, revision)
    +setPublished(collection, published, revision)
    +practiceSet(id, cursor)
    +savePracticeSet(id, batch)
    +publishPracticeSet(id, revision)
    +saveExam(id, collection, input, revision)
    +setExamPublished(id, published, revision)
  }
  class LearningAuthoring {
    +workspace(learning)
    +saveLearning(input, revision)
    +saveModule(input, revision)
    +orderSyllabus(order)
    +saveGuide(text, revision)
    +publish(learning, items)
    +withdraw(item)
    +remove(item)
  }
  class LectureAuthoring {
    +create(module, input)
    +lecture(id)
    +saveDetails(id, input, revision)
    +saveLesson(id, save, revision)
    +check(id) LessonProblem[]
    +describeStep(id, step)
    +publish(id, revision)
    +withdraw(id)
    +remove(id)
  }
  class LectureReviews {
    +submit(id, revision, note)
    +waiting(collection, cursor)
    +answer(review, outcome, comment)
  }
  class LectureNarration {
    +prepare(id) PreparedNarration
    +needed(id, revision)
    +serve(clip)
  }
  class Study {
    +home()
    +learnings(cursor)
    +overview(learning)
    +lecture(learning, lecture)
    +savePlace(lecture, revision, step)
    +answer(lecture, question, response)
    +sendFeedback(lecture, feedback)
  }
  class MaterialStore {
    #beganSave(material, save)
    #sectionBatch(material, batch)
    #writeBatch(material, batch)
  }
  class MaterialRepository {
    +materials(collection, cursor)
    +save(material, collection, details, file, revision)
    +saveDetails(material, collection, details, file, revision)
    +writeSections(material, batch)
    +setPublished(material, published, revision)
  }
  class Materials {
    +read(material, revision, from)
    +serveFile(material, revision)
    +beginOwn(learning, material, title, file)
    +writeOwnSections(learning, material, batch)
    +removeOwn(learning, material)
  }
  MaterialStore <|-- MaterialRepository
  MaterialStore <|-- Materials
  LectureReviews ..> LectureAuthoring : publishes through
  LectureAuthoring ..> LectureNarration : needs every clip
```

`LearningAuthoring` and `LectureAuthoring` split today's authoring classes by what they save. `Study` is the learner's side only.

## Rules, and where each is kept

| Rule | Kept by |
| --- | --- |
| Only someone with `content.write` there creates, changes, uploads to or submits a lecture | The access rule in each statement. For an agent, both it and its person need the permission |
| Only someone with `content.publish` publishes, returns or withdraws. Never an agent | The same, and no agent role contains it |
| A submission is for the draft as it stands | A check on the table: `submitted_revision` equals `revision`. A save clears it |
| A lecture is submitted or published only with a lesson and all its narration. What the checks find is advice | `LectureReviews.submit` and `LearningAuthoring.publish` |
| Parts of a learning go live together or not at all | `LearningAuthoring.publish` claims them all first |
| A reviewer publishes exactly what was submitted | `answer` names the revision |
| One review waits at a time, and none is left behind | A unique index, and a trigger that closes it when the submission ends |
| A material changes only when its save is complete | `MaterialStore`: the last batch makes the revision the material's |
| A material supports only practice sets its author may read, or that it supported already | `MaterialRepository.save` |
| A learner's own learning is saved and published at once, with no review | `owner_id` is set |
