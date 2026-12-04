// A withdrawn space hides its entire branch. Callers still check the collection audience.
export const visibleLearningSpaces = `WITH RECURSIVE visible_learning_spaces AS (
  SELECT id, collection_id, parent_id, publication, published_revision FROM learning_spaces
    WHERE parent_id IS NULL AND published_revision IS NOT NULL
  UNION ALL
  SELECT child.id, child.collection_id, child.parent_id, child.publication, child.published_revision
    FROM learning_spaces child JOIN visible_learning_spaces parent
      ON child.parent_id = parent.id AND child.collection_id = parent.collection_id
    WHERE child.published_revision IS NOT NULL
)`

export const visibleLessonSpace = 'EXISTS (SELECT 1 FROM visible_learning_spaces v WHERE v.id = l.space_id)'

export const publishedSpaceFields = `v.id, v.collection_id AS collectionId, v.parent_id AS parentId,
  json_extract(v.publication, '$.title') AS title, json_extract(v.publication, '$.locale') AS locale,
  json_extract(v.publication, '$.position') AS position, v.published_revision AS revision`
