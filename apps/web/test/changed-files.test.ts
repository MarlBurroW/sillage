import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sharedNames } from '../src/components/panel/git/change-kind'

test('only a name that two files share asks for its folder', () => {
  const shared = sharedNames(['src/index.ts', 'lib/index.ts', 'src/app.ts', 'README.md'])
  assert.deepEqual([...shared], ['index.ts'])
})

test('a file on both sides of the commit is one file', () => {
  assert.equal(sharedNames(['src/app.ts', 'src/app.ts']).size, 0)
  assert.equal(sharedNames([]).size, 0)
})
