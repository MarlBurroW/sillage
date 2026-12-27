import { GitCommitHorizontal, Loader } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type { GitRepoStatusDto } from '@sillage/protocol'
import { useTranslate } from '../../../lib/i18n'
import { usePhoneLayout } from '../../../lib/viewport'
import { Button } from '../../ui'
import { useCommitDraft } from './use-commit-draft'

/** Commit message and button beneath changes. */
export function CommitForm({ repo }: { repo: GitRepoStatusDto }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { message, setMessage, amend, toggleAmend, submit, ready, hasStaged, takesAll, pending } = useCommitDraft(repo)

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      submit()
    }
  }

  const label = amend
    ? t('git.commit.submitAmend')
    : takesAll
      ? t('git.commit.submitAll')
      : t('git.commit.submit')

  return (
    <form
      // On a phone, docked under the changes for as long as they are in view: one line that grows,
      // at rest above the edge of the screen, then above the keyboard.
      className="flex flex-col gap-2 border-b border-line/60 p-2 phone:sticky phone:bottom-0 phone:z-10 phone:border-t phone:bg-surface"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <textarea
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        onKeyDown={onKeyDown}
        rows={3}
        aria-label={t('git.commit.message')}
        // The field takes the height of its hint: on a phone, one line.
        placeholder={t(phone ? 'git.commit.message' : 'git.commit.placeholder')}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        className="max-h-60 min-h-16 w-full resize-y overscroll-contain phone:field-sizing-content phone:max-h-[clamp(2.75rem,calc(var(--sg-app-height,100dvh)-16rem),6.5rem)] phone:min-h-11 phone:resize-none rounded-md border border-line bg-sunken px-2.5 py-2 text-[0.8125rem] leading-relaxed text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className="flex items-center gap-1.5 text-xs text-ink-soft pointer-coarse:min-h-11">
          <input
            type="checkbox"
            checked={amend}
            onChange={toggleAmend}
            // Repositories without commits have nothing to amend.
            disabled={!repo.head}
            className="accent-[var(--sg-accent)]"
          />
          {t('git.commit.amend')}
        </label>
        <span className="min-w-0 flex-1 truncate text-[0.6875rem] text-ink-faint">
          {hasStaged
            ? repo.staged.length > 1
              ? t('git.commit.stagedMany', { count: repo.staged.length })
              : t('git.commit.stagedOne', { count: repo.staged.length })
            : null}
        </span>
        <Button
          type="submit"
          size="sm"
          disabled={!ready}
          title={t('git.commit.shortcut')}
          icon={
            pending ? (
              <Loader size={14} className="animate-spin" />
            ) : (
              <GitCommitHorizontal size={14} />
            )
          }
        >
          {pending ? t('git.commit.pending') : label}
        </Button>
      </div>
    </form>
  )
}
