import type { LearningMaterial } from '@testready/shared'

export const materialKey = ({ materialId, id }: Pick<LearningMaterial, 'materialId' | 'id'>) => `${materialId}:${id}`
