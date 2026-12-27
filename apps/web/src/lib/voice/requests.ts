import type { AgentQuestion } from '@sillage/protocol'
import type { ChatItem, PermissionItem, ToolItem } from '../chat-fold'
import { isPlainChoice } from '../permission-choices'
import { fields, text } from '../tool-payload'
import { toolSummary } from '../tool-presentation'
import type { Phrases } from './phrases'

/** What voice mode says of a request before the person answers it, line by line. */

/** Longest part of a command, an address or a plan read before a yes or no. */
const MAX_SUBJECT = 160

/** A change reads by its lines, on the screen. */
const isChange = (subject: unknown) => typeof subject === 'string' && subject.startsWith('diff --git ')

/** What it is about, cut where nobody would follow any more. `more`: the screen shows more than that. */
function about(subject: string, phrases: Phrases, more = false): string[] {
  const told = subject.slice(0, MAX_SUBJECT)
  return [told, more || told.length < subject.length ? phrases.cut : '']
}

/** Whether « yes » allows a call once. An agent with choices of its own may offer several such, none, or one that says more than yes. */
function offersOnce({ exact, suggestions }: PermissionItem): boolean {
  const [yes, ...others] = suggestions.filter(({ behavior, scope }) => behavior === 'allow' && scope === 'once')
  return !exact || (yes !== undefined && others.length === 0 && isPlainChoice(yes))
}

/** The last request that needs the screen: a form, a plan, an install, a secret, a choice that is more than yes or no. */
export function needsScreen(items: ChatItem[]): string | null {
  const item = items.findLast((entry) => {
    switch (entry.kind) {
      case 'plan':
      case 'elicitation':
      case 'mcp_install':
      case 'skill_install':
      case 'browser_signin':
      case 'git_access':
      case 'welcome_card':
      case 'feature_proposal':
        return entry.status === 'pending'
      case 'question':
        return entry.status === 'pending' && entry.questions.some((question) => question.secret)
      case 'permission':
        return entry.status === 'pending' && !offersOnce(entry)
      default:
        return false
    }
  })
  return item?.id ?? null
}

/**
 * Consent by voice needs to hear what it is for. A built-in CLI describes its call in a line that
 * replaces it; the line of an added agent (`exact`) only adds to it, and it says so when there is
 * nothing else.
 */
export function spokenPermission({ toolName, title, input, description, exact }: Pick<PermissionItem, 'toolName' | 'title' | 'input' | 'description' | 'exact'>, phrases: Phrases): string[] {
  const head = title ?? phrases.permission(toolName)
  const change = exact === true && isChange(input)
  const call = input === null ? phrases.unsaid : typeof input === 'string' ? input : text(fields(input), 'command')
  const words = !exact ? [description ?? toolSummary({ name: toolName, input } as ToolItem)?.text] : [change ? null : call, description]
  return [head, ...about(words.filter((said) => said && !head.includes(said)).join('\n'), phrases, change), phrases.yesNo]
}

export function spokenQuestion({ question, options }: Pick<AgentQuestion, 'question' | 'options'>): string[] {
  return [question, ...options.map((option, index) => `${index + 1}: ${option.label}.`)]
}
