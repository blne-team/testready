import { expect, it } from 'vitest'
import { runMediaQueue } from '../src/ai/media/capabilities'

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

it('stops dispatch on the first failure and drains already started media tasks in workerd', async () => {
  const failFirst = deferred()
  const failSecond = deferred()
  const started = deferred()
  const calls: number[] = []
  const first = new Error('First provider failure')
  const second = new Error('Second provider failure')
  let returned = false
  const run = runMediaQueue([0, 1, 2], 2, async item => {
    calls.push(item)
    if (item === 1) started.resolve()
    if (item === 0) await failFirst.promise
    if (item === 1) await failSecond.promise
  }).then(result => {
    returned = true
    return result
  })

  await started.promise
  failFirst.reject(first)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(calls).toEqual([0, 1])
  expect(returned).toBe(false)
  failSecond.reject(second)
  expect(await run).toEqual({ error: first })
  expect(calls).toEqual([0, 1])
})
