import { parseElicitationFields } from '@sillage/protocol'
import { askUserQuestions } from '../../copilot/questions.js'
import type { PendingInteractions } from '../../interactions.js'
import type { ElicitationAnswer } from '../../types.js'
import { fields, text } from '../content.js'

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
