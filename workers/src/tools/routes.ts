import { Hono } from 'hono'
import { requestBodyLimits } from '@testready/shared'
import { requestBodyLimit, type App } from '../platform/http'
import { hostedRoute } from '../platform/authorization'
import { speakText } from '../tutor/speech'

export const learningToolRoutes = new Hono<App>()
hostedRoute(learningToolRoutes)('POST', '/speech', 'ai.speech', requestBodyLimit(requestBodyLimits.speech), c => speakText(c))
