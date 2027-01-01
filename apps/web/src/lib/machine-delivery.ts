import type { MachineAction, MachineControl } from '@sillage/protocol'
import { useQueries } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ChatState } from './chat-fold'
import { receiptQuery, type useRemoteComposer } from './machines'
import { machineDeliveries, writingKey, type Delivery } from './machine-writing'
import { landed, unconfirmed, unseenAt, withOutbox } from './outbox'
import { currentAccount } from './persisted-map'
import type { RemoteLocation } from './remote-path'
import type { DeliveryControls } from './thread-host'

type Action = Extract<MachineAction, { action: 'send' }> | (Extract<MachineControl, { kind: 'steer' }> & { action: 'steer' })
const empty: Delivery[] = []

/** Echo immediately, as in a local conversation. A reconnect only reads receipts:
 * this store is separate from the local outbox and never replays instructions. */
export function useMachineDelivery(location: RemoteLocation, editor: ReturnType<typeof useRemoteComposer>,
  journal: ChatState, writable: boolean, connected: boolean, receipts: boolean) {
  const key = writingKey(location)
  const owner = currentAccount()
  const read = () => currentAccount() === owner ? machineDeliveries.get(key) ?? empty : empty
  const rows = useSyncExternalStore(machineDeliveries.subscribe, read)
  const seen = useRef(new Set<string>())
  const found = useMemo(() => landed(journal, rows, seen.current), [journal, rows])
  const state = useMemo(() => withOutbox(journal, writable ? rows : empty, found), [journal, writable, rows, found])
  const received = useQueries({
    queries: receipts && connected && writable ? rows.flatMap(row =>
      row.state === 'failed' && found.get(row.id) !== row.id ? [receiptQuery(location, row.id)] : []) : [],
    combine: queries => queries.flatMap(query => query.data?.receivedIn ? [query.data.clientMessageId] : []),
  })
  const store = (next: Delivery[]) => {
    if (owner !== currentAccount()) return
    if (next.length) machineDeliveries.set(key, next)
    else machineDeliveries.delete(key)
  }

  useEffect(() => {
    if (!connected || !writable || !rows.length) return
    const settle = () => {
      if (currentAccount() !== owner || machineDeliveries.get(key) !== rows) return
      const left = unconfirmed(rows, found, seen.current).filter(row => !received.includes(row.id))
      if (left.length === rows.length) return
      if (left.length) machineDeliveries.set(key, left)
      else machineDeliveries.delete(key)
    }
    settle()
    const at = unseenAt(rows)
    if (at === null) return
    const timer = setTimeout(settle, Math.max(0, at - Date.now()) + 1)
    return () => clearTimeout(timer)
  }, [key, owner, connected, writable, rows, found, received])

  const busy = rows.some(row => row.state === 'sending')
  const deliver = (row: Delivery) => {
    const change = (patch: Partial<Delivery>) => {
      const current = read()
      if (current.includes(row)) store(current.map(entry => entry === row ? { ...entry, ...patch } : entry))
    }
    const message = { clientMessageId: row.id, text: row.text, attachments: row.attachments, mentions: row.mentions }
    void editor.send.mutateAsync(row.kind === 'steer'
      ? { ...message, action: 'steer', kind: 'steer', turn: row.turn!, revision: row.revision! }
      : { ...message, action: 'send', id: location.sessionId!, projectId: location.projectId, revision: row.revision }).then(
      () => change({ state: 'sent' }),
      (error: Error) => change({ state: 'failed', error: error.message }),
    )
  }
  const post = (action: Action, queue: boolean, source: 'composer' | 'prompt' = 'composer') => {
    // A one-click continuation sends its own text, never an unfinished draft.
    const composer = source === 'composer'
    const row: Delivery = {
      id: action.clientMessageId, revision: action.revision, turn: action.action === 'steer' ? action.turn : undefined,
      kind: action.action, text: action.text, place: queue ? 'queue' : 'thread',
      attachments: composer ? editor.draft?.attachments ?? [] : [], linked: true, mentions: composer ? editor.mentions : [], skills: [], after: journal.lastSeq, state: 'sending', at: Date.now(),
    }
    store([...read(), row])
    if (composer) editor.clearMessage()
    deliver(row)
  }
  const controls = (id: string): DeliveryControls | undefined => {
    const row = rows.find(entry => entry.id === id)
    if (!row) return
    const discard = () => store(read().filter(entry => entry.id !== id))
    return {
      state: row.state, error: row.error, uncertain: true, discard,
      edit: () => { discard(); editor.prefill(row.text, row.attachments, row.mentions) },
      retry: connected && !busy ? () => {
        // Preserve the receipt ID and (for steering) the original turn on every attempt.
        const retry: Delivery = { ...row, state: 'sending', at: Date.now(), error: undefined }
        store(read().map(entry => entry.id === id ? retry : entry))
        deliver(retry)
      } : undefined,
    }
  }
  return { state, post, controls, busy }
}
