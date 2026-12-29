import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorktreeStatusDto, WorktreeStatusListDto } from '@sillage/protocol'
import { conversationWorktree } from '../src/lib/worktrees'

const tree = (id: string, conversations: WorktreeStatusDto['conversations']) => ({ id, path: `/trees/${id}`, conversations }) as WorktreeStatusDto
const list = (...worktrees: WorktreeStatusDto[]) => ({ base: 'main', computedAt: 1, fresh: true, worktrees }) as WorktreeStatusListDto

test('the tree of a session is its folder, then the one it wrote in last', () => {
  const edited = tree('a', [{ id: 's', link: 'edited', lastActiveAt: 5 }])
  const later = tree('b', [{ id: 's', link: 'edited', lastActiveAt: 9 }])
  const folder = tree('c', [{ id: 's', link: 'worktree', lastActiveAt: 1 }])
  assert.equal(conversationWorktree(list(edited, later, folder), 's'), folder)
  assert.equal(conversationWorktree(list(edited, later), 's'), later)
  assert.equal(conversationWorktree(list(edited), 'other'), null)
})

test('a list read just before the session began finds its tree by the folder it was given', () => {
  const made = tree('new', [])
  assert.equal(conversationWorktree(list(tree('a', []), made), 's', 'new'), made)
  assert.equal(conversationWorktree(list(tree('a', [])), 's', 'new'), null)
  // The main tree, and a tree Sillage did not make, have no identifier to compare.
  assert.equal(conversationWorktree(list({ ...made, id: null }), 's', null), null)
})
