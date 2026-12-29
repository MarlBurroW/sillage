/**
 * The first words of a Markdown text, on the line or two a card or a tooltip has for them. Its marks
 * say nothing there: read as they are, a list of tasks is a row of brackets. What the marks set apart
 * is told by the punctuation instead.
 */

/** Marks may take most of what is read: enough of the text to be sure of `max` characters of words. */
const READ_PER_CHARACTER = 10

const RULE = /^\s*(?:([-*_=])(?:\s*\1){2,}|\|?[\s:|-]*-{3,}[\s:|-]*)\s*$/
const FENCE = /^\s*(?:```|~~~)/
const HEADING = /^#{1,6}\s+/
const ITEM = /^(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/
/** Issues written on GitHub are full of them; `Array<string>` is not one. */
const HTML = /<\/?(?:a|b|br|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul|video)\b[^>]*>/gi
const ENDED = /[.,;:!?…]["»”')\]]*$/

/** Words between marks, and code as it is written: `snake_case` and `a * b` keep theirs. */
function words(line: string): string {
  return line.split(/(`+[^`]+`+)/).map((part, index) => index % 2 === 1 ? part.replace(/^`+ ?| ?`+$/g, '') : part
    .replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g, '$1')
    .replace(HTML, '')
    .replace(/<(https?:[^>\s]+)>/g, '$1')
    .replace(/\bcard:(?=\d)/g, '#')
    .replace(/(\*{1,3}|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}_])(_{1,3})(?=\S)(.*?\S)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/\\([\\`*_{}[\]()#+.!~|>-])/g, '$1')).join('')
}

export function markdownExcerpt(markdown: string, max: number): string {
  let text = ''
  let fenced = false
  let after: 'heading' | 'item' | 'text' | null = null
  const read = markdown.slice(0, max * READ_PER_CHARACTER).replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  for (const raw of read.split('\n')) {
    if (FENCE.test(raw)) { fenced = !fenced; continue }
    if (!fenced && RULE.test(raw)) continue
    const line = fenced ? raw.trim() : raw.replace(/^\s*(?:>\s?)*/, '').trim()
    const kind = !fenced && HEADING.test(line) ? 'heading' : !fenced && ITEM.test(line) ? 'item' : 'text'
    const said = (fenced ? line : words(line.replace(HEADING, '').replace(ITEM, '').replace(/^\||\|$/g, '').replace(/\s\|\s/g, ' '))).replace(/\s+/g, ' ').trim()
    if (!said) continue
    // A heading and an item end where their line does; a paragraph only goes on.
    const stop = !text || ENDED.test(text) ? '' : after === 'item' && kind === 'item' ? ',' : after === 'text' && kind === 'text' ? '' : '.'
    text = text ? `${text}${stop} ${said}` : said
    after = kind
    if (text.length > max) return `${text.slice(0, max).trimEnd()}…`
  }
  return text
}
