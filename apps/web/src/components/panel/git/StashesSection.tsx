import { Archive, ArchiveRestore, Ellipsis, Loader, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { GitRepoStatusDto } from '@sillage/protocol'
import { relativeDate } from '../../../lib/dates'
import { useNow } from '../../../lib/now'
import { useGitStashes } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { Banner, Button, IconButton, ListRow, Menu, MenuItem, MenuSeparator } from '../../ui'
import { useGitPane } from './context'
import { stashName, useStashActions, useStashDraft } from './use-stashes'

/**
 * Stashes hold work to restore or discard. Name apply and pop separately by whether they retain or
 * remove entries, the easily forgotten terminal distinction leading to ghost stashes or lost work.
 * A sheet of the phone; larger screens have DeskStashes.
 */
export function StashesSection({ repo }: { repo: GitRepoStatusDto }) {
  const t = useTranslate()
  // Ages move with time even when the panel around stays still: the clock only redraws the rows,
  // which read the time as they draw, since a commit made after its last tick is newer than it.
  useNow()
  const { scope } = useGitPane()
  const [creating, setCreating] = useState(false)
  const stashes = useGitStashes(scope, true)
  const { busy, apply, pop, setDropping, dialog } = useStashActions()
  const hasChanges = repo.staged.length + repo.unstaged.length > 0
  const list = stashes.data?.stashes ?? []

  return (
    <section aria-label={t('git.stash.title')}>
      {creating ? <StashForm onClose={() => setCreating(false)} />
        : <ListRow className="px-4!" icon={<Archive className="text-accent" />} title={t('git.stash.new')} disabled={!hasChanges} onClick={() => setCreating(true)} />}

      {stashes.isPending ? (
        <p className="flex items-center gap-1.5 px-2.5 py-2 text-xs text-ink-faint phone:px-4 phone:type-14">
          <Loader size={11} className="animate-spin" />
          {t('git.stash.loading')}
        </p>
      ) : null}

      {stashes.error ? (
        <div className="p-2">
          <Banner>{stashes.error instanceof Error ? stashes.error.message : t('git.action.failed')}</Banner>
        </div>
      ) : null}

      {stashes.data && list.length === 0 ? (
        <p className="px-2.5 py-2 text-xs text-ink-faint phone:px-4 phone:type-14">{t('git.stash.empty')}</p>
      ) : null}

      {list.map((stash) => {
        const name = stashName(stash)
        return (
          <div
            key={`${stash.index}-${stash.ts}`}
            className="group/stash flex items-center gap-0.5 border-b border-line/60 pr-1 hover:bg-surface-high"
          >
            <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 pl-2.5 phone:min-h-12 phone:gap-2.5 phone:pl-4">
              <span className="shrink-0 font-mono text-[0.625rem] text-ink-faint phone:type-12">{name}</span>
              <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink-soft phone:type-15" title={stash.message}>
                {stash.message}
              </span>
              {stash.branch ? (
                <span className="hidden shrink-0 text-[0.625rem] text-ink-faint @min-[26rem]:inline">
                  {t('git.stash.on', { branch: stash.branch })}
                </span>
              ) : null}
              <span className="shrink-0 text-[0.625rem] text-ink-faint phone:type-12">{relativeDate(stash.ts)}</span>
            </div>
            <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/stash:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
              <IconButton
                label={t('git.stash.pop')}
                size="sm"
                disabled={busy}
                onClick={() => pop(stash)}
              >
                <ArchiveRestore size={14} />
              </IconButton>
              <Menu
                trigger={
                  <IconButton label={t('git.stash.actions', { name })} size="sm" disabled={busy}>
                    <Ellipsis size={15} />
                  </IconButton>
                }
              >
                <MenuItem icon={<Undo2 size={14} />} onSelect={() => apply(stash)}>
                  {t('git.stash.apply')}
                </MenuItem>
                <MenuItem icon={<ArchiveRestore size={14} />} onSelect={() => pop(stash)}>
                  {t('git.stash.pop')}
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<Trash2 size={14} />} tone="critical" onSelect={() => setDropping(stash)}>
                  {t('git.stash.drop')}
                </MenuItem>
              </Menu>
            </div>
          </div>
        )
      })}

      {dialog}
    </section>
  )
}

function StashForm({ onClose }: { onClose: () => void }) {
  const t = useTranslate()
  const { message, setMessage, includeUntracked, setIncludeUntracked, submit, pending } = useStashDraft(onClose)

  return (
    <form
      className="flex flex-col gap-2 border-b border-line/60 bg-sunken/40 p-2 phone:gap-3 phone:px-4 phone:py-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <input
        autoFocus
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        placeholder={t('git.stash.message')}
        aria-label={t('git.stash.message')}
        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[0.8125rem] text-ink phone:h-11 phone:rounded-[12px] phone:px-3 outline-none placeholder:text-ink-faint focus:border-accent"
      />
      <label className="flex items-center gap-1.5 text-xs text-ink-soft phone:type-15 phone:min-h-11 phone:gap-2.5">
        <input
          type="checkbox"
          checked={includeUntracked}
          onChange={(event) => setIncludeUntracked(event.target.checked)}
          className="accent-[var(--sg-accent)]"
        />
        {t('git.stash.includeUntracked')}
      </label>
      <div className="flex justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? t('git.stash.pending') : t('git.stash.submit')}
        </Button>
      </div>
    </form>
  )
}
