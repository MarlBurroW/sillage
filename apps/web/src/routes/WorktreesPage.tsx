import '../styles/worktrees.css'
import { BrushCleaning, FolderGit2, GitMerge } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import type { ProjectDto } from '@sillage/protocol'
import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import { ProjectPanelRow } from '../components/panel/ProjectPanelRow'
import { BarPiece, Page, PageBar, PageBody, PageNotice, PageState, StateTile } from '../components/ui'
import { WorktreeBulkCleanupDialog } from '../components/WorktreeBulkCleanupDialog'
import { WorktreeCleanupDialog } from '../components/WorktreeCleanupDialog'
import { WorktreeLeftoversDialog } from '../components/WorktreeLeftoversDialog'
import type { TreeActs } from '../components/worktrees/TreeMenu'
import { WorktreeTable } from '../components/worktrees/WorktreeTable'
import { treeLine, type TreeLine } from '../components/worktrees/tree-line'
import { useConversations } from '../lib/conversations'
import { useTranslate } from '../lib/i18n'
import { setPanelOpen, setPanelTab, usePanelOpen } from '../lib/panel'
import { useProjects } from '../lib/projects'
import { usePhoneLayout } from '../lib/viewport'
import { isBulkCleanable, treeSession, useForgetKeptFiles, useWorktreeStatuses, worktreeCounts, worktreeGroup, type WorktreeGroup } from '../lib/worktrees'

/** The worktrees of a project: a page of its own on larger screens, a section of the project's on a phone. */
export function WorktreesPage() {
  const { projectId } = useParams()
  const t = useTranslate()
  const phone = usePhoneLayout()
  const projects = useProjects()
  const project = projects.data?.find((entry) => entry.id === projectId)
  if (phone) return <Navigate replace to={`/p/${projectId}?section=worktrees`} />
  if (projects.isPending) return <PageLoading />
  if (!projects.data) return <PageLoadError retry={() => projects.refetch()} />
  if (!project) return <PageNotFound title={t('project.notFound')} />
  return <Worktrees key={project.id} project={project} />
}

type Over = { window: 'clean' | 'review'; line: TreeLine } | { window: 'bulk' }

function Worktrees({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const [params, setParams] = useSearchParams()
  const isRepository = project.git !== null
  const query = useWorktreeStatuses(isRepository ? project.id : undefined)
  const { data: conversations } = useConversations(isRepository ? project.id : undefined)
  const byId = useMemo(() => new Map((conversations ?? []).map((conversation) => [conversation.id, conversation])), [conversations])
  const forget = useForgetKeptFiles(project.id)
  const [over, setOver] = useState<Over | null>(null)
  const [looked, setLooked] = useState<string | null>(null)
  const panelOpen = usePanelOpen()

  const { data } = query
  const base = data?.base ?? null
  const counts = worktreeCounts(data)
  // Opens on the work in progress, or on what is left to clean when nothing is.
  const asked = params.get('tab')
  const tab: WorktreeGroup = asked === 'done' || asked === 'active' ? asked : counts.active === 0 && counts.done > 0 ? 'done' : 'active'
  const lines = useMemo(() => (data?.worktrees ?? []).filter((tree) => worktreeGroup(tree) === tab).map((tree) => treeLine(tree, byId)), [data, tab, byId])
  const cleanable = data?.worktrees.filter(isBulkCleanable).length ?? 0
  const close = () => setOver(null)

  // The panel shows the folder of the project until a tree is asked for, then that tree's.
  const shown = panelOpen && looked ? data?.worktrees.find((tree) => tree.path === looked) : undefined
  const shownSession = shown ? treeSession(shown) : null
  const acts: TreeActs = {
    look: ({ tree }) => {
      setLooked(tree.path)
      setPanelTab('git')
      setPanelOpen(true)
    },
    clean: (line) => setOver({ window: 'clean', line }),
    review: (line) => setOver({ window: 'review', line }),
    forget: ({ tree }) => forget.mutate(tree.path),
  }

  return (
    <ProjectPanelRow projectId={project.id} tree={shown && shownSession ? { scope: shownSession, name: shown.name, path: shown.path } : null}>
      <Page className="flex-1">
        <PageBar<WorktreeGroup> panel mark={<FolderGit2 size={20} />} title={t('worktrees.board.title')} belongs={project.name}
          context={<>
            <BarPiece to={`/p/${project.id}`} wide>{project.name}</BarPiece>
            {data && !data.fresh ? <BarPiece secondary><span role="status">{t('worktrees.board.refreshing')}</span></BarPiece> : null}
          </>}
          hint={data ? base ? t('worktrees.board.hint', { base }) : t('worktrees.board.hintNoBase') : undefined}
          tabs={isRepository ? [
            { value: 'active', label: t('worktrees.tab.active'), count: data ? counts.active : undefined },
            { value: 'done', label: t('worktrees.tab.done'), count: data ? counts.done : undefined },
          ] : undefined}
          tab={tab} tabsLabel={t('worktrees.tabs.label')} onTab={(next) => setParams((now) => { now.set('tab', next); return now }, { replace: true })}
          // Two or more: a single tree keeps its own detailed confirmation.
          primary={project.isOwner && tab === 'done' && cleanable > 1 ? {
            variant: 'secondary', icon: <BrushCleaning size={16} />, label: t('worktrees.bulk.action', { count: cleanable }), onSelect: () => setOver({ window: 'bulk' }),
          } : null} />
        {forget.isError ? <PageNotice tone="critical">{forget.error.message}</PageNotice> : null}
        <PageBody width="manage" memory={`worktrees:${project.id}:${tab}`}>
          {isRepository ? (
            <PageState query={query} rows={4} table failed={t('worktrees.failed')} icon={<FolderGit2 size={22} />} empty={lines.length === 0 && (tab === 'active'
              ? { icon: <FolderGit2 size={22} />, title: t('worktrees.empty.active'), text: t('worktrees.empty.active.text') }
              : { icon: <GitMerge size={22} />, title: t('worktrees.empty.done'), text: t('worktrees.empty.done.text') })}>
              <WorktreeTable lines={lines} group={tab} base={base} canClean={project.isOwner} shownPath={shown?.path ?? null} forgetting={forget.isPending} acts={acts} />
            </PageState>
          ) : <StateTile icon={<FolderGit2 size={22} />} title={t('worktrees.noGit')} text={t('worktrees.noGit.text')} />}
        </PageBody>
      </Page>
      {over?.window === 'clean' ? <WorktreeCleanupDialog projectId={project.id} tree={over.line.tree} base={base} onClose={close} /> : null}
      {over?.window === 'review' ? <WorktreeLeftoversDialog projectId={project.id} tree={over.line.tree} base={base} onClose={close} /> : null}
      {over?.window === 'bulk' && data ? <WorktreeBulkCleanupDialog projectId={project.id} trees={data.worktrees} base={base} byId={byId} onClose={close} /> : null}
    </ProjectPanelRow>
  )
}
