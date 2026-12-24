import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIST_KINDS } from '@sillage/protocol'
import { listFamilies } from '../src/lib/list-kinds'
import { queryKeys } from '../src/lib/query-keys'

const EVERYTHING = [
  queryKeys.conversations.root(), queryKeys.projects.root(), queryKeys.schedules.root(), queryKeys.actions.root(),
  queryKeys.worktreeStatus.root(), queryKeys.projectFolders.root(), queryKeys.cards.root(), queryKeys.cardTags.root(),
  queryKeys.topics.root(), queryKeys.conversation.root(), queryKeys.pullRequestWatches.root(), queryKeys.pullRequestPolicies.root(),
  queryKeys.reviewGuides.root(), queryKeys.restartResumes.root(),
]

test('a change named by its kind rereads the views that show that data, and only them', () => {
  assert.deepEqual(listFamilies(['projects']), [queryKeys.projects.root()])
  assert.deepEqual(listFamilies(['folders']), [queryKeys.projectFolders.root()])
  assert.deepEqual(listFamilies(['topics']), [queryKeys.topics.root()])
  assert.deepEqual(listFamilies(['schedules']), [queryKeys.schedules.root()])
  assert.deepEqual(listFamilies(['pullRequestWatches']), [queryKeys.pullRequestWatches.root()])
  assert.deepEqual(listFamilies(['pullRequestPolicies']), [queryKeys.pullRequestPolicies.root()])
  // Not the diffs it quotes: they come from frozen trees.
  assert.deepEqual(listFamilies(['reviewGuides']), [queryKeys.reviewGuides.root()])
  assert.deepEqual(listFamilies(['actions']), [queryKeys.actions.root()])
  // Cards list their sessions and projects count them: a session's change reaches both, and the
  // tags, which name the session that created them by its current title.
  assert.deepEqual(listFamilies(['conversations']), [
    queryKeys.conversations.root(), queryKeys.conversation.root(), queryKeys.worktreeStatus.root(),
    queryKeys.cards.root(), queryKeys.cardTags.root(), queryKeys.projects.root(),
    queryKeys.restartResumes.root(),
  ])
  // Sessions name their card and projects count cards per column.
  assert.deepEqual(listFamilies(['cards']), [
    queryKeys.cards.root(), queryKeys.cardTags.root(), queryKeys.conversations.root(),
    queryKeys.conversation.root(), queryKeys.projects.root(),
  ])
})

test('several kinds reread each family once', () => {
  assert.deepEqual(listFamilies(['cards', 'conversations', 'topics']), [
    queryKeys.cards.root(), queryKeys.cardTags.root(), queryKeys.conversations.root(),
    queryKeys.conversation.root(), queryKeys.projects.root(), queryKeys.worktreeStatus.root(),
    queryKeys.restartResumes.root(), queryKeys.topics.root(),
  ])
})

test('an unnamed change, or one this client cannot name, rereads everything', () => {
  // A server before kinds sends none.
  assert.deepEqual(listFamilies(undefined), EVERYTHING)
  assert.deepEqual(listFamilies([]), EVERYTHING)
  // A newer server may name data this tab still shows under one of its families.
  assert.deepEqual(listFamilies(['projects', 'boards']), EVERYTHING)
  assert.deepEqual(listFamilies(['constructor']), EVERYTHING, 'not a property every object has')
})

test('every kind the protocol names has families of its own', () => {
  // A kind missing from the table would fall back to rereading everything.
  for (const kind of LIST_KINDS) assert.notDeepEqual(listFamilies([kind]), EVERYTHING, kind)
})
