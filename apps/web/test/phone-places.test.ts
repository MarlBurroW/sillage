import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ConversationDto, ProjectDto, SessionDoing } from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import { resetStorage } from './helpers/storage'
import { installTab } from './helpers/tab'

installSockets()
installTab()
const { formatListDate, formatShortDate, formatTime, setDateFormat } = await import('../src/lib/dates')
const { conversationOfPath, lastContext } = await import('../src/lib/last-context')
const { visited } = await import('../src/lib/project-visits')
const { doingText } = await import('../src/lib/session-doing')
const { saidBy, sessionOnScreen } = await import('../src/lib/toasts')

afterEach(() => { resetStorage(); setDateFormat(null, null) })

test('a list of sessions brings its project first, and keeps the place left in it', () => {
  const visits = [{ projectId: 'a', path: '/p/a/c/1' }, { projectId: 'b', path: '/p/b/board' }]
  assert.deepEqual(visited(visits, '/p/b/sessions'), [visits[1], visits[0]])
  assert.deepEqual(visited(visits, '/p/c/sessions')[0], { projectId: 'c', path: null }, 'nothing opened there yet')
  assert.deepEqual(visited(visits, '/p/b/c/2')[0], { projectId: 'b', path: '/p/b/c/2' })
  // The same visits: nothing is written again, nothing drawn again.
  assert.equal(visited(visits, '/p/a/sessions'), visits)
  assert.equal(visited(visits, '/p/a/c/1'), visits)
  assert.equal(visited(visits, '/settings/apparence'), visits)
})

test('a start resumes on a list as on a session, while its project is there', () => {
  const projects = [{ id: 'a' }] as ProjectDto[]
  const conversations = [{ id: '1', projectId: 'a' }] as ConversationDto[]
  const resumed = (path: string) => {
    localStorage.setItem('sillage.lastContext:u', path)
    return lastContext('u', projects, conversations)
  }
  assert.equal(resumed('/p/a/sessions'), '/p/a/sessions')
  assert.equal(resumed('/p/gone/sessions'), null)
  assert.equal(resumed('/discussions'), '/discussions')
  assert.equal(resumed('/p/a/c/1'), '/p/a/c/1')
  assert.equal(resumed('/settings'), null)
  assert.equal(conversationOfPath('/p/a/sessions'), null)
  assert.equal(conversationOfPath('/p/a/c/1'), '1')
})

test('the end of a row says the time, then the day, then the date', () => {
  setDateFormat('Europe/Paris', '24h')
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  assert.equal(formatListDate(now), formatTime(now))
  assert.equal(formatListDate(now - day), 'yesterday')
  assert.match(formatListDate(now - 3 * day), /^[A-Z][a-z]{2}$/)
  assert.equal(formatListDate(now - 40 * day), formatShortDate(now - 40 * day))
})

test('a row says the call under way, and what is asked', () => {
  const tool = (name: string, input: Record<string, string>): SessionDoing => ({ kind: 'tool', name, input, since: 0 })
  assert.equal(doingText(tool('Bash', { command: 'pnpm test', description: 'Run the tests' })), 'pnpm test')
  assert.equal(doingText(tool('Edit', { file_path: '/home/me/app/src/limiter.ts' })), 'Edit limiter.ts')
  assert.equal(doingText({ kind: 'asks', what: 'permission', toolName: 'Bash', since: 0 }), 'Allow a command?')
  assert.equal(doingText({ kind: 'asks', what: 'permission', toolName: 'Write', since: 0 }), 'Allow an edit?')
  assert.equal(doingText({ kind: 'asks', what: 'question', since: 0 }), 'A question for you')
})

test('a banner has nothing left to say of the session on screen', () => {
  const request = { kind: 'cliRequest' as const, request: 'permission' as const, conversationId: '1', projectId: 'a', conversationTitle: 'One', detail: null }
  assert.equal(sessionOnScreen('/p/a/c/1', ''), '1')
  assert.equal(sessionOnScreen('/wall', '?tile=1'), '1')
  assert.equal(sessionOnScreen('/p/a/sessions', ''), null)
  assert.equal(saidBy('1', request), true)
  assert.equal(saidBy('2', request), false)
  assert.equal(saidBy(null, request), false)
  // A run's own words stand nowhere else.
  assert.equal(saidBy('1', { kind: 'notice', title: 'Done', body: '', conversationId: '1', taskId: null, projectId: 'a', projectName: 'A', sourceLabel: '', sourceKind: 'schedule' }), false)
})
