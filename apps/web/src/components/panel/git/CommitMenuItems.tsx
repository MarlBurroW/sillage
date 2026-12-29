import { Copy, GitBranchPlus, RotateCcw, Undo2 } from 'lucide-react'
import { useTranslate } from '../../../lib/i18n'
import { MENU_KITS, type MenuKit } from '../../menu-kits'
import type { CommitActions } from './use-commits'

/** What one can do from a commit. The last one is already where the branch is: nothing to bring back. */
export function CommitMenuItems({ actions, isHead, kind = 'menu' }: { actions: CommitActions; isHead: boolean; kind?: MenuKit }) {
  const t = useTranslate()
  const { Item, Separator } = MENU_KITS[kind]
  return (
    <>
      <Item icon={<Copy size={14} />} onSelect={actions.onCopy}>
        {t('git.commits.copyHash')}
      </Item>
      <Item icon={<GitBranchPlus size={14} />} onSelect={actions.onBranch}>
        {t('git.commits.branchHere')}
      </Item>
      <Separator />
      <Item icon={<Undo2 size={14} />} onSelect={actions.onRevert}>
        {t('git.commits.revert')}
      </Item>
      <Item icon={<RotateCcw size={14} />} tone="critical" disabled={isHead} onSelect={actions.onReset}>
        {t('git.commits.reset')}
      </Item>
    </>
  )
}
