import assert from 'node:assert/strict'
import type { SillageEvent } from '@sillage/protocol'

/**
 * What a turn's bracketing depends on: its start, its end, and the CLI process dying under it
 * (`session.ended`, which closes a turn no `turn.completed` will).
 */
export type TurnMarker = 'turn.started' | 'turn.completed' | 'death'

/** The marker an event stands for in a runner's journal; null for any other event. */
export function turnMarker(event: SillageEvent): TurnMarker | null {
  if (event.type === 'turn.started' || event.type === 'turn.completed') return event.type
  return event.type === 'session.ended' ? 'death' : null
}

/**
 * Bracketing, shared by the TurnLifecycle property and the runner contract: no two starts without
 * an end or a death between them, no end without a start. `where` names the marker that broke it,
 * so a long journal points at the place rather than at the rule.
 */
export function assertTurnsBracketed(markers: Iterable<TurnMarker>, where: (index: number) => string = (index) => `marker ${index}`): void {
  let open = false
  let index = 0
  for (const marker of markers) {
    if (marker === 'turn.started') { assert.equal(open, false, `a turn started over an open one (${where(index)})`); open = true }
    else if (marker === 'turn.completed') { assert.equal(open, true, `a turn completed twice (${where(index)})`); open = false }
    else open = false
    index += 1
  }
}
