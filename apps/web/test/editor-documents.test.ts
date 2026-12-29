import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

Object.assign(globalThis, { window: globalThis, addEventListener: () => {} })
const { hasDraft, moveDocuments, useEditorDocument } = await import('../src/lib/editor-documents')

function editor(scope: string, path: string) {
  let bound!: ReturnType<typeof useEditorDocument>
  function Probe() {
    bound = useEditorDocument('me', scope, path)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return bound
}

const file = (path: string, content: string) => Response.json({ path, content, extension: 'md', fingerprint: content })

function delayedResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => { resolve = done })
  return { promise, resolve }
}

test('moving a folder while a file opens releases the old read and lets the file load at its new path', async (t) => {
  const slow = delayedResponse()
  let signal: AbortSignal | undefined
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    const path = new URL(url, 'https://test.invalid').searchParams.get('path')!
    paths.push(path)
    if (paths.length > 1) return Promise.resolve(file(path, 'new'))
    signal = options.signal ?? undefined
    return slow.promise
  })
  const first = editor('read', 'old/d.md').load()
  moveDocuments('read', 'old', 'new')
  assert.ok(signal?.aborted)
  await editor('read', 'new/d.md').load()
  const reused = editor('read', 'old/d.md')
  await reused.load()
  slow.resolve(file('old/d.md', 'old'))
  await first
  assert.deepEqual(paths, ['old/d.md', 'new/d.md', 'old/d.md'])
  reused.edit('new')
  assert.equal(hasDraft('read', 'old/d.md'), false)
})

test('a late save cannot clear the draft under its new name or edit a replacement at its old path', async (t) => {
  const saving = delayedResponse()
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) =>
    options.method === 'PUT' ? saving.promise : Promise.resolve(file('a.md', 'base')))
  const first = editor('write', 'a.md')
  await first.load()
  first.edit('saving')
  const pending = first.save()
  first.edit('keep')
  moveDocuments('write', 'a.md', 'b.md')
  const replacement = editor('write', 'a.md')
  await replacement.load()
  saving.resolve(Response.json({ fingerprint: 'saving' }))
  await pending
  assert.equal(hasDraft('write', 'a.md'), false)
  assert.equal(hasDraft('write', 'b.md'), true)
  editor('write', 'b.md').edit('base')
  assert.equal(hasDraft('write', 'b.md'), false)
})
