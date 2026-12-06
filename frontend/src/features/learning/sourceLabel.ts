import type { LearningWorkspace, MaterialReference } from '@testready/shared'

/**
 * How a cited section is named wherever it appears: its material's title and where the section sits in it. A slide's
 * footer shortens the label from its end, so it stays this short.
 */
export const sectionLabel = (material: { title: string }, locator: string) => [material.title, locator].filter(Boolean).join(' · ')

/** The label of a reference to one of the workspace's materials; undefined when that revision or section is gone. */
export function referenceLabel(materials: LearningWorkspace['materials'], reference: MaterialReference) {
  const material = materials.find(entry => entry.id === reference.materialId && entry.revision === reference.revision)
  const section = material?.sections.find(entry => entry.id === reference.sectionId)
  return material && section ? sectionLabel(material, section.locator) : undefined
}
