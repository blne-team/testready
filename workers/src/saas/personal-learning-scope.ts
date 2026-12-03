import { learningAccess, liveAccount } from './access-sql'
import { collectionAccess } from './catalog'

export const ownedLearningSpace = (alias = 'p') => `${alias}.user_id = ?1 AND ${liveAccount('?1', learningAccess('personal.use'), '?2')}`
export const visibleTopic = `topic_collection.archived_at IS NULL AND ${collectionAccess('?1', 'topic_collection')}
  AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}`
export const topicJoin = `JOIN visible_learning_spaces v ON v.id = t.topic_id JOIN collections topic_collection ON topic_collection.id = v.collection_id`

// Resolve exact, currently readable sections from linked topics under both audiences.
export const personalTopicReferences = (spaceId = '?3') => `SELECT DISTINCT m.id AS materialId, m.published_revision AS revision,
    json_extract(ref.value, '$.sectionId') AS sectionId,
    json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
    json_extract(section.value, '$.locator') AS locator
  FROM personal_learning_topics t JOIN personal_learning_spaces p ON p.id = t.space_id ${topicJoin}
  JOIN json_each(v.publication, '$.references') ref
  JOIN study_materials m ON m.id = json_extract(ref.value, '$.materialId') AND m.published_revision = json_extract(ref.value, '$.revision')
  JOIN collections source_collection ON source_collection.id = m.collection_id
  JOIN json_each(m.publication, '$.sections') section ON json_extract(section.value, '$.id') = json_extract(ref.value, '$.sectionId')
  WHERE p.id = ${spaceId} AND ${ownedLearningSpace()} AND ${visibleTopic} AND source_collection.archived_at IS NULL
    AND ${collectionAccess('?1', 'source_collection')}`
