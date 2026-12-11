import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codexUsageFrom } from '../src/agents/codex/usage.js'

const window = (usedPercent: number, windowDurationMins: number) => ({ usedPercent, windowDurationMins, resetsAt: null })

test('a Codex window gives the short name live updates use, beside its full one', () => {
  const usage = codexUsageFrom({
    rateLimits: { limitId: 'codex', limitName: null, primary: window(34, 300), secondary: window(12, 10080), credits: null, planType: 'pro', rateLimitReachedType: null },
    rateLimitsByLimitId: null,
    rateLimitResetCredits: null,
  } as unknown as Parameters<typeof codexUsageFrom>[0])
  assert.deepEqual(usage.windows.map((entry) => [entry.id, entry.label, entry.shortLabel]), [
    ['codex:primary', '5 heures', '5 h'],
    ['codex:secondary', '7 jours', '7 j'],
  ])
})
