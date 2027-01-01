import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, projects, runMigrations, users, worktrees } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, machineReplies, staticCapabilities, type MachineAccess, type MachineAction, type MachineFileRequest } from '@sillage/protocol'
import { describeOutgoingMessage } from '../src/agents/outgoing.js'
import type { OutgoingAttachment } from '../src/agents/types.js'
import { ActionRunner } from '../src/actions/actions.js'
import { AttachmentStore } from '../src/attachments/store.js'
import { AppEvents } from '../src/events/app-events.js'
import type { Config } from '../src/config.js'
import { TerminalManager } from '../src/terminals/terminal-manager.js'
import { EventLog } from '../src/events/event-log.js'
import type { Runtime } from '../src/machines/operations.js'
import type { connectChannel } from '../src/machines/channels.js'
import { MachinesService } from '../src/machines/service.js'
import { AUTH } from '../src/machines/transport.js'
import { MessageQueue } from '../src/sessions/message-queue.js'
import { resolveMention } from '../src/workspace.js'

const projectId = 'project'
const sessionId = 'session'
const here = { projectId, sessionId, worktreeId: null }

// The browser and service checks share both real peers. Only the CLI is a recorder.
export async function machineFilesPair(t: Pick<TestContext, 'after'>, channel?: typeof connectChannel) {
  const temp = await mkdtemp(join(tmpdir(), 'sillage-linked-files-'))
  const data = join(temp, 'host')
  const root = join(temp, 'workspace')
  const other = join(temp, 'other')
  const outputs = join(data, 'conversation-outputs', sessionId)
  for (const dir of [root, data, other, outputs]) await mkdir(dir, { recursive: true })
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  const log = new EventLog(db)
  const config = { paths: { data, worktrees: join(data, 'worktrees') }, limits: { ptyIdleTimeoutMin: 5 }, server: { port: 7317 } } as unknown as Config
  const terminals = new TerminalManager(config)
  t.after(async () => { await terminals.shutdown(); await log.thread.stop(); sqlite.close(); await rm(temp, { recursive: true, force: true }) })
  for (const id of ['one', 'two']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: projectId, ownerId: 'one', name: projectId, visibility: 'private', workspacePath: root, createdAt: 1 }).run()
  db.insert(worktrees).values({ id: 'tree', projectId, path: other, name: 'branch', baseRef: 'main', createdBy: 'one', createdAt: 1 }).run()
  for (const id of [sessionId, 'second']) db.insert(conversations).values({ id, projectId, userId: 'one', title: id, status: 'idle',
    agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1 }).run()
  const attachments = new AttachmentStore(db, join(data, 'attachments'))
  const queue = new MessageQueue(db, log)
  const sent: OutgoingAttachment[][] = []
  const picked: string[][] = []
  const runtime = {
    log, attachments, config, terminals, actions: new ActionRunner(db, config, terminals), events: new AppEvents(), worktreeStatus: { known: () => null, forget() {} },
    registry: { all: () => [], adapter: () => ({ capabilities: () => staticCapabilities('claude') }) },
    sessions: { async dropCheckpoints() {}, sendMessage(id: string, clientMessageId: string, text: string, files: OutgoingAttachment[], mentions: string[] = []) {
      queue.accept(id, { clientMessageId, text, attachments: files, mentions, skills: [] }, 'preparing')
      sent.push(files)
      picked.push(mentions)
      const { blocks } = describeOutgoingMessage(text, files, null, { mentions: mentions.map(path => resolveMention(root, path)) })
      log.append(id, { type: 'message.completed', messageId: clientMessageId, role: 'user', parentToolCallId: null, blocks })
    } },
  } as unknown as Runtime
  const host = new MachinesService(db, Buffer.alloc(32, 1), undefined, runtime)
  const localDb = openDatabase(':memory:')
  t.after(() => localDb.sqlite.close())
  runMigrations(localDb.db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  localDb.db.insert(users).values({ id: 'two', username: 'client', displayName: 'client', passwordHash: '', createdAt: 1 }).run()
  const client = new MachinesService(localDb.db, Buffer.alloc(32, 2), async (_, path, token, _cert, payload, signal) =>
    host.receive(path, AUTH + token, payload, false, signal), channel ? runtime : undefined, channel)
  t.after(async () => { await client.stopChannels(); await host.stopChannels() })
  const connect = async (write: boolean, files: boolean, access: MachineAccess = []) => (await client.connect('two',
    host.invite('one', 'https://mac.example.ts.net', projectId, randomUUID(), write, false, files, access).code)).id
  const link = await connect(true, true, ['entries'])
  const view = await connect(false, true)
  const plain = await connect(true, false)
  const call = (action: MachineAction, key = link) => client.activity('two', key, action)
  const file = async (request: MachineFileRequest, key = link, changes: Partial<Pick<Extract<MachineAction, { action: 'file' }>, keyof typeof here>> = {}) => {
    const action = { action: 'file', ...here, ...changes, request } as const
    assert.ok(Buffer.byteLength(JSON.stringify(action)) < 220_000)
    return machineReplies.file.parse(await call(action, key)).result
  }
  const timeline = async (key = link, files = true) => machineReplies.timeline.parse(
    await call({ action: 'timeline', id: sessionId, projectId, files }, key))
  return { file, log, runtime, data, config, root, other, outputs, picked, call, client, terminals, link, view, plain, host, db, timeline, sent, attachments, connect }
}
