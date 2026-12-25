import type { PermissionOption, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { parseElicitationFields } from '@sillage/protocol'
import { askUserQuestions } from '../../copilot/questions.js'
import type { PendingInteractions } from '../../interactions.js'
import type { ElicitationAnswer } from '../../types.js'
import { fields, text } from '../content.js'
import { legible } from './tools.js'

/** Only what a browser opens as a page. */
const WEB_ADDRESS = /^https?:\/\//i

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
    const choices = askUserQuestions(message, fields(asked.requestedSchema))
    if (!choices) {
      interactions.requestElicitation({ ...card, mode: 'form', url: null, fields: parseElicitationFields(asked.requestedSchema) }, answered)
      return
    }
    // A free answer is Copilot's own: here, the agent checks what comes back against its choices.
    interactions.requestQuestion(choices.questions.map((question) => ({ ...question, allowOther: false })), (answer) => {
      resolve(answer?.status === 'answered' ? { action: 'accept', content: choices.content(answer.answers) } : { action: 'cancel' })
    })
  })
}

/**
 * A permission as a question, among the agent's own `options`: with two of a kind (kimi's review of
 * a plan offers each approach as an "allow once"), the buttons of a permission card would choose for
 * the person.
 */
export function choosePermission(interactions: PendingInteractions, options: PermissionOption[], asked: { question: string; subject: string | null }): Promise<RequestPermissionResponse> {
  const labels = new Map(options.map(({ optionId, name }) => {
    const alike = options.filter((option) => option.name === name).length > 1
    return [legible(alike ? `${name} (${optionId})` : name), optionId]
  }))
  return new Promise((resolve) => {
    interactions.requestQuestion([{
      id: 'option', header: '', ...asked, multiSelect: false, allowOther: false, secret: false,
      options: [...labels.keys()].map((label) => ({ label, description: '', preview: null })),
    }], (answer) => {
      const optionId = labels.get(answer?.answers.option?.[0] ?? '')
      resolve({ outcome: optionId === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } })
    })
  })
}
