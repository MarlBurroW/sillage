import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import type { ConversationDto } from '@sillage/protocol'
import { bumpConversationLocally, reorderConversations } from '../src/lib/conversations'
import { queryKeys } from '../src/lib/query-keys'

/** `p1:a` is conversation `a` of project p1, `*` marks it pinned; `-:d` is a personal discussion. */
function list(...rows: string[]): ConversationDto[] {
  return rows.map((row) => {
    const [project, id] = row.replace('*', '').split(':') as [string, string]
    return { id, projectId: project === '-' ? null : project, pinned: row.endsWith('*') } as ConversationDto
  })
}
const ids = (entries: ConversationDto[] | undefined) => entries?.map((entry) => entry.id).join(' ')

const REORDERS: { name: string; rows: string[]; order: string[]; expected: string }[] = [
  {
    name: 'the reordered rows take each other’s places, other projects stay put',
    rows: ['p1:a', 'p2:x', 'p1:b', 'p1:c', 'p2:y'], order: ['c', 'a', 'b'], expected: 'c x a b y',
  },
  {
    // The active rows of a project, archived and scheduled ones in between left out of the drag.
    name: 'rows left out of the order keep their slots',
    rows: ['p1:a', 'p1:archived', 'p1:b', 'p1:scheduled', 'p1:c'], order: ['c', 'b', 'a'], expected: 'c archived b scheduled a',
  },
  {
    name: 'an id the list no longer holds is ignored',
    rows: ['p1:a', 'p1:b'], order: ['gone', 'b', 'a'], expected: 'b a',
  },
  {
    name: 'an order that changes nothing leaves the list as it was',
    rows: ['p1:a', 'p1:b', 'p1:c'], order: ['a', 'b', 'c'], expected: 'a b c',
  },
]

for (const { name, rows, order, expected } of REORDERS) {
  test(`reordering conversations: ${name}`, () => {
    const before = list(...rows)
    const after = reorderConversations(before, order)
    assert.equal(ids(after), expected)
    assert.equal(new Set(ids(after)!.split(' ')).size, before.length, 'every row once')
    assert.equal(ids(before), rows.map((row) => row.split(':')[1]).join(' '), 'the cached list is not edited in place')
  })
}

const BUMPS: { name: string; rows: string[]; bumped: string; expected: string }[] = [
  {
    name: 'a conversation written in goes first in its project',
    rows: ['p2:x', 'p1:a', 'p1:b', 'p1:c'], bumped: 'c', expected: 'x c a b',
  },
  {
    name: 'pinned rows keep their block: an unpinned one stops below them',
    rows: ['p1:pin*', 'p1:a', 'p1:b'], bumped: 'b', expected: 'pin b a',
  },
  {
    name: 'a pinned one goes first among the pinned',
    rows: ['p1:pin*', 'p1:other*', 'p1:a'], bumped: 'other', expected: 'other pin a',
  },
  {
    name: 'personal discussions are a list of their own',
    rows: ['-:d1', 'p1:a', '-:d2'], bumped: 'd2', expected: 'd2 d1 a',
  },
]

for (const { name, rows, bumped, expected } of BUMPS) {
  test(`bumping a conversation: ${name}`, () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(queryKeys.conversations.visible(), list(...rows))
    bumpConversationLocally(queryClient, bumped)
    assert.equal(ids(queryClient.getQueryData(queryKeys.conversations.visible())), expected)
  })
}

test('bumping one already first, or unknown, leaves the cached list untouched', () => {
  const queryClient = new QueryClient()
  const cached = list('p1:a', 'p1:b')
  queryClient.setQueryData(queryKeys.conversations.visible(), cached)
  bumpConversationLocally(queryClient, 'a')
  bumpConversationLocally(queryClient, 'elsewhere')
  assert.equal(queryClient.getQueryData(queryKeys.conversations.visible()), cached)

  const empty = new QueryClient()
  bumpConversationLocally(empty, 'a')
  assert.equal(empty.getQueryData(queryKeys.conversations.visible()), undefined, 'nothing to bump before the list is read')
})
