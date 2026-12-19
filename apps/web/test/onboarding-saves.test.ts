import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_ONBOARDING, type OnboardingState, type UserSettingsDto } from '@sillage/protocol'
import { queryKeys } from '../src/lib/query-keys'
import { useUpdateOnboarding } from '../src/lib/user-settings'

function renderHook<T>(client: QueryClient, use: () => T): T {
  let result: T | undefined
  function Probe() {
    result = use()
    return null
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)))
  return result as T
}

/** PATCH requests held until the test answers them, each with the state the server now keeps. */
const held: { body: OnboardingState; answer: (ok: boolean) => void }[] = []
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  held.length = 0
})

/** The `index`th request the server received. */
function request(index: number) {
  const sent = held[index]
  assert.ok(sent, `request ${index} was sent`)
  return sent
}

const settingsWith = (onboarding: OnboardingState) => ({ onboarding }) as UserSettingsDto
const shown = (client: QueryClient) => client.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())?.onboarding
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function holdRequests() {
  globalThis.fetch = ((_url: string, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      const body = (JSON.parse(String(init?.body)) as { onboarding: OnboardingState }).onboarding
      held.push({
        body,
        answer: (ok) =>
          resolve(
            ok
              ? new Response(JSON.stringify(settingsWith(body)), { status: 200, headers: { 'content-type': 'application/json' } })
              : new Response(JSON.stringify({ error: 'unavailable', message: 'Down.' }), { status: 503, headers: { 'content-type': 'application/json' } }),
          ),
      })
    })) as typeof fetch
}

const onStep = { ...DEFAULT_ONBOARDING, pending: true, step: 2 }
const picked = { ...onStep, answers: { ...onStep.answers, welcomeAgent: 'codex' as const } }

test('a step change still on its way does not undo the CLI picked after it', async () => {
  holdRequests()
  const client = new QueryClient()
  client.setQueryData(queryKeys.userSettings.root(), settingsWith({ ...DEFAULT_ONBOARDING, pending: true, step: 1 }))
  const update = renderHook(client, () => useUpdateOnboarding())

  const step = update.mutateAsync(onStep)
  await tick()
  const pick = update.mutateAsync(picked)
  await tick()
  assert.equal(shown(client)?.answers.welcomeAgent, 'codex', 'the pick shows at once')
  // The server receives the pick after the step, never both at once in either order.
  assert.equal(held.length, 1, 'the pick waits for the step to be saved')

  request(0).answer(true)
  await step
  await tick()
  assert.equal(shown(client)?.answers.welcomeAgent, 'codex', "the step's answer is not drawn over the pick")
  assert.equal(held.length, 2)
  assert.equal(request(1).body.answers.welcomeAgent, 'codex')

  request(1).answer(true)
  await pick
  assert.deepEqual(shown(client), picked)
  client.clear()
})

test('a failed save rolls back only when no later click is on its way', async () => {
  holdRequests()
  const client = new QueryClient()
  const start = { ...DEFAULT_ONBOARDING, pending: true, step: 1 }
  client.setQueryData(queryKeys.userSettings.root(), settingsWith(start))
  const update = renderHook(client, () => useUpdateOnboarding())

  const step = update.mutateAsync(onStep).catch(() => 'failed')
  await tick()
  const pick = update.mutateAsync(picked)
  await tick()
  request(0).answer(false)
  assert.equal(await step, 'failed')
  await tick()
  // The pick carries the whole state, step included: it stays shown and is sent as such.
  assert.deepEqual(shown(client), picked)
  request(1).answer(true)
  await pick
  assert.deepEqual(shown(client), picked)

  // Alone, a failure puts back what was shown before it.
  const again = update.mutateAsync({ ...picked, step: 3 }).catch(() => 'failed')
  await tick()
  request(2).answer(false)
  assert.equal(await again, 'failed')
  assert.deepEqual(shown(client), picked)
  client.clear()
})
