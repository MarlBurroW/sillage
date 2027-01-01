import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backTarget, chevronPops, depthOf, isRoot } from '../src/lib/back-target'

test('the root of a space has no way back', () => {
  for (const root of ['/wall', '/notifications', '/pulls', '/automations', '/benchmarks', '/settings', '/services', '/discussions', '/projects', '/p/p1/sessions']) {
    assert.equal(backTarget(root), null, root)
    assert.equal(isRoot(root), true, root)
  }
})

test('a page outside every space is no root, and leads nowhere', () => {
  for (const page of ['/', '/design', '/nowhere']) {
    assert.equal(backTarget(page), null, page)
    assert.equal(isRoot(page), false, page)
  }
})

test('a page of a space leads to its root', () => {
  assert.deepEqual(backTarget('/notifications/n1'), { to: '/notifications' })
  assert.deepEqual(backTarget('/automations/t1'), { to: '/automations' })
  assert.deepEqual(backTarget('/pulls/acme/workshop/482'), { to: '/pulls' })
  assert.deepEqual(backTarget('/settings/apparence'), { to: '/settings' })
  assert.deepEqual(backTarget('/p/p1/schedules/t1'), { to: '/p/p1/schedules' })
  assert.deepEqual(backTarget('/p/p1/pulls/482'), { to: '/p/p1/pulls' })
})

test('a page kept elsewhere leads to where one finds it', () => {
  assert.deepEqual(backTarget('/browser-profiles/b1'), { to: '/settings/navigateurs-sillage' })
  assert.deepEqual(backTarget('/decisions'), { to: '/wall' })
  assert.deepEqual(backTarget('/projects/new'), { to: '/projects' })
})

test('what belongs to a project leads to its sessions', () => {
  for (const page of ['/p/p1', '/p/p1/', '/p/p1/c/c1', '/p/p1/c/new', '/p/p1/board', '/p/p1/schedules', '/p/p1/pulls', '/p/p1/sessions/x']) assert.deepEqual(backTarget(page), { to: '/p/p1/sessions' }, page)
  for (const page of ['c1', 'new', 'files', 'memory']) assert.deepEqual(backTarget(`/discussions/${page}`), { to: '/discussions' }, page)
})

test('a page is as deep as the pages above it', () => {
  const depths = { '/p/p1/sessions': 0, '/wall': 0, '/p/p1/c/c1': 1, '/p/p1/board': 1, '/decisions': 1, '/p/p1/schedules/t1': 2, '/p/p1/pulls/482': 2, '/pulls/acme/workshop/482': 1, '/skills/s1': 2 }
  for (const [page, depth] of Object.entries(depths)) assert.equal(depthOf(page), depth, page)
})

test('the chevron goes back to the page behind, whatever it is', () => {
  assert.equal(chevronPops('/p/p1/board?label=l1', '/p/p1/c/c1'), true)
  assert.equal(chevronPops('/notifications', '/notifications/n1'), true)
  assert.equal(chevronPops('/p/p1/sessions', '/p/p1/c/c1'), true)
})

test('it never leads nowhere, to the same page, nor down again', () => {
  assert.equal(chevronPops(null, '/p/p1/c/c1'), false, 'a cold start')
  assert.equal(chevronPops('/p/p1/board?label=l1', '/p/p1/board'), false, 'the same page under another filter')
  assert.equal(chevronPops('/notifications/n1', '/notifications'), false, 'the message that was just left')
  assert.equal(chevronPops('/', '/p/p1/c/c1'), false, 'the address that only redirects')
})

test('leaving a remote thread returns to its own machine, then to the right tab', () => {
  const project = '/machines/mac/p/nimbus'
  assert.equal(isRoot(project), true)
  assert.deepEqual(backTarget(project + '/c/test'), { to: project })
  assert.deepEqual(backTarget(project + '/new'), { to: project })
  assert.equal(depthOf(project + '/c/test'), 1)
  const personal = '/machines/mac/discussions'
  assert.deepEqual(backTarget(personal + '/c/test'), { to: personal })
  assert.deepEqual(backTarget(personal), { to: '/discussions' })
  assert.equal(depthOf(personal + '/c/test'), 2)
})
