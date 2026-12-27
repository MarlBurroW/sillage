import type { Signal, SignalKind } from './signals'

/**
 * What the phone's session line says and holds. One state in words, since two would push the branch
 * out; the rest as figures, and all of it in the sheet the line opens.
 */

/**
 * From what most needs the person to what least does. Not the order of `buildSignals`, which reads
 * from common to severe: a row that shows everything, where this one chooses.
 */
const FIRST: SignalKind[] = [
  'error', 'offline', 'awaiting', 'running', 'interrupted', 'subagents', 'background', 'loop', 'queued', 'pending',
]

/** Beyond, the figures would take the branch's place. */
const MAX_FIGURES = 2

export function lineState(signals: readonly Signal[]): { lead: Signal | null; figures: Signal[] } {
  const ranked = [...signals].sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind))
  const [lead = null, ...rest] = ranked
  return { lead, figures: rest.filter((signal) => signal.count !== undefined).slice(0, MAX_FIGURES) }
}

/** What the state, a branch one can still tell from another and the gauge need, in ems of the line. */
const STATE_EMS = 19.2
/** A tool's target, as wide as its neighbours allow: phone-conversation.css. */
const LINE_TOOL_PX = 38

/**
 * How many pinned tools stand beside « ⋯ ». From the width alone, never from what the line happens
 * to say: a tool that came and went with the state would not be where the thumb learnt it.
 */
export function toolsThatFit(width: number, fontSize: number): number {
  return Math.max(0, Math.floor((width - STATE_EMS * fontSize) / LINE_TOOL_PX) - 1)
}
