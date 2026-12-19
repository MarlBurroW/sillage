import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SillageEvent } from '@sillage/protocol'
import { applyEvent, emptyChatState, type ChatItem, type ChatState, type EditTurn, type TaskState, type TurnCheckpoint } from '../src/lib/chat-fold'
import { joinThreadPage, mergeThreadPage } from '../src/lib/thread-pages'

type Entry = [seq: number, event: SillageEvent]

const say = (id: string, text: string, role: 'user' | 'assistant' = 'assistant'): SillageEvent =>
  ({ type: 'message.completed', messageId: id, role, parentToolCallId: null, blocks: [{ type: 'text', text }] })
/** A notice the CLI keeps up to date under one ID, as Copilot's retries. */
const retrying = (attempt: number): SillageEvent =>
  ({ type: 'agent.notice', id: 'api-retry', code: 'copilot_retry', level: 'info', message: `Retrying (${attempt})` })

/** The thread as the server's projection holds it once these entries are folded. */
function project(entries: Entry[]): ChatState {
  return entries.reduce((state, [seq, event]) => applyEvent(state, seq, seq, event), emptyChatState())
}

/** What a page carries: the rows at these positions, with the thread's own fields. */
function rows(state: ChatState, positions: number[]): ChatState {
  return { ...state, items: state.items.filter((item) => positions.includes(item.position!)) }
}

function describe(item: ChatItem): string {
  const text = item.kind === 'message'
    ? item.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
    : item.kind === 'notice' ? item.text : item.kind
  return `${item.position} ${item.id}: ${text}`
}

interface Case {
  name: string
  /** The journal the window was first read from, through its last entry. */
  read: Entry[]
  /** Positions of the rows that first page held. */
  loaded: number[]
  /** What the window then folded live. */
  live?: Entry[]
  /** What was journaled while the next page loaded: the window never received it, the page carries it. */
  during?: Entry[]
  /** Positions of that page's rows, read once everything above is journaled. */
  page: number[]
  /** Rows after the merge. */
  expected: string[]
}

const base: Entry[] = [[1, say('a', 'first')], [2, say('b', 'second')], [3, say('c', 'third')]]

const CASES: Case[] = [
  {
    name: 'an older page lands before the loaded rows',
    read: base, loaded: [3], page: [1, 2],
    expected: ['1 a: first', '2 b: second', '3 c: third'],
  },
  {
    name: 'a gap between the page and the loaded rows stays a gap',
    read: [[1, say('a', 'first')], [5, say('b', 'second')], [9, say('c', 'third')]], loaded: [9], page: [1],
    expected: ['1 a: first', '9 c: third'],
  },
  {
    name: 'a row in both the page and the window is kept once, as the page has it',
    read: base, loaded: [2, 3], during: [[4, say('b', ' (edited)')]], page: [1, 2],
    expected: ['1 a: first', '2 b: second (edited)', '3 c: third'],
  },
  {
    name: 'a page inside the loaded rows adds nothing',
    read: base, loaded: [1, 2, 3], page: [2],
    expected: ['1 a: first', '2 b: second', '3 c: third'],
  },
  {
    name: 'a row folded live for a message the window omitted gives way to the server’s',
    read: [[1, say('q', 'Go on', 'user')], [2, say('m', 'part one')], [3, say('r', 'later')]], loaded: [3],
    live: [[4, say('m', ' and two')]], page: [1, 2],
    expected: ['1 q: Go on', '2 m: part one and two', '3 r: later'],
  },
  {
    name: 'so does one for a notice the window omitted',
    read: [[1, say('q', 'Go on', 'user')], [2, retrying(1)], [3, say('r', 'later')]], loaded: [3],
    live: [[4, retrying(2)]], page: [1, 2],
    expected: ['1 q: Go on', '2 api-retry: Retrying (2)', '3 r: later'],
  },
  {
    name: 'a message first seen live keeps its row, where the server has it too',
    read: base, loaded: [3], live: [[4, say('d', 'new')]], page: [1, 2],
    expected: ['1 a: first', '2 b: second', '3 c: third', '4 d: new'],
  },
  {
    name: 'what was journaled while the page loaded arrives with it',
    read: base, loaded: [3], during: [[4, say('c', ' again')], [5, say('d', 'new')]], page: [2, 3, 5],
    expected: ['2 b: second', '3 c: third again', '5 d: new'],
  },
]

for (const { name, read, loaded, live = [], during = [], page, expected } of CASES) {
  test(`merging a thread page: ${name}`, () => {
    let window = rows(project(read), loaded)
    for (const [seq, event] of live) window = applyEvent(window, seq, seq, event)
    const server = project([...read, ...live, ...during])
    const merged = mergeThreadPage(window, rows(server, page))
    assert.deepEqual(merged.items.map(describe), expected)
    // The page is read after everything the window holds: its own fields are the latest.
    assert.equal(merged.lastSeq, server.lastSeq)
  })
}

const task = (id: string, activity: string): TaskState => ({
  id, toolCallId: null, kind: 'agent', description: id, activity, lastTool: null, toolUses: 0, totalTokens: 0,
  durationMs: 0, unattended: false, done: false, outcome: null,
})
const checkpoint = (key: string, seq: number, status: TurnCheckpoint['status']): TurnCheckpoint => ({
  key, seq, openerId: null, openerText: '', status, files: [], truncated: false, excluded: 0, reason: null, restored: false,
})
const edits = (id: string, seq: number, path: string): EditTurn => ({ id, seq, ts: 1_000 + seq, label: id, files: [{ path, action: 'modified', toolCallIds: [] }] })

test('tasks, checkpoints and edits join by key, the page’s copy first, in journal order', () => {
  const window: ChatState = {
    ...emptyChatState(),
    tasks: new Map([['a', task('a', 'reading')], ['b', task('b', 'writing')]]),
    checkpoints: [checkpoint('k1', 10, 'pending'), checkpoint('k3', 30, 'ready')],
    editTurns: [edits('u2', 20, 'src/old.ts'), edits('u3', 30, 'src/c.ts')],
  }
  const page: ChatState = {
    ...emptyChatState(),
    tasks: new Map([['a', task('a', 'testing')], ['c', task('c', 'waiting')]]),
    checkpoints: [checkpoint('k1', 10, 'ready'), checkpoint('k0', 5, 'ready')],
    editTurns: [edits('u2', 20, 'src/new.ts'), edits('u1', 10, 'src/a.ts')],
  }
  const merged = mergeThreadPage(window, page)
  assert.deepEqual([...merged.tasks.values()].map((entry) => `${entry.id} ${entry.activity}`), ['a testing', 'b writing', 'c waiting'])
  assert.deepEqual(merged.checkpoints.map((entry) => `${entry.key} ${entry.status}`), ['k0 ready', 'k1 ready', 'k3 ready'])
  assert.deepEqual(merged.editTurns.map((entry) => `${entry.id} ${entry.files[0]!.path}`), ['u1 src/a.ts', 'u2 src/new.ts', 'u3 src/c.ts'])
})

test('an older page joins the window, unless the server reset it', () => {
  const window = rows(project(base), [3])
  const server = project([...base, [4, say('d', 'new')]])

  const older = joinThreadPage(window, { state: rows(server, [1, 2]), reset: false })
  assert.deepEqual(older.items.map((item) => item.id), ['a', 'b', 'c'])

  // The reader was too far behind for updates, or ahead of the projection: the page is the
  // latest end of the thread, and rows the window held outside it may no longer hold.
  const latest = rows(server, [4])
  assert.equal(joinThreadPage(window, { state: latest, reset: true }), latest)
})
