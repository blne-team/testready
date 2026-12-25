/** How a reference finds the section it names. */

/** The rows of material sections, as `section`, which `referencedSection` picks. */
export const sectionRows = 'material_sections section'
/** The `section` row (`sectionRows`) of material `m`'s publication that a reference (a `json_each` row `ref`) names, at its revision. */
export const referencedSection = (ref: string) => `m.id = json_extract(${ref}.value, '$.materialId')
  AND m.published_revision = json_extract(${ref}.value, '$.revision')
  AND section.organization_id = m.organization_id AND section.material_id = m.id AND section.revision = m.published_revision AND section.id = json_extract(${ref}.value, '$.sectionId')`
