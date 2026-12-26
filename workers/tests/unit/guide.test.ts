import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lessonDocument, lessonProblems } from '@testready/shared'
import { guide, pageColors } from '../../src/mcp/tools/guide'

/** The JSON examples of a topic, in order. */
const examples = (topic: Parameters<typeof guide>[0]) => [...guide(topic).matchAll(/```json\n([^]*?)\n```/g)].map(([, json]) => JSON.parse(json!) as { id: string; region: string })
const checked = (page: object) => lessonProblems(lessonDocument.parse({ version: 1, lang: 'en', pages: [page] }))

describe('the lesson guide', () => {
  it('shows a whole page that saves as it stands, with nothing to improve', () => {
    const [page] = examples('format')
    expect(checked(page!)).toEqual([])
  })

  it('shows a model that saves in a figure region', () => {
    const [model] = examples('figures')
    expect(checked({
      id: 'p', regions: [{ id: model!.region, kind: 'figure', box: { x: 0, y: 0, width: 100, height: 100 } }], objects: [model],
      steps: [{ id: 's', say: 'Open it.', ops: [{ op: 'add', id: model!.id }], cues: [{ object: model!.id, part: 'lid', track: 'rotate', at: { said: 'Open it' }, from: 0, to: 100 }] }],
    })).toEqual([])
  })

  it('names the colours a lesson page has', () => {
    const theme = readFileSync(join(import.meta.dirname, '../../../frontend/src/ui/theme.css'), 'utf8')
    // The first of each is the chalkboard's; a plain board has its own shades further down.
    const color = (name: string) => theme.match(new RegExp(`--board${name === 'board' ? '' : `-${name}`}: (#[0-9a-f]{6});`))?.[1]
    expect(Object.fromEntries(Object.keys(pageColors).map(name => [name, color(name)]))).toEqual(pageColors)
  })
})
