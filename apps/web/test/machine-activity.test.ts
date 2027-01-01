import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { DEFAULT_CLAUDE_CONFIG, type MachineFollowed } from '@sillage/protocol'
import { entityRanges, remapSpans, replaceEntity, toWire } from '../src/lib/composer-references'
import { remoteSessions, remoteState, transitions, type RemoteSource } from '../src/lib/machine-activity'
import { forgetMachineWriting, machineDeliveries, machineDrafts, restoredDeliveries, restoredDraft, writingKey } from '../src/lib/machine-writing'
import { forgetAccount, forgetTabData, openAccount } from '../src/lib/persisted-map'
import { remoteLocation, remoteSession, remoteSessionKey } from '../src/lib/remote-path'

const peer: RemoteSource = {
  link: { id: 'one', name: 'Studio', origin: 'https://studio.example.ts.net', project: null, pins: [], writable: true },
  catalog: { version: 1, writable: true, personal: true, more: false, follow: 1, agents: [], sessions: [],
    projects: [{ id: 'project', name: 'Sillage', color: null }] },
}
const base: MachineFollowed = { id: 'session', projectId: 'project', title: 'Build', agent: 'codex',
  createdAt: 12, statusChangedAt: 13, updatedAt: 14, status: 'running', background: false, marks: { unreadAt: 0, favorite: false } }

test('a session on another host, in another project or in personal discussions is never its local namesake', () => {
  const other = { ...peer, link: { ...peer.link, id: 'two' } }
  const [first, personal] = remoteSessions(peer, [base, { ...base, projectId: null }])
  const [second] = remoteSessions(other, [base])
  const rows = [first!, second!, personal!]
  assert.equal(new Set([base.id, ...rows.map(row => row.id)]).size, 4)
  for (const row of rows) {
    assert.equal(remoteSessionKey(remoteLocation(row.path)), row.id)
    assert.deepEqual(remoteSession(row.id), row.remote)
    assert.equal(row.remote.sessionId, base.id)
    assert.equal(row.remote.projectId, row.projectId)
  }
  assert.equal(remoteSession(base.id), null)
  for (const suffix of ['/..', '?login', '/', '#', '%2Foutside']) assert.equal(remoteSession(first!.id + suffix), null)
  assert.equal(remoteSession(first!.remote.space), null)
  assert.equal(remoteSession(first!.path), null)
  assert.deepEqual(remoteSessions({ ...peer, catalog: { ...peer.catalog, personal: false, projects: [] } }, [base, { ...base, projectId: null }]), [])
})

test('Activity follows background work and preserves the machine’s agent and user markers', () => {
  const row = remoteSessions(peer, [{ ...base, status: 'idle', background: true, agent: 'acp-studio',
    customLabel: 'Build bot', marks: { favorite: true, unreadAt: 32 } }])[0]!
  assert.equal(row.names?.[0]?.label, 'Build bot')
  assert.equal(row.favorite, true)
  assert.equal(remoteState(row).running, true)
  assert.equal(remoteState({ ...row, status: 'awaiting_input' }).running, false)
  assert.equal(remoteState(row, row.remote.sessionId).unread, true)
  assert.equal(remoteState(row, row.id).unread, false)
  assert.equal(remoteState({ ...row, marks: undefined }).unread, false)
})

test('a new request or completion rings once, never for a rename or the session in front', () => {
  const live = remoteSessions(peer, [base])[0]!
  const asked = { ...live, status: 'awaiting_input' as const }
  const last = new Map([[live.id, live]])
  assert.deepEqual(transitions(last, [asked]), [{ row: asked, event: 'attention' }])
  assert.deepEqual(transitions(last, [asked], live.id), [])
  assert.deepEqual(transitions(last, [{ ...asked, silent: true }]), [])
  assert.deepEqual(transitions(new Map([[asked.id, asked]]), [{ ...asked, title: 'New' }]), [])
  const again = { ...asked, marks: { unreadAt: 32, favorite: true } }
  assert.equal(transitions(new Map([[asked.id, asked]]), [again])[0]?.event, 'attention')
  assert.deepEqual(transitions(new Map([[asked.id, again]]), [asked]), [], 'marking a request read is silent')
  for (const status of ['idle', 'error'] as const) {
    const row = { ...live, status, marks: { unreadAt: 22, favorite: true } }
    assert.deepEqual(transitions(last, [row]), [{ row, event: status === 'error' ? 'problem' : 'done' }])
    assert.deepEqual(transitions(new Map(), [row]), [])
    assert.deepEqual(transitions(last, [{ ...row, marks: undefined }]), [])
    assert.deepEqual(transitions(last, [row], live.id), [])
  }
})

test('remote draft labels survive a reload and follow the text through edits', () => {
  const entity = { kind: 'session' as const, id: randomUUID(), title: 'Launch 🚀' }
  const picked = replaceEntity('See @@lu', [], { start: 4, end: 8 }, entity)
  assert.equal(picked.caret, picked.text.length)
  const text = 'Now ' + picked.text
  const spans = remapSpans(picked.text, text, picked.spans)
  const clean = restoredDraft({ text, agent: 'codex', topicId: null, worktreeId: null, clientMessageId: randomUUID(),
    spans: [...spans, ...picked.spans, { ...spans[0], entity: { ...entity, id: '' } },
      { ...spans[0], entity: { kind: 'card', number: 42 } }, null] })!
  assert.deepEqual(clean.spans, spans)
  assert.equal(toWire(text, entityRanges(text, clean.spans!)), 'Now See session:' + entity.id + ' ')
  assert.deepEqual(remapSpans(text, text.replace('Launch', 'Home'), spans), [])
})

test('drafts stay in one tab and one account, with just the reference to a prepared attachment', async () => {
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    get length() { return values.size },
    key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } })
  const { resetStorage } = await import('./helpers/storage')
  resetStorage()
  openAccount('alice')
  const where = remoteSessions(peer, [base])[0]!.remote
  const key = writingKey(where)
  const other = writingKey({ ...where, linkId: 'other' })
  const personal = writingKey({ ...where, projectId: null })
  assert.equal(new Set([key, other, personal, writingKey({ ...where, sessionId: undefined })]).size, 4)
  const attachment = { id: randomUUID(), proof: 'a'.repeat(64), filename: 'Notes.txt', sizeBytes: 40,
    mimeType: 'text/plain', inlineImage: false, createdAt: 12 }
  const clientMessageId = randomUUID()
  const draft = restoredDraft({ agent: 'claude', text: 'Confidential', clientMessageId, mentions: ['src/main.ts'],
    selections: { claude: { config: { ...DEFAULT_CLAUDE_CONFIG, maxBudgetUsd: 5 }, revision: 'f'.repeat(64) } },
    worktreeId: 'tree', topicId: 'docs', attachments: [{ ...attachment, bytes: 'not kept' }] })!
  assert.deepEqual(draft.attachments, [attachment])
  assert.equal(restoredDraft({ ...draft, selections: { codex: draft.selections!.claude } }), null)
  for (const id of [key, other, personal]) machineDrafts.set(id, draft)
  openAccount('bob')
  assert.equal(machineDrafts.size, 0)
  assert.ok([...values.values()].some(entry => entry.includes('Confidential')))
  assert.equal(localStorage.length, 1)
  openAccount('alice')
  assert.deepEqual(machineDrafts.get(key), draft)
  assert.equal(machineDrafts.restored(key), true)
  forgetMachineWriting('one')
  assert.deepEqual(machineDrafts.keys(), [other])
  forgetTabData()
  assert.equal(machineDrafts.size, 0)
  assert.equal(values.size, 0)
  machineDrafts.set(key, draft)
  openAccount('bob')
  openAccount('alice')
  forgetAccount()
  assert.equal(values.size, 0)
  assert.equal(localStorage.length, 0)
})

test('interrupted messages never replay after a reload and keep the original turn and receipt ID for explicit retry', () => {
  const row = { id: randomUUID(), text: 'First', state: 'sending', kind: 'steer', revision: 'd'.repeat(64),
    place: 'thread', at: 5, after: 12, turn: 8, unsafe: 'absent' }
  const result = restoredDeliveries([row, { ...row, state: 'sent' }, { ...row, revision: null }])!
  assert.equal(result.length, 1)
  assert.equal(result[0]!.id, row.id)
  assert.equal(result[0]!.turn, row.turn)
  assert.equal(result[0]!.revision, row.revision)
  assert.equal(result[0]!.state, 'failed')
  assert.ok(!('unsafe' in result[0]!))
  assert.equal(machineDeliveries.size, 0)
})
