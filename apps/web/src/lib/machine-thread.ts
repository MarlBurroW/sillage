import type { MachinePage, MachineReply } from '@sillage/protocol'

export type Timeline = MachineReply<'timeline'>

/** Positions, unlike CLI IDs, survive both paging and late changes to an old tool.
 * A history response may have overtaken the live stream. Only prepend unseen rows
 * and never use its cursor, permissions, queue or turn to drive the composer. */
export function mergeMachinePage(previous: MachinePage, page: MachinePage, older = false): MachinePage {
  if (!older && (!page.delta || page.cursor < previous.cursor)) return page
  const rows = new Map(previous.items.map(item => [item.position, item]))
  if (!older) for (const position of page.removed) rows.delete(position)
  for (const item of page.items) {
    if (!older || (!rows.has(item.position) && previous.before !== null && item.position < previous.before)) {
      rows.set(item.position, item)
    }
  }
  return {
    ...(older ? previous : page), delta: false, removed: [],
    before: older ? page.before : previous.before,
    items: [...rows.values()].sort((a, b) => a.position - b.position),
  }
}
