import { BrushCleaning, Copy, FileCheck, FileX, Folder, FolderOpen, GitCompare, GitPullRequest, SquareKanban } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, worktreeDisplayState } from '@sillage/protocol'
import { copyAndSay } from '../../lib/copy-said'
import { useTranslate } from '../../lib/i18n'
import { desktopFiles, revealLabel, showOnDisk } from '../../lib/native-open'
import { treeSession } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { MENU_KITS, type MenuKit } from '../menu-kits'
import { WorktreeStateIcon } from '../WorktreeTag'
import { treeActivity, treeFacts, type TreeLine } from './tree-line'

/** What a line of the table answers. */
export interface TreeActs {
  /** Its files and changes, in the panel. */
  look: (line: TreeLine) => void
  clean: (line: TreeLine) => void
  review: (line: TreeLine) => void
  forget: (line: TreeLine) => void
}

/**
 * All that is known of a tree: its state in words, then the ways to what goes with it. Under its
 * name it is a card to read; under a right click it also holds what the keys of the line do.
 */
export function TreeMenu({ line, base, canClean, acts, kind }: { line: TreeLine; base: string | null; canClean: boolean; acts: TreeActs; kind: MenuKit }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { Item, Separator } = MENU_KITS[kind]
  const { tree, sessions } = line
  const state = worktreeDisplayState(tree)
  const facts = treeFacts(tree)
  const activity = treeActivity(tree)
  const cards = [...new Map(sessions.flatMap(({ conversation }) => (conversation.card ? [[conversation.card.id, conversation.card] as const] : []))).values()]
  const pull = tree.pullRequest
  const name = tree.branch ?? tree.name
  return (
    <>
      <div className="tree-card" data-tree-card={tree.name}>
        <p className="flex items-center gap-2 font-medium text-ink"><WorktreeStateIcon state={state} size={14} />{t(`worktrees.state.${state}`)}</p>
        <p>{tree.state === 'missing' ? t('worktrees.card.gone') : facts.length > 0 ? facts.join(', ') : base ? t('worktrees.card.nothing', { base }) : t('worktrees.clean.nothingLost')}</p>
        {tree.conflicts && base ? <p className="text-critical">{t('worktrees.conflicts', { base })}</p> : null}
        {activity ? <p className="text-ink-faint">{activity.words}</p> : null}
        {tree.external ? <p className="text-ink-faint">{t('worktrees.external')}</p> : null}
        <p className="font-mono text-xs wrap-anywhere text-ink-faint">{tree.path}</p>
      </div>
      <Separator />
      {sessions.map(({ id, link, conversation }) => (
        <Item key={id} icon={<AgentIcon agent={conversation.agent} size={16} />} onSelect={() => void navigate(conversationPath(conversation))}
          hint={link === 'edited' ? t('worktrees.link.edited') : undefined}>
          <span className="max-w-64 min-w-0 flex-1 truncate">{conversation.title}</span>
        </Item>
      ))}
      {cards.map((card) => (
        <Item key={card.id} icon={<SquareKanban size={14} />} onSelect={() => void navigate(`/p/${sessions[0]!.conversation.projectId}/board?carte=${card.number}`)}>
          <span className="max-w-64 min-w-0 flex-1 truncate">#{card.number} {card.title}</span>
        </Item>
      ))}
      {pull ? (
        <Item icon={<GitPullRequest size={14} />} onSelect={() => window.open(pull.url, '_blank', 'noopener,noreferrer')}
          hint={[t(`worktrees.pr.${pull.state}`), pull.checks ? t(`worktrees.pr.checks.${pull.checks}`) : null].filter(Boolean).join(', ')}>
          {t('worktrees.pr.link', { number: pull.number })}
        </Item>
      ) : null}
      {sessions.length > 0 || pull ? <Separator /> : null}
      {kind === 'context' && treeSession(tree) && sessions.length > 0 ? <Item icon={<GitCompare size={14} />} onSelect={() => acts.look(line)}>{t('worktrees.seeChanges')}</Item> : null}
      <Item icon={<Copy size={14} />} onSelect={() => copyAndSay(name, t('worktrees.copied.branch'), 'tree')}>{t('worktrees.copy.branch')}</Item>
      <Item icon={<Folder size={14} />} onSelect={() => copyAndSay(tree.path, t('worktrees.copied.path'), 'tree')}>{t('worktrees.copy.path')}</Item>
      {desktopFiles() && tree.state !== 'missing' ? <Item icon={<FolderOpen size={14} />} onSelect={() => showOnDisk(tree.path)}>{t(revealLabel(true))}</Item> : null}
      {kind === 'context' && canClean ? <>
        <Separator />
        {tree.state === 'leftovers' ? <Item icon={<FileCheck size={14} />} onSelect={() => acts.review(line)}>{t('worktrees.leftovers.review')}</Item> : null}
        {tree.kept > 0 ? <Item icon={<FileX size={14} />} onSelect={() => acts.forget(line)}>{t('worktrees.kept.forget')}</Item> : null}
        <Item icon={<BrushCleaning size={14} />} onSelect={() => acts.clean(line)}>{t('worktrees.clean')}</Item>
      </> : null}
    </>
  )
}
