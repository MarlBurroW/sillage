import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ContributorsChecker } from '../src/update/contributors.js'

test('contributors coalesce visits, paginate, filter bots and cache the complete list', async () => {
  const urls: string[] = []
  const checker = new ContributorsChecker(async (input) => {
    urls.push(String(input))
    const entries = urls.length === 1
      ? Array.from({ length: 100 }, (_, i) => ({ login: `person-${i}`, type: 'User' }))
      : [{ login: 'last-person', type: 'User' }, { login: 'robot', type: 'Bot' }]
    return Response.json(entries)
  })
  const [first, concurrent] = await Promise.all([checker.get(), checker.get()])
  assert.equal(first.logins.length, 101)
  assert.equal(first.logins.at(-1), 'last-person')
  assert.equal(first.unavailable, false)
  assert.deepEqual(concurrent, first)
  assert.deepEqual(await checker.get(), first)
  assert.equal(urls.length, 2)
  assert.ok(urls[1]?.endsWith('page=2'))
})

test('contributors retain the previous list and cache failed checks', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  let calls = 0
  const checker = new ContributorsChecker(async () => {
    calls++
    return calls === 1 ? Response.json([{ login: 'person', type: 'User' }]) : new Response('', { status: 403 })
  })
  assert.deepEqual(await checker.get(), { logins: ['person'], unavailable: false })
  t.mock.timers.tick(3_600_001)
  assert.deepEqual(await checker.get(), { logins: ['person'], unavailable: true })
  await checker.get()
  assert.equal(calls, 2)
})

test('contributors handle an unavailable initial response without inventing credits', async () => {
  const checker = new ContributorsChecker(async () => Response.json({ message: 'bad response' }))
  assert.deepEqual(await checker.get(), { logins: [], unavailable: true })
})
