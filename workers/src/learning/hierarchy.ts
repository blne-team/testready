const columns = (alias: string) => ['id', 'collection_id', 'parent_id', 'publication', 'published_revision']
  .map(column => `${alias}.${column}`).join(', ')
const publishedChildren = `SELECT ${columns('child')} FROM learning_spaces child JOIN visible_learning_spaces parent
    ON child.parent_id = parent.id AND child.collection_id = parent.collection_id
  WHERE child.published_revision IS NOT NULL`

// A withdrawn space hides its entire branch. Callers still check the collection audience.
/** Every visible published space, for queries that read the whole outline or several unrelated spaces. */
export const visibleLearningSpaces = `WITH RECURSIVE visible_learning_spaces AS (
  SELECT ${columns('s')} FROM learning_spaces s WHERE s.parent_id IS NULL AND s.published_revision IS NOT NULL
  UNION ALL ${publishedChildren}
)`

/** The space `start` resolves to and its ancestors up to the top of its outline. */
const ancestry = (start: string) => `space_ancestry AS (
  SELECT s.parent_id, s.collection_id, s.published_revision FROM learning_spaces s WHERE s.id = ${start}
  UNION ALL
  SELECT parent.parent_id, parent.collection_id, parent.published_revision
    FROM learning_spaces parent JOIN space_ancestry child ON parent.id = child.parent_id AND parent.collection_id = child.collection_id
)`

/** The requested space, when it and every ancestor are published, as the single row of `visible_learning_spaces`. */
const visibleStart = (start: string) => `SELECT ${columns('s')} FROM learning_spaces s
  WHERE s.id = ${start} AND NOT EXISTS (SELECT 1 FROM space_ancestry WHERE published_revision IS NULL)`

/**
 * `visible_learning_spaces` holding only the space `start` names, an SQL expression such as `?3`, when it is visible.
 * Checking one space walks up its ancestors instead of building the whole published outline.
 */
export const visibleLearningSpace = (start: string) => `WITH RECURSIVE ${ancestry(start)},
  visible_learning_spaces AS (${visibleStart(start)})`

/** `visible_learning_spaces` holding the space `start` names, when visible, and its visible descendants. */
export const visibleLearningBranch = (start: string) => `WITH RECURSIVE ${ancestry(start)},
  visible_learning_spaces AS (${visibleStart(start)} UNION ALL ${publishedChildren})`

/** The space of the lesson `lesson` names, for `visibleLearningSpace`. */
export const lessonSpace = (lesson: string) => `(SELECT space_id FROM learning_lessons WHERE id = ${lesson})`

export const visibleLessonSpace = 'EXISTS (SELECT 1 FROM visible_learning_spaces v WHERE v.id = l.space_id)'

export const publishedSpaceFields = `v.id, v.collection_id AS collectionId, v.parent_id AS parentId,
  json_extract(v.publication, '$.title') AS title, json_extract(v.publication, '$.locale') AS locale,
  json_extract(v.publication, '$.position') AS position, v.published_revision AS revision`
