import type { LearningWorkspace, MaterialReference } from '@testready/shared'

/** How a cited section is named: its material's title and where the section sits in it. */
const sectionLabel = (material: { title: string }, locator: string) => [material.title, locator].filter(Boolean).join(' · ')

/**
 * The label of a reference to a section the workspace cites, at its material's published revision; undefined when that
 * revision or section is gone.
 */
export function referenceLabel({ materials, cited }: Pick<LearningWorkspace, 'materials' | 'cited'>, reference: MaterialReference) {
  const material = materials.find(entry => entry.id === reference.materialId && entry.revision === reference.revision)
  const section = cited.find(entry => entry.materialId === reference.materialId && entry.revision === reference.revision && entry.sectionId === reference.sectionId)
  return material && section ? sectionLabel(material, section.locator) : undefined
}
