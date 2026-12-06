import { apiUrl } from './http'

/** Where a learner's browser loads the image of a published question, which Practice and lecture quizzes both show. */
export const catalogImageUrl = (imageId: string) => apiUrl(`/catalog/images/${encodeURIComponent(imageId)}`)
