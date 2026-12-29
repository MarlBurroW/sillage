import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { SILLAGE_SENDER, type NotificationDto, type NotificationSenderDto } from '@sillage/protocol'
import { resetStorage } from './helpers/storage'
import { installTab } from './helpers/tab'
import { setDateFormat } from '../src/lib/dates'
import { translate } from '../src/lib/i18n'
import { LIST_LEAST, messageWidth, storedMessageWidth, storeMessageWidth } from '../src/lib/message-width'
import { PANEL_LEAST } from '../src/lib/panel-width'

// These modules reach the socket client, which listens to the tab as it loads.
installTab()
const { describeSender, senderDeletion, speakerName } = await import('../src/components/notifications/describe')
const { dayGroupOf, groupByDay, keepShown, notificationsPath } = await import('../src/lib/notifications')

beforeEach(resetStorage)
afterEach(() => setDateFormat(null, null))

const message = (id: string, updatedAt: number, extra: Partial<NotificationDto> = {}) =>
  ({ id, updatedAt, readAt: null, resolvedAt: null, data: null, title: id, ...extra }) as NotificationDto
const ids = (rows: NotificationDto[]) => rows.map(({ id }) => id)

test('the address of a list holds its sender and its sort, with or without a message', () => {
  assert.equal(notificationsPath({ sender: null, filter: null }), '/notifications')
  assert.equal(notificationsPath({ sender: 'schedule:a/b', filter: 'unread' }), '/notifications?from=schedule%3Aa%2Fb&show=unread')
  assert.equal(notificationsPath({ sender: null, filter: 'unread' }, 'n1'), '/notifications/n1?show=unread')
})

test('a message read since keeps its line and its place among those to read', () => {
  const shown = [message('c', 30), message('b', 20), message('a', 10)]
  const kept = keepShown(shown, [message('d', 40), message('c', 30), message('a', 10)])
  assert.deepEqual(ids(kept), ['d', 'c', 'b', 'a'])
  assert.ok(kept[2]!.readAt !== null, 'drawn as read')
  // One settled by its source was not read by anyone.
  assert.equal(keepShown([message('a', 10, { resolvedAt: 5 })], [])[0]!.readAt, null)
  // Nothing left the list: the same one, so nothing is drawn again.
  const now = [message('a', 10)]
  assert.equal(keepShown([message('a', 10)], now), now)
})

test('days are grouped in the time zone of the account, weeks from Monday', () => {
  // Wednesday 30 December 2026, 00:30 in Paris: still the 29th in UTC.
  const now = Date.parse('2026-12-29T23:30:00Z')
  const of = (at: string) => dayGroupOf(Date.parse(at), now, 'Europe/Paris')
  assert.equal(of('2026-12-29T23:10:00Z'), 'today')
  assert.equal(of('2026-12-29T22:50:00Z'), 'yesterday')
  assert.equal(of('2026-12-27T23:00:00Z'), 'week', 'Monday')
  assert.equal(of('2026-12-27T22:59:00Z'), 'older', 'Sunday')
  // A clock ahead of this one is not another day.
  assert.equal(of('2026-12-30T23:30:00Z'), 'today')
  setDateFormat('Europe/Paris', null)
  const groups = groupByDay([message('a', now), message('b', now - 60_000), message('c', now - 3 * 86_400_000)], now)
  assert.deepEqual(groups.map(({ group, rows }) => [group, ids(rows)]), [['today', ['a', 'b']], ['older', ['c']]])
})

test('a message stands beside its list only where the list keeps its room', () => {
  const narrow = messageWidth(LIST_LEAST + PANEL_LEAST - 1, null)
  assert.equal(narrow.beside, false)
  const least = messageWidth(LIST_LEAST + PANEL_LEAST, 2000)
  assert.deepEqual(least, { beside: true, width: PANEL_LEAST, min: PANEL_LEAST, max: PANEL_LEAST })
  assert.ok(messageWidth(1600, 100).width === PANEL_LEAST)
  assert.equal(storedMessageWidth(), null)
  storeMessageWidth(500)
  assert.equal(storedMessageWidth(), 500)
  storeMessageWidth(null)
  assert.equal(storedMessageWidth(), null)
})

test('a sender bears the name its messages give it', () => {
  const sender = (key: string, latest: object, total = 3) => ({ key, latest: { kind: 'x', projectId: null, data: null, title: '', ...latest }, total, unread: 0, read: 0, muted: false }) as unknown as NotificationSenderDto
  assert.deepEqual(describeSender(sender(SILLAGE_SENDER, { source: { type: 'system', id: 'storage' } }), translate), { name: 'Sillage', icon: null })
  assert.equal(describeSender(sender('board', { source: { type: 'board', id: 'p1' }, title: 'Issue 12' }), translate).name, translate('notifications.sender.board'))
  const terminal = sender('t', { source: { type: 'terminal', id: 't' }, data: { kind: 'terminal' } })
  assert.equal(describeSender(terminal, translate).name, translate('panel.tab.terminals'))
  // Kept from before the facts were: its title is all there is, and its sender names it.
  assert.equal(speakerName(message('old', 1), undefined, translate), 'old')
  assert.equal(speakerName(message('old', 1), sender(SILLAGE_SENDER, { source: { type: 'system', id: 'x' } }), translate), 'Sillage')
  assert.notEqual(senderDeletion(sender(SILLAGE_SENDER, {}), translate), senderDeletion(terminal, translate))
})
