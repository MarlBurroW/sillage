import type { ConversationDto, SessionDoing } from '@sillage/protocol'
import type { ToolItem } from './chat-fold'
import { useLiveDoing, useLiveMetrics, useLiveStatus } from './conversation-status'
import { translate, useTranslate } from './i18n'
import { toolLabel, toolSummary } from './tool-presentation'

/** What a session is at, in a few words, and since when; null once it is at rest. */
export interface Doing { text: string; since: number; asks: boolean }

/**
 * For the lists, which have no journal to read: what it asked, or the call under way, or that it
 * thinks. The words follow the thread's own names for its tools.
 */
export function useSessionDoing(conversation: ConversationDto): Doing | null {
  useTranslate()
  const status = useLiveStatus(conversation.id) ?? conversation.status
  const metrics = useLiveMetrics(conversation.id) ?? conversation.metrics
  const doing = useLiveDoing(conversation.id)
  if (status !== 'running' && status !== 'awaiting_input') return null
  const asks = status === 'awaiting_input'
  const changedAt = metrics.statusChangedAt ?? conversation.updatedAt
  if (doing && (doing.kind === 'asks') === asks) return { text: doingText(doing), since: doing.since, asks }
  return { text: translate(asks ? 'signal.awaiting' : 'sessionDoing.thinking'), since: changedAt, asks }
}

const EDITS = new Set(['Edit', 'Write', 'ApplyPatch', 'NotebookEdit'])

export function doingText(doing: SessionDoing): string {
  if (doing.kind === 'asks') {
    if (doing.what !== 'permission') return translate(`sessionDoing.asks.${doing.what}`)
    const { toolName = '' } = doing
    return toolName === 'Bash' ? translate('sessionDoing.asks.command')
      : EDITS.has(toolName) ? translate('sessionDoing.asks.edit')
        : translate('sessionDoing.asks.tool', { tool: toolLabel(toolName) })
  }
  const { name, input, title, presentation } = doing
  // A command says itself; what someone wrote about it is longer than the line.
  if (name === 'Bash' && typeof input.command === 'string') return input.command
  const said = toolSummary({ name, input, title, presentation } as ToolItem)
  const label = toolLabel(name, presentation)
  if (!said) return label
  // Of a file, its name: the folders before it would be all one reads.
  const subject = said.mono ? said.text.replace(/^(?:~|\.{0,2})\/(?:[^/\s]+\/)*(?=[^/\s]+$)|^(?:[\w@.-]+\/)+(?=[\w@.-]+$)/, '') : said.text
  return said.mono ? `${label} ${subject}` : subject
}
