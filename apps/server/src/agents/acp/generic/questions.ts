import type { PermissionOption } from '@agentclientprotocol/sdk'
import { parseElicitationFields, type AgentQuestion, type PermissionOption as PermissionChoice } from '@sillage/protocol'
import { askUserQuestions, type Choice } from '../../copilot/questions.js'
import type { PendingInteractions } from '../../interactions.js'
import type { ElicitationAnswer } from '../../types.js'
import { fields, list, text } from '../content.js'
import { legible } from './tools.js'

/** Only what a browser opens as a page. */
const WEB_ADDRESS = /^https?:\/\//i

/**
 * A question made from Copilot's form, with what other agents say in theirs: qwen asks in the
 * description of the `field`, under a message that never changes; kimi gives the question as its title
 * too. A free answer is Copilot's own: these agents check what comes back against their choices.
 */
function complete(question: AgentQuestion, field: Record<string, unknown>): AgentQuestion {
  const asked = text(field.description)
  return {
    ...question,
    header: question.header === question.question ? '' : question.header,
    question: asked && !question.question.includes(asked) ? `${question.question}\n\n${asked}` : question.question,
    allowOther: false,
  }
}

/** The choices of a `field`, each with its own description, as kimi gives, and told apart by their values when two have one title. */
function choicesOf(choices: Choice[], field: Record<string, unknown>): Choice[] {
  const described = [field, fields(field.items)].flatMap(({ oneOf, anyOf }) => list(oneOf ?? anyOf))
  return choices.map(({ value, label }) => ({
    value,
    label: choices.filter((choice) => choice.label === label).length > 1 ? `${label} (${value})` : label,
    description: text(described.find((entry) => entry.const === value)?.description) ?? '',
  }))
}

/**
 * What the agent asks the person (`elicitation/create`): a question when every field is a choice, a
 * form otherwise, or a link, which only a click opens. `unattended`: nobody is there to open one.
 */
export function elicit(interactions: PendingInteractions, asked: Record<string, unknown>, { agent, unattended }: { agent: string; unattended: boolean }): Promise<unknown> {
  const message = text(asked.message) ?? ''
  const card = { serverName: agent, message, title: null }
  return new Promise((resolve) => {
    const answered = (answer: ElicitationAnswer | null) => resolve(!answer ? { action: 'cancel' }
      : answer.action === 'accept' && asked.mode === 'form' ? { action: 'accept', content: answer.content } : { action: answer.action })
    if (asked.mode === 'url') {
      const url = text(asked.url)
      if (unattended || !url || !WEB_ADDRESS.test(url)) resolve({ action: 'decline' })
      else interactions.requestElicitation({ ...card, mode: 'url', url, fields: [] }, answered)
      return
    }
    if (asked.mode !== 'form') { resolve({ action: 'decline' }); return }
    const choices = askUserQuestions(message, asked.requestedSchema, choicesOf)
    if (!choices) {
      interactions.requestElicitation({ ...card, mode: 'form', url: null, fields: parseElicitationFields(asked.requestedSchema) }, answered)
      return
    }
    const properties = fields(fields(asked.requestedSchema).properties)
    interactions.requestQuestion(choices.questions.map((question) => complete(question, fields(properties[question.id]))), (answer) => {
      resolve(answer?.status === 'answered' ? { action: 'accept', content: choices.content(answer.answers) } : { action: 'cancel' })
    })
  })
}

/** How a lasting choice says that it ends with the session, and nothing else: "Approve for this session". Past a colon comes what it is about. */
const FOR_THE_SESSION = /^(?:always )?(?:allow|approve|yes,?)(?: always)? (?:\((?:for )?|(?:for|during) )(?:the rest of )?(?:this|the current|the) (?:session|chat|conversation)\)?(?:$|:)/i

/** On one line: a name that breaks its own could pass for several choices where they are listed. */
const oneLine = (said: string) => legible(said.replaceAll(/\s+/g, ' ').trim())

/**
 * The agent's own `options`, as the choices of a permission card. ACP's `always` tells neither how
 * long nor how widely the agent keeps a choice: only its words do, when it finds some.
 */
export function ownChoices(options: PermissionOption[]): PermissionChoice[] {
  const names = options.map(({ name }) => oneLine(name))
  return options.map(({ optionId, kind }, index) => {
    const name = names[index]!
    return {
      id: optionId,
      label: name === '' || names.filter((other) => other === name).length > 1 ? oneLine(`${name} (${optionId})`) : name,
      scope: !kind.endsWith('always') ? 'once' : FOR_THE_SESSION.test(name) ? 'session' : 'always',
      behavior: kind.startsWith('allow') ? 'allow' : 'deny',
    }
  })
}
