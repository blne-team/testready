import { latestRelease } from '../catalog/repository'

export const lessonPracticeRelease = `r.collection_id = l.collection_id
  AND (r.slug, r.version, r.locale) = (json_extract(l.publication, '$.practice.slug'),
    json_extract(l.publication, '$.practice.version'), json_extract(l.publication, '$.practice.locale'))
  AND ${latestRelease('r')}`
