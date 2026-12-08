import { useEffect, useRef } from 'react'
import type { DiffLine } from './diff'
import { languageFromPath } from './highlight'
import { uuidv4 } from './uuid'

/**
 * Lines of code the user points the agent at, from the editor or a diff, each with an optional
 * comment. A citation alone says "look here"; with comments, several make a review sent as one
 * message. They travel as text: every CLI reads it, and the code is quoted as the user saw it,
 * since the agent's copy of the file may have moved on.
 */
export interface CodeCitation {
  id: string
  /** Workspace path, as the explorer and thread links name it. */
  path: string
  start: number
  end: number
  /** Quoted lines. From a diff they keep their `+`/`-` markers and the fence says `diff`. */
  code: string
  fromDiff: boolean
  /** Set when every quoted line is a removed one: the numbers then refer to the file before. */
  removedOnly?: boolean
  comment: string
}

/** Quoted lines beyond this are cut: the reference still lets the agent read the rest. */
const MAX_QUOTED_LINES = 80

export function newCitation(fields: Omit<CodeCitation, 'id' | 'comment'>): CodeCitation {
  return { ...fields, id: uuidv4(), comment: '' }
}

/** `path:42` or `path:42-60`, the form thread links and agents already use. */
export function citationRef(citation: Pick<CodeCitation, 'path' | 'start' | 'end'>): string {
  return citation.end > citation.start ? `${citation.path}:${citation.start}-${citation.end}` : `${citation.path}:${citation.start}`
}

export function diffMarker(line: DiffLine): string {
  return line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '
}

/**
 * Picked diff rows as a citation. Numbers follow the new file, what the agent now has on disk;
 * only a pick made entirely of removed lines falls back to the old numbers, and says so.
 */
export function citationOf(path: string, lines: DiffLine[]): CodeCitation {
  const rows = lines.filter((line) => line.kind !== 'meta')
  const after = rows.map((line) => line.after).filter((value) => value !== null)
  const numbers = after.length > 0 ? after : rows.map((line) => line.before).filter((value) => value !== null)
  return newCitation({
    path,
    start: Math.min(...numbers),
    end: Math.max(...numbers),
    code: rows.map((line) => diffMarker(line) + line.text).join('\n'),
    fromDiff: true,
    removedOnly: after.length === 0,
  })
}

/**
 * Citations as Markdown appended to the message. The reference sits inside a sentence, never alone
 * on its line: alone, the thread would also render it as an excerpt of the current file, next to
 * the quote of what the user actually saw.
 */
export function formatCitations(citations: CodeCitation[], label: { on: (ref: string) => string; before: string }): string {
  return citations.map((citation) => {
    const lines = citation.code.replace(/\n$/, '').split('\n')
    const quoted = lines.length > MAX_QUOTED_LINES ? [...lines.slice(0, MAX_QUOTED_LINES), '…'] : lines
    const body = quoted.join('\n')
    const fence = body.includes('```') ? '~~~' : '```'
    const language = citation.fromDiff ? 'diff' : languageFromPath(citation.path)
    const heading = label.on(`\`${citationRef(citation)}\``) + (citation.removedOnly ? ` ${label.before}` : '')
    const comment = citation.comment.trim()
    return [heading + (comment ? ` ${comment}` : ''), `${fence}${language}`, body, fence].join('\n')
  }).join('\n\n')
}

/**
 * Citations sent from the panel to the open conversation's composer. Events rather than state, like
 * `composer-ref`: the composer owns its draft, and citing the same lines twice adds twice.
 */
type Listener = (citation: CodeCitation) => void
const listeners = new Set<Listener>()

export function citeInComposer(citation: CodeCitation): void {
  for (const listener of listeners) listener(citation)
}

export function useComposerCitations(onCite: Listener): void {
  const latest = useRef(onCite)
  latest.current = onCite
  useEffect(() => {
    const listener: Listener = (citation) => latest.current(citation)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
}
