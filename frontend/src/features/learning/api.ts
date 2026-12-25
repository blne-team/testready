import type { LessonViewRead } from '@testready/shared'
import { apiUrl, hostedRequest } from '@/app/requests/http'

/** The draft page the site's own browser draws for an agent, and its files, as the ticket it carries admits. */
export const lessonView = {
  read: (signal: AbortSignal) => hostedRequest<LessonViewRead>('/lesson-view', signal),
  media: (media: string) => apiUrl(`/lesson-view/media/${encodeURIComponent(media)}`),
}
