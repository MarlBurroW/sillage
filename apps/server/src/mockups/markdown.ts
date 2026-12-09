import { isMockupPath } from '@sillage/protocol'

/**
 * Markdown images naming an HTML file, which the thread shows live. Found with a pattern rather
 * than a Markdown parser, so an example inside a code block matches too: freezing a file nobody
 * displays is harmless, and an export naming that example instead of quoting it nearly so.
 */
const IMAGE = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))[^)\n]*\)/g
/** A remote page is not a mockup: the thread leaves it as it is. */
const REMOTE = /^(?:[a-z][a-z\d+.-]+:|\/\/)/i

function mockupPath(target: string): string | null {
  let path = target
  try {
    // As the web app decodes it, so both name the same copy.
    path = decodeURI(target)
  } catch {
    // Not percent-encoded: the target as written.
  }
  return isMockupPath(path) && !REMOTE.test(path) ? path : null
}

export function mockupTargets(text: string): string[] {
  const found = new Set<string>()
  for (const [, , bracketed, bare] of text.matchAll(IMAGE)) {
    const path = mockupPath(bracketed ?? bare ?? '')
    if (path) found.add(path)
  }
  return [...found]
}

export function replaceMockups(text: string, replacement: (label: string) => string): string {
  return text.replace(IMAGE, (whole, label: string, bracketed?: string, bare?: string) =>
    mockupPath(bracketed ?? bare ?? '') ? replacement(label.trim()) : whole)
}
