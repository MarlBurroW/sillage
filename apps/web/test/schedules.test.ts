import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProjectDto, ScheduledRunDto, ScheduledTaskDto } from '@sillage/protocol'
import { PERSONAL_TASKS, automationCounts, inAutomationFilter, recentScheduleRuns, tasksByProject } from '../src/lib/schedules'

const project = (id: string) => ({ id, name: id, archivedAt: null }) as ProjectDto

function task(id: string, projectId: string | null, extra: Partial<ScheduledTaskDto> = {}): ScheduledTaskDto {
  return {
    id, projectId, userId: 'u', name: id, agent: 'claude', config: { agent: 'claude' } as ScheduledTaskDto['config'], prompt: '',
    cadence: { kind: 'interval', minutes: 60 }, executionMode: 'fresh', overlapPolicy: 'skip', maxDurationMinutes: 30,
    enabled: true, lastRunAt: null, nextRunAt: null, createdAt: 0, updatedAt: 0, runs: [], runCount: 0, webhook: null, check: null,
    decisionsEnabled: false, decisionMaxHours: 24, ...extra,
  }
}

const run = (status: ScheduledRunDto['status']) => ({ id: status, status }) as ScheduledRunDto

test('tasks group under their project in the project list order, empty projects left out', () => {
  const tasks = [task('a1', 'a'), task('c1', 'c'), task('a2', 'a')]
  const groups = tasksByProject(tasks, [project('c'), project('b'), project('a')])
  assert.deepEqual(groups.map((group) => [group.key, group.project?.id, group.tasks.map((entry) => entry.id)]), [['c', 'c', ['c1']], ['a', 'a', ['a1', 'a2']]])
})

test('personal tasks come first, in a group of their own without a project', () => {
  const groups = tasksByProject([task('a1', 'a'), task('p1', null), task('p2', null)], [project('a')])
  assert.deepEqual(groups.map((group) => [group.key, group.project?.id ?? null, group.tasks.map((entry) => entry.id)]), [[PERSONAL_TASKS, null, ['p1', 'p2']], ['a', 'a', ['a1']]])
})

test('the Automations filter keeps a project’s tasks, the personal ones, or everything', () => {
  const tasks = [task('a1', 'a'), task('p1', null), task('b1', 'b')]
  const kept = (filter: string | null) => tasks.filter((entry) => inAutomationFilter(entry, filter)).map((entry) => entry.id)
  assert.deepEqual(kept('a'), ['a1'])
  assert.deepEqual(kept(PERSONAL_TASKS), ['p1'])
  assert.deepEqual(kept(null), ['a1', 'p1', 'b1'])
})

test('a task whose project the list lacks has nowhere to open and is left out', () => {
  assert.deepEqual(tasksByProject([task('x1', 'gone')], [project('a')]), [])
})

test('the rail entry counts runs going on and checks awaiting approval, not failures', () => {
  const tasks = [
    task('running', 'a', { runs: [run('running')] }),
    task('checking', 'a', { runs: [run('checking')] }),
    task('approval', 'a', { check: { script: 'exit 0', timeoutSeconds: 120, approved: false } as ScheduledTaskDto['check'] }),
    task('failed', 'a', { runs: [run('failed')] }),
    task('paused', 'a', { enabled: false }),
  ]
  assert.deepEqual(automationCounts(tasks), { awaiting: 1, running: 2, unread: 0 })
  assert.deepEqual(automationCounts(undefined), { awaiting: 0, running: 0, unread: 0 })
})

test('a line of runs keeps the latest in chronological order without changing history', () => {
  const runs = Array.from({ length: 15 }, (_, i) => ({ ...run('succeeded'), id: String(i) }))
  const recent = recentScheduleRuns(runs, 5)
  assert.equal(recent.length, 5)
  assert.equal(recent[0], runs[4])
  assert.equal(recent.at(-1), runs[0])
  assert.equal(runs[0]?.id, '0')
  assert.deepEqual(recentScheduleRuns([], 5), [])
})
