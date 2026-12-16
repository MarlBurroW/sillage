import type { SideExchange } from '@sillage/protocol'

/**
 * Text of a side question for CLIs whose call takes one prompt string.
 *
 * Claude and Grok wrap the question themselves (« This is a side question… no tools »); Codex's
 * `thread/sample` and OpenCode's `generate` append it raw to the session's context, tools
 * included (probed on 0.177.3 and 2.5.1), and a model that calls a tool there answers nothing.
 * `framed` adds that instruction for them. No CLI but Claude takes earlier side exchanges, and
 * Grok's `btw_history.jsonl` is a log the next question does not read (probed on 1.0.106): a
 * follow-up carries them in its text.
 */
export function sideQuestionPrompt(question: string, history: SideExchange[], framed: boolean): string {
  const earlier = history.length
    ? `Earlier side exchanges, oldest first:\n${history.map((entry) => `Q: ${entry.question}\nA: ${entry.answer}`).join('\n\n')}\n\n`
    : ''
  if (!framed) return earlier ? `${earlier}Question: ${question}` : question
  return [
    '<side_question>',
    'The user asks a side question about this session. Answer it directly, in a single reply, from what the conversation holds so far. Do not call any tool and do not promise to act: the work goes on separately and will never see this exchange.',
    '',
    `${earlier}Question: ${question}`,
    '</side_question>',
  ].join('\n')
}

