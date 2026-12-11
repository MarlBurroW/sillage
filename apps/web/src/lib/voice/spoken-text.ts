import type { Phrases } from './phrases'

/**
 * Turns an agent's reply, as it streams, into passages a speech synthesizer can read. The agent is
 * asked for plain spoken sentences (`voice/voice-note.ts` on the server); this catches the rest:
 * markup, paths, hashes, code and tables, which read aloud as noise.
 */

/** Names for the references Sillage turns into links, in the language spoken. */
export type SpokenWords = Pick<Phrases, 'session' | 'card'>

/** Long enough for the voice to find its tone, short enough for the next passage to be ready. */
const MIN_PASSAGE = 60
/** The first passage goes out as soon as it makes sense alone: it is the delay people hear. */
const MIN_FIRST = 12
/** What the screen shows of a passage being read is not much longer. */
export const MAX_PASSAGE = 280

/**
 * Passages of `markdown` ready to be read, in order. While the reply streams (`complete` false),
 * whatever may still change is held back, so each call returns the previous list, possibly longer:
 * the caller only remembers how many it has read.
 */
export function spokenPassages(markdown: string, complete: boolean, words: SpokenWords): string[] {
  const passages: string[] = []
  let held = ''
  const push = (sentence: string) => {
    held = held ? `${held} ${sentence}` : sentence
    if (held.length < (passages.length === 0 ? MIN_FIRST : MIN_PASSAGE)) return
    passages.push(...fold(held))
    held = ''
  }

  let fenced = false
  const lines = markdown.split('\n')
  for (const [index, line] of lines.entries()) {
    const last = index === lines.length - 1
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    // A line starting with a pipe is a table's; a backtick may be opening a fence.
    if (fenced || /^\s*\|/.test(line) || (last && !complete && /^\s*`{1,2}$/.test(line))) continue
    const open = last && !complete
    for (const sentence of sentences(speakable(line, words), open)) push(sentence)
  }
  if (complete && held) passages.push(...fold(held))
  return passages
}

/** One line without its markup. */
export function speakable(line: string, words: SpokenWords): string {
  if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return ''
  const text = line
    .replace(/^\s*(?:>\s*)*/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((?:<[^>]*>|[^)]*)\)/g, '$1')
    .replace(/<?https?:\/\/(?:www\.)?([^\s/>)]+)[^\s>)]*>?/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\bsession:[0-9a-f-]{36}\b/g, words.session)
    .replace(/\bcard:(\d+)\b/g, `${words.card} $1`)
    .replace(/`+([^`]+)`+/g, (_, code: string) => spokenCode(code))
    .replace(/(?:[\w@~.-]*\/)+[\w@.-]+(?::\d+(?:-\d+)?)?/g, spokenPath)
    .replace(HASH, '')
    .replace(/(\*{1,3}|~~|`)/g, '')
    .replace(/(^|\s)_+|_+(?=\s|$|[.,;:!?])/g, '$1')
    .replace(/_/g, ' ')
    .replace(/\s*(?:→|⇒|=>|->)\s*/g, ', ')
    .replace(/#(?=\d)/g, '')
    .replace(/[[\]{}<>|\\]/g, ' ')
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}️‍✓✗✔✘•]/gu, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ (?=[,.](?:\s|$))/g, '')
    .trim()
  return /[\p{L}\p{N}]/u.test(text) ? text : ''
}

/** A commit or content hash: hexadecimal, long, and mixing digits with letters. */
const HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/g

function spokenCode(code: string): string {
  const text = code.trim().replace(HASH, '')
  return (/\//.test(text) && !/\s/.test(text) ? spokenPath(text) : text).replace(/\(\)/g, '')
}

/** `apps/web/src/Composer.tsx:42` is « Composer.tsx »; « 24/7 » and « et/ou » stay as written. */
function spokenPath(path: string): string {
  const bare = path.replace(/:\d+(?:-\d+)?$/, '')
  const parts = bare.split('/').filter(Boolean)
  const looksLikePath = parts.length > 2 || /^[~.@/]/.test(bare) || /\.[a-z]\w{0,5}$/i.test(bare)
  return looksLikePath ? parts.at(-1) ?? '' : path
}

/** Periods that end no sentence. */
const ABBREVIATION = /(?:^|[\s(])(?:M|MM|Mr|Mrs|Dr|St|cf|ex|vs|p|e\.g|i\.e|[A-Z])\.$/

/** Splits a line at its sentence ends. An open line's last sentence may still grow: it is left out. */
function sentences(line: string, open: boolean): string[] {
  if (!line) return []
  const found: string[] = []
  let start = 0
  for (const match of line.matchAll(/[.!?…]+["»”’')\]]*(?=\s)/g)) {
    const end = match.index + match[0].length
    const next = line.slice(end).trimStart()[0]
    // « etc. et » goes on; nothing after yet says nothing either way.
    if (next === undefined ? open : /\p{Ll}/u.test(next)) continue
    const sentence = line.slice(start, end)
    if (ABBREVIATION.test(sentence)) continue
    found.push(sentence.trim())
    start = end
  }
  const rest = line.slice(start).trim()
  if (rest && !open) found.push(/[.!?…:;,]["»”’')\]]*$/.test(rest) ? rest : `${rest}.`)
  return found
}

/** Cuts what is too long for one request, at a pause when there is one. */
function fold(text: string): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > MAX_PASSAGE) {
    const head = rest.slice(0, MAX_PASSAGE)
    const pause = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(', '))
    const at = pause > MIN_PASSAGE ? pause + 1 : Math.max(head.lastIndexOf(' '), MIN_PASSAGE)
    parts.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) parts.push(rest)
  return parts
}
