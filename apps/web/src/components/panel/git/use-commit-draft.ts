import { useEffect, useState } from 'react'
import type { GitCommitResultDto, GitRepoStatusDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { failureNotice, useGitPane } from './context'

const DRAFT_PREFIX = 'sillage.git.commitDraft:'

/**
 * The commit being prepared. Drafts survive Git tab unmounting during file inspection, preserving
 * written paragraphs, and are scoped so worktrees never share messages. With unstaged changes and no
 * index, offer stage-all-and-commit for common simple cases rather than silently requiring index
 * knowledge.
 */
export function useCommitDraft(repo: GitRepoStatusDto, onCommitted?: () => void) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const draftKey = DRAFT_PREFIX + scope
  const [message, setMessage] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) ?? ''
    } catch {
      return ''
    }
  })
  const [amend, setAmend] = useState(false)
  const commit = useGitAction<
    { message: string; amend: boolean; stageAll: boolean },
    GitCommitResultDto
  >(scope, 'commit')

  useEffect(() => {
    try {
      if (message) sessionStorage.setItem(draftKey, message)
      else sessionStorage.removeItem(draftKey)
    } catch {
      /* Keep drafts in memory across tab use. */
    }
  }, [draftKey, message])

  const hasStaged = repo.staged.length > 0
  const canStageAll = repo.unstaged.length > 0
  // Unresolved conflicts block commits; explain before Git rejects them.
  const blocked = repo.conflicted.length > 0
  const ready =
    message.trim().length > 0 && !blocked && (hasStaged || canStageAll || amend) && !commit.isPending

  const submit = () => {
    if (!ready) return
    commit.mutate(
      { message, amend, stageAll: !hasStaged && canStageAll },
      {
        onSuccess: (result) => {
          setMessage('')
          setAmend(false)
          onCommitted?.()
          notify({ tone: 'positive', text: t('git.notice.committed', { hash: result.shortHash }) })
        },
        onError: (error) => notify(failureNotice(error, t('git.commit.failed'))),
      },
    )
  }

  /** Amending without a message starts with the latest commit message for optional editing. */
  const toggleAmend = () => {
    const next = !amend
    setAmend(next)
    if (next && message.trim() === '' && repo.head) {
      setMessage([repo.head.subject, repo.head.body].filter(Boolean).join('\n\n'))
    }
  }

  return {
    message, setMessage, amend, toggleAmend, submit, ready, hasStaged,
    pending: commit.isPending,
    /** Nothing was chosen: the commit takes every change. */
    takesAll: !amend && !hasStaged && canStageAll,
  }
}
