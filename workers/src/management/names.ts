const titled = (table: string, id: string) => `(SELECT json_extract(draft, '$.title') FROM ${table} WHERE organization_id = ?1 AND id = ${id})`

/** SQL for the name of resource `id` (a SQL expression) of kind `kind` in organization `?1`, or null once it is gone. */
export const resourceName = (id: string, kind: string) => `CASE ${kind}
  WHEN 'organization' THEN (SELECT name FROM organizations WHERE id = ${id}) WHEN 'space' THEN (SELECT name FROM memberships WHERE organization_id = ?1 AND id = ${id})
  WHEN 'group' THEN (SELECT name FROM groups WHERE organization_id = ?1 AND id = ${id}) WHEN 'collection' THEN (SELECT title FROM collections WHERE organization_id = ?1 AND id = ${id})
  WHEN 'set' THEN (SELECT title FROM practice_sets WHERE organization_id = ?1 AND id = ${id}) WHEN 'exam' THEN ${titled('collection_exams', id)}
  WHEN 'material' THEN ${titled('materials', id)} WHEN 'learning' THEN ${titled('learnings', id)} WHEN 'module' THEN ${titled('learning_modules', id)}
  WHEN 'lecture' THEN ${titled('learning_lectures', id)} END`
export const kindOf = (id: string) => `(SELECT kind FROM resources WHERE organization_id = ?1 AND id = ${id})`
