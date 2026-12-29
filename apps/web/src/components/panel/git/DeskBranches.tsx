import { ArrowDown, ArrowRightLeft, ArrowUp, Check, Copy, Ellipsis, GitBranch, GitBranchPlus, GitMerge, Plus, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { GitBranchDto, GitRemoteBranchDto, GitRepoStatusDto } from '@sillage/protocol'
import { copyAndSay } from '../../../lib/copy-said'
import { relativeDate } from '../../../lib/dates'
import { useGitBranches } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { useNow } from '../../../lib/now'
import { useRovingFocus } from '../../../lib/roving-focus'
import { MENU_KITS, type MenuKit } from '../../menu-kits'
import { Button, Count, IconButton, LoadFailed, Menu, StateTile, Tooltip } from '../../ui'
import { LinesMenu } from '../LinesMenu'
import { FoldArrow, ToolBones } from '../ToolLine'
import { useGitPane } from './context'
import { useBranchActions } from './use-branches'

/**
 * Switching has a key of its own rather than the line: browsing must not rewrite hundreds of files.
 * A branch another worktree holds is neither switched to nor deleted, which git would refuse.
 */
export function DeskBranches({ repo, onNewBranch }: { repo: GitRepoStatusDto; onNewBranch: () => void }) {
  const t = useTranslate()
  // Ages move with time even when the panel around stays still.
  useNow()
  const { scope } = useGitPane()
  const [far, setFar] = useState(false)
  const branches = useGitBranches(scope, true)
  const { busy, switchTo, mergeInto, setDeleting, dialog } = useBranchActions()
  const list = useRovingFocus<HTMLDivElement>({ rows: '.git-ref-line', others: true })
  const local = branches.data?.local ?? []
  const remote = branches.data?.remote ?? []
  const heldElsewhere = (branch: GitBranchDto) => !branch.current && branch.worktreePath !== null
  /** `own` is the branch of this machine it is: the only kind deleted from here. */
  const menuOf = (kind: MenuKit, name: string, own?: GitBranchDto) => {
    const { Item, Separator } = MENU_KITS[kind]
    return (
      <>
        <Item icon={<GitMerge />} disabled={own?.current || !repo.branch} onSelect={() => mergeInto(name)}>{t('git.branches.merge', { current: repo.branch ?? 'HEAD' })}</Item>
        <Item icon={<Copy />} onSelect={() => copyAndSay(name, t('git.branches.copied'), 'branch')}>{t('git.branches.copyName')}</Item>
        {own ? <>
          <Separator />
          <Item icon={<Trash2 />} tone="critical" disabled={own.current || heldElsewhere(own)} onSelect={() => setDeleting(own)}>{t('git.branches.delete')}</Item>
        </> : null}
      </>
    )
  }

  if (branches.isPending) return <ToolBones rows={5} />
  if (branches.error && !branches.data) return <LoadFailed title={t('git.branches.failed')} error={branches.error} retry={() => branches.refetch()} />
  if (local.length + remote.length === 0) return <StateTile icon={<GitBranch size={22} />} title={t('git.header.unborn')} text={t('git.branches.none')} />

  return (
    <>
      <LinesMenu line="data-branch" disabled={busy} menu={(name) => menuOf('context', name, local.find((branch) => branch.name === name))}>
        <div ref={list} className="tool-scroll tool-list" role="group" aria-label={t('git.branches.title')} data-git-branches>
          {local.map((branch) => {
            const elsewhere = heldElsewhere(branch)
            return (
              <Line key={branch.name} branch={branch} busy={busy} current={branch.current} menu={menuOf('menu', branch.name, branch)}
                keys={branch.current || elsewhere ? null : <IconButton size="sm" label={t('git.branches.switch', { name: branch.name })} disabled={busy} onClick={() => switchTo(branch.name)}><ArrowRightLeft size={16} /></IconButton>}>
                <Counts branch={branch} />
                {branch.gone ? <span className="git-ref-note text-caution">{t('git.branches.gone')}</span> : null}
                {branch.current ? <span className="git-ref-note">{t('git.branches.current')}</span> : null}
                {elsewhere ? <span className="git-ref-note" title={branch.worktreePath ?? undefined}>{t('git.branches.inWorktree')}</span> : null}
              </Line>
            )
          })}
          {remote.length > 0 ? (
            <div className="tool-file git-ref-line">
              <button type="button" className="tool-file-open font-medium" aria-expanded={far} onClick={() => setFar((open) => !open)}><FoldArrow open={far} />{t('git.branches.remote')}<Count>{remote.length}</Count></button>
            </div>
          ) : null}
          {far ? remote.map((branch) => (
            <Line key={branch.name} branch={branch} busy={busy} current={false} menu={menuOf('menu', branch.name)}
              keys={<IconButton size="sm" label={t('git.branches.checkoutRemote')} disabled={busy} onClick={() => switchTo(branch.name)}><GitBranchPlus size={16} /></IconButton>} />
          )) : null}
          <div className="git-more"><Button size="low" variant="ghost" icon={<Plus size={14} />} disabled={repo.unborn} onClick={onNewBranch}>{t('git.action.newBranch')}</Button></div>
        </div>
      </LinesMenu>
      {dialog}
    </>
  )
}

function Line({ branch, busy, current, keys, menu, children }: {
  branch: GitBranchDto | GitRemoteBranchDto
  busy: boolean
  current: boolean
  keys: ReactNode
  menu: ReactNode
  /** Where it stands, at the right of its name. */
  children?: ReactNode
}) {
  const t = useTranslate()
  return (
    <div className="tool-file git-ref-line" data-branch={branch.name}>
      <span className="tool-file-open">
        {current ? <Check size={14} aria-hidden="true" className="shrink-0 text-accent" /> : <span className="w-3.5 shrink-0" />}
        <span className="git-ref-name" title={[branch.name, branch.subject, relativeDate(branch.ts)].filter(Boolean).join('\n')}>{branch.name}</span>
        {children}
        <span className="git-ref-note git-ref-when">{relativeDate(branch.ts)}</span>
      </span>
      <span className="tool-file-keys">
        {keys}
        <Menu trigger={<IconButton size="sm" label={t('git.branches.actions', { name: branch.name })} disabled={busy}><Ellipsis size={16} /></IconButton>}>{menu}</Menu>
      </span>
    </div>
  )
}

function Counts({ branch: { ahead, behind } }: { branch: GitBranchDto }) {
  const t = useTranslate()
  return <>
    {ahead ? <Tooltip label={t('git.header.ahead', { count: ahead })}><span role="img" aria-label={t('git.header.ahead', { count: ahead })} className="git-far m-0! text-ink-faint"><ArrowUp size={12} aria-hidden="true" />{ahead}</span></Tooltip> : null}
    {behind ? <Tooltip label={t('git.header.behind', { count: behind })}><span role="img" aria-label={t('git.header.behind', { count: behind })} className="git-far m-0! text-caution"><ArrowDown size={12} aria-hidden="true" />{behind}</span></Tooltip> : null}
  </>
}
