import type { GitChangeKind } from '@sillage/protocol'
import type { MessageKey } from '../../../lib/i18n'

/**
 * Change-kind letters and colors match explorer status: orange M means the same here. Letters
 * supplement hues for users who cannot distinguish similar colors.
 */
export const CHANGE_KINDS: Record<GitChangeKind, { letter: string; tone: string; label: MessageKey }> = {
  modified: { letter: 'M', tone: 'text-caution', label: 'git.kind.modified' },
  added: { letter: 'A', tone: 'text-positive', label: 'git.kind.added' },
  deleted: { letter: 'D', tone: 'text-critical', label: 'git.kind.deleted' },
  renamed: { letter: 'R', tone: 'text-accent', label: 'git.kind.renamed' },
  copied: { letter: 'C', tone: 'text-accent', label: 'git.kind.copied' },
  typechange: { letter: 'T', tone: 'text-caution', label: 'git.kind.typechange' },
  untracked: { letter: '?', tone: 'text-positive', label: 'git.kind.untracked' },
  conflicted: { letter: '!', tone: 'text-critical', label: 'git.kind.conflicted' },
}

/** Separate directory and basename: emphasize the name while retaining subdued location. */
export function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf('/')
  return at === -1 ? { dir: '', name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) }
}

/** The names several of these paths share: two `index.ts` in one list, their name alone does not tell which is which. */
export function sharedNames(paths: readonly string[]): ReadonlySet<string> {
  const places = new Map<string, string>()
  const shared = new Set<string>()
  for (const path of paths) {
    const { name } = splitPath(path)
    if ((places.get(name) ?? path) !== path) shared.add(name)
    places.set(name, path)
  }
  return shared
}
