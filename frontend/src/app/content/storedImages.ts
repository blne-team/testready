import { wholeUploadBytes } from '@testready/shared'
import { storedImage } from '@/ui/documents/image'
import { useOrganization } from '../access/organization'

/**
 * `file` prepared as a stored image (a question's, a lesson's or a board's) within the organization's limit for images
 * (`wholeUploadBytes` of its upload limit) and `maxBytes`, with its size in pixels. Throws `StoredImageError` when it cannot.
 */
export const prepareStoredImage = (file: Blob, maxBytes = Infinity) => storedImage(file, Math.min(maxBytes, wholeUploadBytes(useOrganization().current!.uploadBytes)))
