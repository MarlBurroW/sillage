import { createHash } from 'node:crypto'
import type { Db, ProjectActionRow } from '@sillage/db'
import {
  MAX_ACTION_OUTPUT_LINES, type MachineAction, type MachineReply, type ProjectActionDto, type ProjectActionServiceState,
} from '@sillage/protocol'
import { listActionRows, type ActionRunner } from '../actions/actions.js'
import { DomainError } from '../errors.js'

type Request = Extract<MachineAction, { action: 'actions' }>
type Result = MachineReply<'actions'>['result']
type Previous = Pick<ProjectActionServiceState, 'state' | 'startedAt'> | null
const changed = { kind: 'error', code: 'changed' } as const
class StaleAction extends Error {}

// A launch must still name exactly what was shown, even if the user moved the
// session to another worktree. A stop must not affect a replacement service.
function version(base: string, row: ProjectActionRow, service: Previous, terminalId?: string) {
  return createHash('sha256').update(JSON.stringify([base, row.id, row.label, row.description, row.command, row.subdir,
    row.kind, row.approvedAt, row.updatedAt, service ? [service.state, service.startedAt] : terminalId])).digest('hex')
}

function summary(base: string, row: ProjectActionRow, action: ProjectActionDto) {
  const { id, label, description, kind, status, command, subdir, lastRun, service } = action
  return {
    id, label, description, kind, status, command, subdir, revision: version(base, row, service, lastRun?.terminalId),
    service: service && { state: service.state, startedAt: service.startedAt, ports: service.ports.slice(0, 128) },
    lastRun: lastRun && { alive: lastRun.alive, exitCode: lastRun.exitCode, startedAt: lastRun.startedAt, ports: lastRun.ports.slice(0, 128) },
  }
}

export async function machineActions(db: Db, runner: ActionRunner, { projectId, sessionId, request }: Request,
  base: string, check: () => void): Promise<Result> {
  const find = (id: string) => {
    const row = listActionRows(db, [projectId]).find(action => action.id === id)
    if (!row) throw new StaleAction()
    return row
  }
  try {
    if (request.kind === 'list') {
      const rows = listActionRows(db, [projectId])
      const actions = await runner.toDtos(rows)
      return { kind: 'list', rows: actions.map((action, i) => summary(base, rows[i]!, action)) }
    }
    const { id } = request
    const action = find(id)
    if (request.kind === 'output') {
      const output = await runner.output(action, MAX_ACTION_OUTPUT_LINES, 0)
      const { source, state, exitCode, startedAt, text, omitted, bufferTruncated } = output
      return { kind: 'output', id, source, state, exitCode, startedAt, text, truncated: omitted > 0 || bufferTruncated }
    }
    if (!action.approvedAt) return { kind: 'error', code: 'review' }
    const guard = (service: Previous, terminal: { id: string } | null) => {
      check()
      const current = find(id)
      if (!current.approvedAt || request.revision !== version(base, current, service, terminal?.id) ||
        request.revision !== version(base, action, service, terminal?.id)) throw new StaleAction()
    }
    if (request.kind === 'stop') {
      if (action.kind !== 'service') return changed
      await runner.control(action, 'stop', base, guard)
      return { kind: 'stop', id }
    }
    const run = await runner.run(action, base, sessionId, guard)
    return { kind: 'run', id, alreadyRunning: run.alreadyRunning, startedAt: run.terminal?.createdAt ?? run.service?.startedAt ?? null }
  } catch (error) {
    if (error instanceof StaleAction) return changed
    if (error instanceof DomainError) {
      if (error.code === 'too_many_terminals') return { kind: 'error', code: 'limit' }
      if (error.code === 'action_cwd_missing') return { kind: 'error', code: 'directory' }
      if (error.status === 401 || error.status === 403 || error.code === 'machine_access_changed') throw error
    }
    return { kind: 'error', code: 'failed' }
  }
}
