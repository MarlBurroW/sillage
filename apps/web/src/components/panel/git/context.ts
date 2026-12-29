import { createContext, useContext } from 'react'
import type { GitActionDto } from '@sillage/protocol'
import { ApiRequestError } from '../../../lib/api'
import { useTranslate } from '../../../lib/i18n'
import { usePhoneLayout } from '../../../lib/viewport'
import type { WorkspaceScope } from '../../../lib/workspace-scope'

/**
 * Git action feedback: failures, or what an act came to. Notices may
 * offer remedies like force-pushing or deleting unmerged branches, unlike raw errors requiring
 * users to rediscover actions and options.
 */
export interface GitNotice {
  tone: 'critical' | 'info' | 'positive'
  text: string
  /** Server error code for UI case recognition. */
  code?: string
  actions?: { label: string; run: () => void }[]
}

interface GitPaneContext {
  scope: WorkspaceScope
  notify: (notice: GitNotice | null) => void
  /** Absent when no editor is accessible. */
  openFile?: (path: string) => void
}

export const GitContext = createContext<GitPaneContext>({
  scope: '',
  notify: () => {},
})

export function useGitPane(): GitPaneContext {
  return useContext(GitContext)
}

/** What git answers when there was nothing to do. */
const NOTHING_DONE = /up[- ]to[- ]date|no local changes to save/i

/**
 * What an act that git accepted came to, in the app's words: git's own sentence, in English and for a
 * terminal, is for its failures. `idle` is for one that had nothing to do. A phone shows git's.
 */
export function useGitSaid() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  return (result: GitActionDto, done: string, { idle = done, phoneDone = t('git.notice.done') } = {}): GitNotice => {
    if (result.conflicts) return { tone: 'critical', text: t('git.notice.conflicts') }
    if (phone) return { tone: 'positive', text: result.summary ?? phoneDone }
    return { tone: 'positive', text: NOTHING_DONE.test(result.summary ?? '') ? idle : done }
  }
}

/** Critical notice produced by an action failure, including its code. */
export function failureNotice(error: unknown, fallback: string): GitNotice {
  if (error instanceof ApiRequestError) {
    return { tone: 'critical', text: error.message, code: error.code }
  }
  return { tone: 'critical', text: error instanceof Error ? error.message : fallback }
}
