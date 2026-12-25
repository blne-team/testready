import { Hono } from 'hono'
import { z } from 'zod'
import { learningLimits, searchLimits, type MaterialPassage } from '@testready/shared'
import { organizationRoute } from '../../access/routes'
import type { App } from '../../platform/web/http'
import { idField, idParam, notFound, numberParam, parseValue, sortCursor, trimmedField } from '../../platform/web/request'
import { courseFilter } from '../courses'
import { Materials } from './materials'
import { QuestionImages } from '../questions/question-images'

/**
 * Materials and question images, as anyone who may see them reads them. Each has one route for staff and learners alike:
 * SQL answers staff what drafts show and learners what is published.
 */
export const readingRoutes = new Hono<App>()
const route = organizationRoute(readingRoutes)

route('GET', '/question-images/:image', 'guarded', 'organization', c => new QuestionImages(c.get('scope')).serve(c, idParam(c, 'image')))

/** The study materials of courses, each of which opens for the learner or shows that it is there. */
route('GET', '/materials', 'guarded', 'organization', async c => c.json(await new Materials(c.get('scope')).published(sortCursor(c.req.query('cursor'), 5), await courseFilter(c))))
route('GET', '/materials/:id/published', 'guarded', 'organization', async c => {
  const material = await new Materials(c.get('scope')).publishedOne(idParam(c, 'id'))
  return material ? c.json({ material }) : notFound(c)
})
/** The passages of the study materials that answer `question`, best first, among those the filter keeps. */
route('GET', '/material-passages', 'guarded', 'organization', async c => {
  const question = parseValue(trimmedField(searchLimits.materialQueryChars), c.req.query('question'))
  return c.json({ passages: await new Materials(c.get('scope')).search(question, await courseFilter(c)) } satisfies { passages: MaterialPassage[] })
})
/** A material at a revision. Its sections come a page at a time, from `?from=` (`MaterialRead`); `?sections=` names the ones to read. */
route('GET', '/materials/:id/revisions/:revision', 'guarded', 'organization', async c => {
  const from = c.req.query('from')
  const named = parseValue(z.array(idField).max(learningLimits.sectionReads).nullable(), c.req.query('sections')?.split(',') ?? null)
  const read = await new Materials(c.get('scope')).read(idParam(c, 'id'), numberParam(c.req.param('revision'), 0), from === undefined ? 0 : numberParam(from, 0), named)
  return read ? c.json(read) : notFound(c)
})
route('GET', '/materials/:id/revisions/:revision/file', 'guarded', 'organization', c =>
  new Materials(c.get('scope')).serveFile(c, idParam(c, 'id'), numberParam(c.req.param('revision'), 0)))
