import { Folder, FolderGit2, FolderTree } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import type { AgentKind, TopicRefDto } from '@sillage/protocol'
import type { agentMeta } from '../../lib/agent-identities'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { TopicMark } from '../TopicMark'
import type { Pill } from './Pills'
import { QuietChoice } from './QuietChoice'

export function draftAgentPill(t: ReturnType<typeof useTranslate>, { agent, meta, mark, needs, version, unavailable, doubt = null, last }: {
  agent: AgentKind
  meta: ReturnType<typeof agentMeta>
  mark: ReactNode
  needs?: Pill<AgentKind>['needs']
  version?: string | null
  unavailable?: string | null
  doubt?: string | null
  last?: number | null
}): Pill<AgentKind> {
  return {
    value: agent,
    label: meta.short ?? meta.label,
    mark,
    tone: meta.brand ?? 'var(--sg-ink)',
    needs,
    doubt: doubt !== null,
    facts: [
      [meta.short ? meta.label : null, meta.vendor].filter(Boolean).join(', '),
      unavailable ?? meta.blurb,
      version ? t('draft.agent.version', { version }) : null,
      doubt,
      unavailable ? null : last ? t('draft.agent.lastUsed', { age: relativeDate(last) }) : t('draft.agent.neverUsed'),
    ],
  }
}

const ROOT = '__root__'
const NONE = '__none__'
type Picker = {
  onChange: (id: string | null) => void
  create?: ComponentProps<typeof QuietChoice>['create']
}

export function DraftTree({ treeId, worktrees, currentBranch, onChange, create }: Picker & {
  treeId: string | null
  worktrees?: { id: string; name: string; git?: { isDirty: boolean } | null }[]
  currentBranch?: string | null
}) {
  const t = useTranslate()
  const chosen = treeId ? worktrees?.find((one) => one.id === treeId) : undefined
  const options = [
    { value: ROOT, label: t('worktree.root.label'), icon: <FolderTree size={16} />, hint: currentBranch ?? undefined },
    ...(worktrees ?? []).map((one) => ({ value: one.id, label: one.name, icon: <FolderGit2 size={16} />, hint: one.git?.isDirty ? t('start.tree.dirty') : undefined })),
  ]
  return (
    <QuietChoice
      data-start-tree=""
      label={t('worktree.select.label')}
      icon={!treeId ? <FolderTree size={14} /> : <FolderGit2 size={14} />}
      text={chosen?.name ?? t(treeId ? 'worktree.label' : 'worktree.root.label')}
      detail={!treeId ? currentBranch : undefined}
      value={treeId ?? ROOT}
      options={options}
      onPick={(next) => onChange(next === ROOT ? null : next)}
      create={create}
    />
  )
}

export function DraftTopic({ topics, topicId, onChange, create }: Picker & {
  topics: Pick<TopicRefDto, 'id' | 'name' | 'color'>[]
  topicId: string | null
}) {
  const t = useTranslate()
  const topic = topics.find((one) => one.id === topicId)
  const mark = (one: typeof topic) => one ? <TopicMark topic={one} /> : <Folder size={16} />
  return (
    <QuietChoice
      data-start-topic=""
      label={t('draft.topic')}
      icon={topic ? <TopicMark topic={topic} /> : <Folder size={14} />}
      text={topic?.name ?? t('shell.topics.none')}
      value={topicId ?? NONE}
      options={[{ value: NONE, label: t('shell.topics.none'), icon: mark(undefined) }, ...topics.map((one) => ({ value: one.id, label: one.name, icon: mark(one) }))]}
      onPick={(next) => onChange(next === NONE ? null : next)}
      create={create}
    />
  )
}
