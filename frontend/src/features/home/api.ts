import type { LearnerHome } from '@testready/shared'
import { orgRequest } from '@/app/organization'

export const homeApi = { read: (signal: AbortSignal) => orgRequest<LearnerHome>('/home', signal) }
