import assert from 'node:assert/strict'
import { test } from 'node:test'
import { homeRelativePath } from '../src/lib/home-path'

test('a path inside the home folder starts with ~', () => {
  assert.equal(homeRelativePath('/home/alex/projects/nimbus', '/home/alex'), '~/projects/nimbus')
  assert.equal(homeRelativePath('/home/alex/projects/nimbus', '/home/alex/'), '~/projects/nimbus')
  assert.equal(homeRelativePath('/home/alex', '/home/alex'), '~')
  assert.equal(homeRelativePath('C:\\Users\\alex\\projects\\nimbus', 'C:\\Users\\alex'), '~\\projects\\nimbus')
})

test('other paths stay whole', () => {
  assert.equal(homeRelativePath('/home/alexandra/notes', '/home/alex'), '/home/alexandra/notes')
  assert.equal(homeRelativePath('/srv/nimbus', '/home/alex'), '/srv/nimbus')
  assert.equal(homeRelativePath('/home/alex/projects', undefined), '/home/alex/projects')
  assert.equal(homeRelativePath('/home/alex/projects', ''), '/home/alex/projects')
})
