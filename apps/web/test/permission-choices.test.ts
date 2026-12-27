import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PermissionOption } from '@sillage/protocol'
import './helpers/storage'
import { translate } from '../src/lib/i18n'
import { fr } from '../src/lib/i18n/catalog-fr'
import { ownChoices } from '../src/lib/permission-choices'

type Named = [kind: string, name: string]

/** The buttons of a card, in order, with what each one sends. */
const worded = (t: typeof translate, choices: Named[]) =>
  ownChoices(choices.map(([kind, label], index): PermissionOption => ({ id: `id-${index}`, label, scope: kind.endsWith('always') ? 'always' : 'once', behavior: kind.startsWith('allow') ? 'allow' : 'deny' })), t)
    .map(({ label, behavior, scope }) => `${label} = ${behavior} ${scope}`)
const buttons = (...choices: Named[]) => worded(translate, choices)

test('a button that reads like one of Sillage does what that one does', () => {
  assert.deepEqual(buttons(['allow_always', 'allow_always'], ['allow_once', 'allow_once'], ['reject_once', 'reject_once'], ['reject_always', 'reject_always']),
    ['Allow = allow once', 'Always allow = allow always', 'Always deny = deny always', 'Deny = deny once'], 'goose 1.64.0')
  assert.deepEqual(buttons(['allow_once', 'Allow once'], ['allow_always', 'Allow'], ['reject_once', 'Deny']), ['Allow = allow once', 'Always allow = allow always', 'Deny = deny once'])
  assert.deepEqual(buttons(['allow_always', 'Yes'], ['reject_always', 'No']), ['Always allow = allow always', 'Always deny = deny always', 'Deny = deny once'], 'refusing once is always possible')
  assert.deepEqual(buttons(['allow_once', 'Reject'], ['allow_always', 'reject_once'], ['reject_once', 'allow_once']), ['Allow = allow once', 'Always allow = allow always', 'Deny = deny once'])
})

test('a name that says more than its kind is kept, and two choices never read the same', () => {
  assert.deepEqual(buttons(['allow_once', 'Allow every command from now on'], ['reject_once', 'Stop and explain']), ['Allow every command from now on = allow once', 'Stop and explain = deny once'])
  assert.deepEqual(buttons(['allow_once', 'allow_always'], ['reject_once', 'No']), ['allow_always = allow once', 'Deny = deny once'])
  assert.deepEqual(buttons(['allow_always', 'allow_always'], ['allow_always', 'Always allow'], ['reject_once', 'No']), ['Always allow (id-0) = allow always', 'Always allow (id-1) = allow always', 'Deny = deny once'])
  assert.deepEqual(buttons(['allow_once', 'Yes'], ['allow_once', 'Approve']), ['Allow (id-0) = allow once', 'Allow (id-1) = allow once', 'Deny = deny once'])
})

test('Sillage\'s words are its own in every language', () => {
  assert.deepEqual(worded((key) => fr[key], [['allow_once', 'Oui'], ['allow_always', 'Autoriser'], ['allow_always', 'Refuser']]), ['Oui = allow once', 'Toujours autoriser (id-1) = allow always', 'Toujours autoriser (id-2) = allow always', 'Refuser = deny once'])
})
