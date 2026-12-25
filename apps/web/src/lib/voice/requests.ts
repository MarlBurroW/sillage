import type { AgentQuestion } from '@sillage/protocol'
import type { PermissionItem, ToolItem } from '../chat-fold'
import { fields, text } from '../tool-payload'
import { toolSummary } from '../tool-presentation'
import type { Phrases } from './phrases'

/** What voice mode says of a request before the person answers it, line by line. */

/** Longest part of a command, an address or a plan read before an answer. */
const MAX_SUBJECT = 160

/** A change reads by its lines, on the screen. */
const isChange = (subject: unknown) => typeof subject === 'string' && subject.startsWith('diff --git ')

/** What it is about, cut where nobody would follow any more. `more`: the screen shows more than that. */
function about(subject: string, phrases: Phrases, more = false): string[] {
  const told = subject.slice(0, MAX_SUBJECT)
  return [told, more || told.length < subject.length ? phrases.cut : '']
}

/**
 * Consent by voice needs to hear what it is for. A built-in CLI describes its call in a line that
 * replaces it; the line of an `added` agent only adds to it, and it says so when there is nothing else.
 */
export function spokenPermission({ toolName, title, input, description }: Pick<PermissionItem, 'toolName' | 'title' | 'input' | 'description'>, added: boolean, phrases: Phrases): string[] {
  const head = title ?? phrases.permission(toolName)
  const change = added && isChange(input)
  const call = input === null ? phrases.unsaid : typeof input === 'string' ? input : text(fields(input), 'command')
  const words = !added ? [description ?? toolSummary({ name: toolName, input } as ToolItem)?.text] : [change ? null : call, description]
  return [head, ...about(words.filter((said) => said && !head.includes(said)).join('\n'), phrases, change), phrases.yesNo]
}

export function spokenQuestion({ question, subject, options }: Pick<AgentQuestion, 'question' | 'subject' | 'options'>, phrases: Phrases): string[] {
  return [
    question,
    ...(subject === undefined ? [] : isChange(subject) ? [phrases.cut] : about(subject ?? phrases.unsaid, phrases)),
    ...options.map((option, index) => `${index + 1}: ${option.label}.`),
  ]
}
