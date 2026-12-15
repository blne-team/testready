import { apiUrl } from './http'

/**
 * A question's image, which practice and exam attempts and the practice set editor show, at one URL for everyone who may
 * see it: the Worker serves staff what drafts show and learners what is published.
 */
export const catalogImageUrl = (imageId: string) => apiUrl(`/catalog/images/${encodeURIComponent(imageId)}`)
