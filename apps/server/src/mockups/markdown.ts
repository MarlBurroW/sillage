import MarkdownIt from 'markdown-it'
import { isMockupPath, isViewableImage, pathTarget } from '@sillage/protocol'

const markdown = new MarkdownIt({ html: false })
const validateLink = markdown.validateLink
markdown.validateLink = url => /^file:/i.test(url.trim()) || validateLink(url)

/** Use real Markdown tokens: reference links count, examples in code must never cause a copy. */
export function messageFileTargets(text: string): string[] {
  if (!text.includes('![')) return []
  const found = new Set<string>()
  for (const token of markdown.parse(text, {})) {
    for (const child of token.children ?? []) {
      if (child.type !== 'image') continue
      const path = pathTarget(child.attrGet('src'))
      if (path && (isMockupPath(path) || isViewableImage(path))) found.add(path)
    }
  }
  return [...found]
}

// Export redaction replaces the original markup, including examples inside code blocks.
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

export function replaceMockups(text: string, replacement: (label: string) => string): string {
  return text.replace(IMAGE, (whole, label: string, bracketed?: string, bare?: string) =>
    mockupPath(bracketed ?? bare ?? '') ? replacement(label.trim()) : whole)
}
