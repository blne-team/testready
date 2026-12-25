const titled = (table: string, id: string, organization: string) => `(SELECT json_extract(draft, '$.title') FROM ${table} WHERE organization_id = ${organization} AND id = ${id})`

/** SQL for the name of resource `id` (a SQL expression) of kind `kind` in organization `organization`, or null once it is gone. */
export const resourceName = (id: string, kind: string, organization = '?1') => `CASE ${kind}
  WHEN 'organization' THEN (SELECT name FROM organizations WHERE id = ${id}) WHEN 'space' THEN (SELECT name FROM memberships WHERE organization_id = ${organization} AND id = ${id})
  WHEN 'agent' THEN (SELECT client_name FROM agent_connections WHERE organization_id = ${organization} AND id = ${id}) WHEN 'group' THEN (SELECT name FROM groups WHERE organization_id = ${organization} AND id = ${id}) WHEN 'collection' THEN (SELECT title FROM collections WHERE organization_id = ${organization} AND id = ${id})
  WHEN 'set' THEN (SELECT title FROM practice_sets WHERE organization_id = ${organization} AND id = ${id}) WHEN 'exam' THEN ${titled('collection_exams', id, organization)}
  WHEN 'material' THEN ${titled('materials', id, organization)} WHEN 'learning' THEN ${titled('learnings', id, organization)} WHEN 'module' THEN ${titled('learning_modules', id, organization)}
  WHEN 'lecture' THEN ${titled('learning_lectures', id, organization)} END`
export const kindOf = (id: string, organization = '?1') => `(SELECT kind FROM resources WHERE organization_id = ${organization} AND id = ${id})`
