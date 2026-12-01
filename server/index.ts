import type { Exam, ExamCatalog } from '../shared/catalog'

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname !== '/api/exams') {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }

    if (request.method !== 'GET') {
      return Response.json({ error: 'Method not allowed' }, {
        status: 405,
        headers: { Allow: 'GET' },
      })
    }

    const { results: exams } = await env.DB.prepare(
      'SELECT slug, name, credential, category FROM exams ORDER BY category, name, slug',
    ).all<Exam>()

    return Response.json({ exams } satisfies ExamCatalog)
  },
} satisfies ExportedHandler<Env>
