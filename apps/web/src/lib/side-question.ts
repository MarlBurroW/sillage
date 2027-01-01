import { SIDE_QUESTION_LIMITS, type SideExchange } from '@sillage/protocol'

/** Bound only the next request. The panel and the quote action keep the original answers. */
export function sideQuestionHistory(exchanges: readonly { question: string; answer: string | null }[]): SideExchange[] {
  const history: SideExchange[] = []
  const { exchanges: limit, answer: max } = SIDE_QUESTION_LIMITS
  for (let i = exchanges.length - 1; i >= 0 && history.length < limit; i--) {
    const { question, answer } = exchanges[i]!
    if (!answer) continue
    // Keep the conclusion, too. Never split the surrogate pair of an emoji at the cut.
    const short = answer.length <= max ? answer
      : answer.slice(0, max / 2 - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' + answer.slice(-max / 2).replace(/^[\uDC00-\uDFFF]/, '')
    history.push({ question, answer: short })
  }
  return history.reverse()
}
