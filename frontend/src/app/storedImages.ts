import { wholeUploadBytes } from '@testready/shared'
import { storedImage } from '@/ui/image'
import { useOrganization } from './organization'

/**
 * `file` prepared as a stored image (a question's, a lesson's or a board's) within the organization's limit for images
 * (`wholeUploadBytes` of its upload limit), with its size in pixels. Throws `StoredImageError` when it cannot.
 */
export const prepareStoredImage = (file: Blob) => storedImage(file, wholeUploadBytes(useOrganization().current!.uploadBytes))
