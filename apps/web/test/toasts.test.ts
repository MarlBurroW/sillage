import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// `lib/toasts` reaches modules that listen on `window` when loaded.
Object.assign(globalThis, { window: globalThis, addEventListener: () => {}, removeEventListener: () => {} })
const { pushToast, useToasts } = await import('../src/lib/toasts')

function shown() {
  let toasts: ReturnType<typeof useToasts> = []
  function Probe() {
    toasts = useToasts()
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return toasts
}

test('a line that needs nothing leaves by itself; what waits for the reader stays', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  pushToast({ kind: 'said', about: 'decision:1', text: 'Answer sent' })
  pushToast({ kind: 'unsent', conversationId: 'c1', text: 'Not sent' })
  assert.deepEqual(shown().map((toast) => [toast.notification.kind, toast.passing]), [['said', true], ['unsent', false]])
  mock.timers.tick(5_000)
  assert.deepEqual(shown().map((toast) => toast.notification.kind), ['unsent'])
  mock.timers.reset()
})
