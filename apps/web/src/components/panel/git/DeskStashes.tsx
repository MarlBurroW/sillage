import { Archive, ArchiveRestore, Ellipsis, FilePlus, Trash2, Undo2 } from 'lucide-react'
import type { GitRepoStatusDto, GitStashDto } from '@sillage/protocol'
import { relativeDate } from '../../../lib/dates'
import { useGitStashes } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { useNow } from '../../../lib/now'
import { useRovingFocus } from '../../../lib/roving-focus'
import { MENU_KITS, type MenuKit } from '../../menu-kits'
import { Button, IconButton, LoadFailed, Menu, StateTile, TextArea } from '../../ui'
import { LinesMenu } from '../LinesMenu'
import { ToolBones, ToolLine } from '../ToolLine'
import { useGitPane } from './context'
import { stashName, useStashActions, useStashDraft } from './use-stashes'

/** Its place alone would name another one once the first is dropped. */
const keyOf = (stash: GitStashDto) => `${stash.index}-${stash.ts}`

/** Work put aside, and the message of the next one in the foot, where the commit's is. */
export function DeskStashes({ repo }: { repo: GitRepoStatusDto }) {
  const t = useTranslate()
  // Ages move with time even when the panel around stays still.
  useNow()
  const { scope } = useGitPane()
  const stashes = useGitStashes(scope, true)
  const { busy, apply, pop, setDropping, dialog } = useStashActions()
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-line', others: true })
  const { message, setMessage, includeUntracked, setIncludeUntracked, submit, pending } = useStashDraft()
  const hasChanges = repo.staged.length + repo.unstaged.length > 0
  // Files git does not follow, left out, are not put aside: with nothing else there is nothing to do.
  const waits = hasChanges && (includeUntracked || repo.staged.length > 0 || repo.unstaged.some((change) => change.kind !== 'untracked'))
  const menuOf = (kind: MenuKit, stash: GitStashDto) => {
    const { Item, Separator } = MENU_KITS[kind]
    return (
      <>
        <Item icon={<Undo2 />} onSelect={() => apply(stash)}>{t('git.stash.apply')}</Item>
        <Item icon={<ArchiveRestore />} onSelect={() => pop(stash)}>{t('git.stash.pop')}</Item>
        <Separator />
        <Item icon={<Trash2 />} tone="critical" onSelect={() => setDropping(stash)}>{t('git.stash.drop')}</Item>
      </>
    )
  }
  const send = () => { if (waits && !pending) submit() }

  return (
    <>
      {stashes.isPending ? <ToolBones rows={3} />
        : !stashes.data ? <LoadFailed title={t('git.stash.failed')} error={stashes.error} retry={() => stashes.refetch()} />
          : stashes.data.stashes.length === 0 ? <div className="tool-scroll"><StateTile icon={<Archive size={22} />} title={t('git.stash.none')} text={t(hasChanges ? 'git.stash.none.waiting' : 'git.stash.none.clean')} /></div>
            : (
              <LinesMenu line="data-stash" disabled={busy} menu={(name) => {
                const stash = stashes.data.stashes.find((entry) => keyOf(entry) === name)
                return stash ? menuOf('context', stash) : null
              }}>
                <div ref={list} className="tool-scroll tool-list" role="group" aria-label={t('git.stash.title')}>
                  {stashes.data.stashes.map((stash) => (
                    <ToolLine key={keyOf(stash)} className="git-stash" icon={<Archive />} data-stash={keyOf(stash)}
                      name={<span className="truncate" title={stash.message}>{stash.message}</span>}
                      detail={<>
                        <span className="font-mono">{stashName(stash)}</span>
                        {stash.branch ? <span className="truncate">{t('git.stash.on', { branch: stash.branch })}</span> : null}
                        <span>{relativeDate(stash.ts)}</span>
                      </>}
                      ends={<>
                        <IconButton size="sm" label={t('git.stash.pop')} disabled={busy} onClick={() => pop(stash)}><ArchiveRestore size={16} /></IconButton>
                        <Menu trigger={<IconButton size="sm" label={t('git.stash.actions', { name: stashName(stash) })} disabled={busy}><Ellipsis size={16} /></IconButton>}>{menuOf('menu', stash)}</Menu>
                      </>} />
                  ))}
                </div>
              </LinesMenu>
            )}
      <form className="git-foot" data-git-stash onSubmit={(event) => { event.preventDefault(); send() }}>
        <TextArea rows={1} value={message} onChange={(event) => setMessage(event.target.value)} aria-label={t('git.stash.messageLabel')} placeholder={t('git.stash.message')}
          onKeyDown={(event) => {
            // One line is all git keeps of it.
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            send()
          }} />
        <IconButton size="sm" label={t('git.stash.includeUntracked')} aria-pressed={includeUntracked} className="self-center" onClick={() => setIncludeUntracked(!includeUntracked)}><FilePlus size={16} /></IconButton>
        <Button type="submit" size="sm" busy={pending} disabled={!waits && !pending}>{t('git.stash.submit')}</Button>
      </form>
      {dialog}
    </>
  )
}
