import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { resetStorage } from './helpers/storage'
import {
  ATTENTION_GROUP,
  AWAY_GROUP,
  CONVERSATIONS_GROUP,
  GENERAL_GROUP,
  PROJECTS_GROUP,
  RUNS_GROUP,
  SESSION_GROUP,
  WEIGHT,
  field,
  groupByKind,
  kindField,
  paletteUsageBoosts,
  parsePaletteQuery,
  projectField,
  rankPalette,
  recordPaletteUse,
  restingPalette,
  scopePalette,
  type PaletteItem,
  type PaletteKind,
  type RankContext,
} from '../src/lib/palette'

beforeEach(resetStorage)

function item(kind: PaletteKind, title: string, projectId: string | null, extra: Partial<PaletteItem> = {}): PaletteItem {
  return {
    key: `${kind}:${projectId ?? '-'}:${title}`,
    kind,
    projectId,
    title,
    icon: null,
    fields: [field(title, 'title', WEIGHT.title)],
    target: { type: 'navigate', to: '/' },
    ...extra,
  }
}

const context: RankContext = { currentProjectId: null, projectOrder: ['p1', 'p2'] }
const titles = (groups: ReturnType<typeof rankPalette>) => groups.map((group) => group.hits.map((hit) => hit.item.title))

test('named entities outrank files that match better', () => {
  // Every repository holds a file resembling the query: score alone let files bury the project.
  const groups = rankPalette([item('file', 'power.ts', 'p2'), item('project', 'Power Rush', 'p1')], 'power', context)
  assert.deepEqual(titles(groups), [['Power Rush'], ['power.ts']])
})

test('context fields narrow results unless they are browsable', () => {
  const conversation = item('conversation', 'Fix login', 'p1', {
    fields: [field('Fix login', 'title', WEIGHT.title), projectField('Nimbus', { browse: true })],
  })
  const file = item('file', 'index.ts', 'p1', {
    fields: [field('index.ts', 'title', WEIGHT.title), projectField('Nimbus')],
  })
  // Typing the project name lists its conversations, not every file it holds.
  assert.deepEqual(titles(rankPalette([conversation, file], 'nimbus', context)), [['Fix login']])
  // A context field alone never highlights anything in the row.
  const [hit] = rankPalette([conversation], 'nimbus', context)[0]!.hits
  assert.deepEqual([hit!.title, hit!.detail], [[], []])
  // With a word of its own matching, the project name narrows the file instead.
  assert.deepEqual(titles(rankPalette([conversation, file], 'nimbus index', context)), [['index.ts']])
})

test('a required field must match for the result to appear', () => {
  const setting = item('setting', 'Theme', null, {
    fields: [field('Theme', 'title', WEIGHT.title), field('Appearance', 'detail', WEIGHT.detail, { required: true })],
  })
  assert.equal(rankPalette([setting], 'theme', context).length, 0)
  assert.equal(rankPalette([setting], 'appearance theme', context).length, 1)
})

test('kind words list that kind', () => {
  const card = item('card', 'Broken build', 'p1', { fields: [field('Broken build', 'title', WEIGHT.title), kindField('ticket')] })
  assert.deepEqual(titles(rankPalette([card], 'ticket', context)), [['Broken build']])
})

test('the current project wins ties but not clearly better matches', () => {
  const equal = [item('conversation', 'Deploy', 'p1'), item('conversation', 'Deploy', 'p2')]
  const current = { ...context, currentProjectId: 'p2' }
  assert.deepEqual(rankPalette(equal, 'deploy', current).map((group) => group.key), ['p2', 'p1'])
  // Without a current project, sidebar order breaks the tie.
  assert.deepEqual(rankPalette(equal, 'deploy', context).map((group) => group.key), ['p1', 'p2'])
  const better = [item('conversation', 'Deploy', 'p1'), item('conversation', 'Docs: release plan for you', 'p2')]
  assert.equal(rankPalette(better, 'deploy', current)[0]!.key, 'p1')
})

test('a scope keeps its project, other projects by name, and commands', () => {
  const groups = rankPalette([
    item('conversation', 'Alpha notes', 'p1'),
    item('conversation', 'Alpha plan', 'p2'),
    item('project', 'Alpha', 'p2'),
    item('command', 'Alpha command', null),
    item('conversation', 'Alpha loose thread', null),
  ], 'alpha', context)
  const scoped = scopePalette(groups, 'p1')
  assert.equal(scoped.fallback, false)
  // The other project's conversation and the project-less thread are hidden but counted.
  assert.equal(scoped.elsewhere, 2)
  assert.deepEqual(scoped.groups.flatMap((group) => group.hits.map((hit) => hit.item.title)).sort(), ['Alpha', 'Alpha command', 'Alpha notes'])
})

test('a scope with nothing inside falls back to the unscoped results', () => {
  const groups = rankPalette([item('conversation', 'Beta', 'p2')], 'beta', context)
  assert.deepEqual(scopePalette(groups, 'p1'), { groups, elsewhere: 0, fallback: true })
})

test('a leading prefix restricts the kind and is not part of the query', () => {
  assert.deepEqual(parsePaletteQuery('  > theme '), { prefix: '>', text: 'theme' })
  assert.deepEqual(parsePaletteQuery('#12'), { prefix: '#', text: '12' })
  assert.deepEqual(parsePaletteQuery('src/app'), { prefix: null, text: 'src/app' })
  assert.deepEqual(parsePaletteQuery(''), { prefix: null, text: '' })
})

test('habit boosts grow with picks, halve every two weeks and stay below the project bonus', () => {
  const now = Date.UTC(2026, 10, 1)
  recordPaletteUse('a', now)
  const once = paletteUsageBoosts(now).get('a')!
  for (let index = 0; index < 1000; index += 1) recordPaletteUse('a', now)
  const often = paletteUsageBoosts(now).get('a')!
  assert.ok(often > once)
  // Habit settles near-ties; it must never outweigh the current-project bonus of 1.
  assert.ok(often <= 0.8)
  const later = paletteUsageBoosts(now + 14 * 24 * 60 * 60 * 1000).get('a')!
  assert.ok(Math.abs(later - often / 2) < 1e-9)
})

test('a damaged usage log costs only the habit ranking', () => {
  localStorage.setItem('sillage.palette.usage', '{not json')
  assert.equal(paletteUsageBoosts().size, 0)
  localStorage.setItem('sillage.palette.usage', JSON.stringify({ a: { count: 'x', at: 1 }, b: { count: 1, at: 1 } }))
  assert.deepEqual([...paletteUsageBoosts(1).keys()], ['b'])
})

test('a computer lists the project one works in by kind, and the others by project', () => {
  const found = rankPalette([
    item('conversation', 'Forecast cache', 'p1'),
    item('card', 'Forecast chart', 'p1'),
    item('file', 'forecast.ts', 'p1'),
    item('conversation', 'Forecast limits', 'p2'),
    item('command', 'Forecast settings', null),
  ], 'forecast', { currentProjectId: 'p1', projectOrder: ['p1', 'p2'] })
  const groups = groupByKind({ groups: found, fallback: false }, { home: 'p1', projectOrder: ['p1', 'p2'] })
  const keys = groups.map(({ key }) => key)
  assert.deepEqual([...keys].sort(), ['cards', 'conversations', 'files', 'general', 'p2'])
  // Named entities before files, whatever the order they were found in.
  assert.equal(keys.at(-1), 'files')
  assert.deepEqual(groups.find(({ key }) => key === 'p2')!.projectId, 'p2')
})

test('found only elsewhere, results are one list, best first', () => {
  const groups = rankPalette([item('card', 'Rate limits of the API', 'p2'), item('conversation', 'Rate', 'p3')], 'rate', { currentProjectId: 'p1', projectOrder: ['p1', 'p2', 'p3'] })
  const [away, ...rest] = groupByKind({ groups, fallback: true }, { home: 'p1', projectOrder: ['p1', 'p2', 'p3'] })
  assert.equal(rest.length, 0)
  assert.equal(away!.key, AWAY_GROUP)
  assert.deepEqual(away!.hits.map((hit) => hit.item.title), ['Rate', 'Rate limits of the API'])
})

test('with nothing typed, what waits comes first and nothing is there twice', () => {
  const conversation = (id: string, projectId: string | null, updatedAt: number, extra = {}) => ({ id, projectId, updatedAt, archivedAt: null, scheduleId: null, ...extra }) as unknown as Parameters<typeof restingPalette>[0][number]
  const row = (id: string, projectId: string | null) => item('conversation', id, projectId, { key: `conversation:${id}` })
  const conversations = [conversation('open', 'p1', 9), conversation('waits', 'p1', 8), conversation('a', 'p1', 5), conversation('b', 'p2', 7), conversation('run', 'p1', 6, { benchmarkId: 'x' })]
  const items = [
    ...conversations.map(({ id, projectId }) => row(id, projectId)),
    item('command', 'Rename', null, { key: 'command:rename', group: SESSION_GROUP }),
    item('command', 'Concentration', null, { key: 'command:concentration', group: SESSION_GROUP }),
    item('action', 'Board', 'p1', { key: 'action:board:p1' }),
    item('action', 'Start: dev', 'p1', { key: 'run:dev:run' }),
    item('project', 'One', 'p1', { key: 'project:p1' }),
    item('project', 'Two', 'p2', { key: 'project:p2' }),
    item('command', 'Activity', null, { key: 'command:activity' }),
  ]
  const at = { homeId: 'p1', currentConversationId: 'open', projectOrder: ['p1', 'p2'], usage: new Map([['command:rename', 5]]), attention: [row('waits', 'p1')] }
  const names = (scopeId: string | null) => restingPalette(conversations, items, { ...at, scopeId }).map(({ key, hits }) => [key, hits.map((hit) => hit.item.title)])
  assert.deepEqual(names('p1'), [
    [ATTENTION_GROUP, ['waits']],
    [CONVERSATIONS_GROUP, ['a']],
    // The one command that is a place of its own stands first, whatever the habits.
    [SESSION_GROUP, ['Concentration', 'Rename']],
    [RUNS_GROUP, ['Start: dev']],
    ['p1', ['Board']],
    [PROJECTS_GROUP, ['Two']],
  ])
  assert.deepEqual(names(null), [
    [ATTENTION_GROUP, ['waits']],
    [CONVERSATIONS_GROUP, ['b', 'a']],
    [SESSION_GROUP, ['Concentration', 'Rename']],
    [PROJECTS_GROUP, ['Two']],
    [GENERAL_GROUP, ['Activity']],
  ])
})
