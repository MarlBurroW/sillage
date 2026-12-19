import { languageFromPath } from './highlight'
import { createPreference } from './preference'

/**
 * Editor display preferences. One value each rather than per-tab state: users open Markdown to
 * read or to edit, wrap long lines or not, an intent rarely changing between files. Remembered
 * and persisted to avoid switching again at every file. Outside React because other places set
 * them: agent-instruction shortcuts open rendered files regardless of the current mode.
 */

/** A file shown rendered (Markdown, SVG) or as its source text. */
export type DocumentView = 'preview' | 'source'

/** Extensions supporting preview. Exclude `mdx`, which is JSX rather than plain text. */
const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mkd'])

export function isMarkdownPath(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(languageFromPath(path))
}

export function isSvgPath(path: string): boolean {
  return languageFromPath(path) === 'svg'
}

const DOCUMENT_VIEWS: readonly DocumentView[] = ['preview', 'source']

/*
 * Each toggle is stored as set, the default included (`storeFallback`): a choice stands should the
 * default change.
 */

// Default to preview: Markdown opened from the explorer is usually documentation intended for reading.
export const markdownView = createPreference({ key: 'sillage.markdownView', values: DOCUMENT_VIEWS, fallback: 'preview', storeFallback: true })

// An SVG is first an image; its source is a toggle away.
export const svgView = createPreference({ key: 'sillage.svgView', values: DOCUMENT_VIEWS, fallback: 'preview', storeFallback: true })

// Wrapped by default, as before the toggle: panels are narrow and horizontal scrolling hides code.
export const editorWrap = createPreference({ key: 'sillage.editorWrap', values: ['on', 'off'], fallback: 'on', storeFallback: true })
