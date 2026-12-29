import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FsEntryDto } from '@sillage/protocol'
import { bareFolder, folderName, fullPath, isAbsolutePath, isRepoAddress, matchFolders, separatorOf, splitPath } from '../src/lib/typed-path'

const folder = (name: string): FsEntryDto => ({ name, path: `/home/alex/projects/${name}`, isGitRepo: false, readable: true })

test('a typed ~ is the home folder, and only as a folder of its own', () => {
  assert.equal(fullPath('~/projects/', '/home/alex'), '/home/alex/projects/')
  assert.equal(fullPath(' ~ ', '/home/alex/'), '/home/alex')
  assert.equal(fullPath('~\\projects', 'C:\\Users\\alex'), 'C:\\Users\\alex\\projects')
  assert.equal(fullPath('~alex/projects', '/home/alex'), '~alex/projects')
  assert.equal(fullPath('~/projects', undefined), '~/projects')
  assert.equal(fullPath('/srv/~/x', '/home/alex'), '/srv/~/x')
})

test('a path is whole on the system of the server, whichever it is', () => {
  assert.ok(isAbsolutePath('/srv'))
  assert.ok(isAbsolutePath('C:\\Users'))
  assert.ok(isAbsolutePath('d:/work'))
  assert.ok(!isAbsolutePath('projects/nimbus'))
  assert.ok(!isAbsolutePath(''))
})

test('what one types is a folder and the start of a name in it', () => {
  assert.deepEqual(splitPath('/home/alex/projects/nim'), { inside: '/home/alex/projects/', start: 'nim' })
  assert.deepEqual(splitPath('/home/alex/projects/'), { inside: '/home/alex/projects/', start: '' })
  assert.deepEqual(splitPath('C:\\Users\\al'), { inside: 'C:\\Users\\', start: 'al' })
  assert.deepEqual(splitPath('/'), { inside: '/', start: '' })
  assert.equal(separatorOf('C:\\Users\\alex'), '\\')
  assert.equal(separatorOf('/home/alex'), '/')
})

test('the start of a name narrows the list, its whole name shows its neighbours again', () => {
  const entries = ['atlas-api', 'nimbus', 'nimbus-docs', 'Releves'].map(folder)
  const names = (start: string) => matchFolders(entries, start).map(({ name }) => name)
  assert.deepEqual(names(''), ['atlas-api', 'nimbus', 'nimbus-docs', 'Releves'])
  assert.deepEqual(names('nim'), ['nimbus', 'nimbus-docs'])
  assert.deepEqual(names('nimbus'), ['atlas-api', 'nimbus', 'nimbus-docs', 'Releves'])
  assert.deepEqual(names('rel'), ['Releves'])
  assert.deepEqual(names('zzz'), [])
})

test('a folder keeps its name whatever separators end it', () => {
  assert.equal(bareFolder(' /home/alex/projects/nimbus// '), '/home/alex/projects/nimbus')
  assert.equal(bareFolder('/'), '/')
  assert.equal(folderName('/home/alex/projects/nimbus/'), 'nimbus')
  assert.equal(folderName('C:\\work\\nimbus\\'), 'nimbus')
})

test('an address is not looked for among the repositories of an account', () => {
  for (const address of ['https://git.example.org/a/b.git', 'ssh://git@example.org/a/b', 'git@github.com:a/b.git']) assert.ok(isRepoAddress(address), address)
  for (const words of ['', 'nimbus', 'nimbus-meteo/app', 'alex@example']) assert.ok(!isRepoAddress(words), words)
})
