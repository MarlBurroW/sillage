import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api } from '../src/lib/api'

// The count travels beside the rows, so that every list stays the bare array its readers edit.
test('a list gives its rows as they are, and how many the server left out', async (t) => {
  let headers: Record<string, string> = { 'x-sillage-unreadable': '2' }
  t.mock.method(globalThis, 'fetch', async () => new Response('[{"id":"good"}]', { headers }))
  const counts: number[] = []
  const read = () => api.list<{ id: string }>('/api/conversations', (count) => counts.push(count))

  assert.deepEqual(await read(), [{ id: 'good' }])
  // The header is absent once every row reads again: the line in the sidebar has to go.
  headers = {}
  await read()
  assert.deepEqual(counts, [2, 0])
})
