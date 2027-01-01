import {
  agentKindSchema, machineAttachmentSchema, machineCursor, machinePinsSchema, machineRevision, machineSelectionSchema,
  machineSubmission, type AgentKind, type MachineAttachment, type MachineSelection,
} from '@sillage/protocol'
import { entityLabel, type EntitySpan } from './composer-references'
import type { OutgoingMessage } from './outbox'
import { persistedMap } from './persisted-map'
import type { RemoteLocation } from './remote-path'

export type Selection = Pick<MachineSelection, 'config' | 'revision'> & { account?: string | null }
export type Destination = { worktreeId: string | null; topicId: string | null }
export interface Draft extends Destination {
  attachments?: MachineAttachment[]
  mentions?: string[]
  text: string
  spans?: EntitySpan[]
  agent: AgentKind | null
  clientMessageId: string
  selections?: Partial<Record<AgentKind, Selection>>
  submitted?: boolean
}

export type Delivery = OutgoingMessage & {
  attachments: MachineAttachment[]
  revision?: string
  turn?: number
}

// An independent draft per tab. Only what the author wrote, chose or uploaded:
// neither the conversation nor file bytes, machine credentials or CLI credentials.
// Upload references can only be used with the same grant and destination.
const lifetime = { tab: true, maxAge: 24 * 60 * 60_000, maxEntries: 48 }
const id = machinePinsSchema.element.nullable()
const choice = machineSelectionSchema.pick({ config: true, revision: true })

function files(value: unknown) {
  return Array.isArray(value) ? value.map(file => machineAttachmentSchema.parse(file)) : []
}

function paths(value: unknown): string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : []
}

function sessionSpans(text: string, value: unknown): EntitySpan[] {
  const valid: EntitySpan[] = []
  if (!Array.isArray(value)) return valid
  for (const span of value as Partial<EntitySpan>[]) {
    if (span?.entity?.kind !== 'session') continue
    const { start, end, entity } = span
    if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end <= start || end > text.length ||
      !Number.isInteger(start) || !Number.isInteger(end) || typeof entity.title !== 'string' || entity.title.length > 512 ||
      !machinePinsSchema.element.safeParse(entity.id).success || text.slice(start, end) !== entityLabel(entity)) continue
    valid.push({ start, end, entity: { kind: 'session', id: entity.id, title: entity.title } })
  }
  return valid
}

export function restoredDraft(value: unknown): Draft | null {
  const draft = value as Partial<Draft> | null
  if (typeof draft?.text !== 'string') return null
  const selections: Draft['selections'] = {}
  for (const [agent, item] of Object.entries(draft.selections ?? {})) {
    if (!item) continue
    const selected = choice.parse(item)
    if (agent !== selected.config.agent) return null
    selections[selected.config.agent] = { ...selected, account: id.optional().parse(item.account) }
  }
  return {
    text: draft.text, spans: sessionSpans(draft.text, draft.spans), agent: agentKindSchema.nullable().parse(draft.agent),
    worktreeId: id.parse(draft.worktreeId), topicId: id.parse(draft.topicId), selections,
    clientMessageId: machineSubmission.clientMessageId.parse(draft.clientMessageId),
    mentions: paths(draft.mentions), attachments: files(draft.attachments), submitted: draft.submitted === true,
  }
}

export const machineDrafts = persistedMap<Draft>('machine-drafts', { ...lifetime, validate: restoredDraft })

/** A restored row never sends by itself. Rebuild requests at the point of retry,
 * binding them to the currently authorized link, session and original turn. */
export function restoredDeliveries(value: unknown): Delivery[] | null {
  if (!Array.isArray(value)) return null
  const rows: Delivery[] = []
  for (const row of value as Partial<Delivery>[]) {
    if (row?.state === 'sent') continue
    if (typeof row?.text !== 'string' || (row.kind !== 'send' && row.kind !== 'steer')) continue
    if (row.place !== 'queue' && row.place !== 'thread') continue
    if (row.kind === 'steer' && !row.revision) continue
    rows.push({
      id: machineSubmission.clientMessageId.parse(row.id), text: row.text, kind: row.kind, place: row.place,
      at: machineCursor.parse(row.at), after: machineCursor.parse(row.after), state: 'failed',
      revision: machineRevision.optional().parse(row.revision), turn: row.kind === 'steer' ? machineCursor.parse(row.turn) : undefined,
      attachments: files(row.attachments), linked: true, mentions: paths(row.mentions), skills: [],
    })
  }
  return rows.length ? rows : null
}

export const machineDeliveries = persistedMap<Delivery[]>('machine-deliveries', { ...lifetime, validate: restoredDeliveries })

export const writingKey = ({ linkId, projectId, sessionId }: RemoteLocation) =>
  linkId + '/' + (projectId ?? '') + '/' + (sessionId ?? '')

export function forgetMachineWriting(linkId: string, keepProjects?: Set<string>) {
  for (const map of [machineDrafts, machineDeliveries]) {
    for (const key of map.keys()) if (key.startsWith(linkId + '/') && !keepProjects?.has(key.split('/')[1]!)) map.delete(key)
  }
}
