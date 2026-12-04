export const lessonPracticeRelease = `r.collection_id = l.collection_id
  AND (r.slug, r.version, r.locale) = (json_extract(l.publication, '$.practice.slug'),
    json_extract(l.publication, '$.practice.version'), json_extract(l.publication, '$.practice.locale'))
  AND r.version = (SELECT MAX(newest.version) FROM catalog_releases newest WHERE newest.slug = r.slug AND newest.locale = r.locale)`
