import { Folder, FolderPlus, GitBranch, Maximize2, Minimize2, Sparkles, SquareKanban, Zap } from 'lucide-react'
import { useEffect, useRef, type ReactElement, type ReactNode } from 'react'
import { ActionsLauncher } from '../../components/actions/ActionsLauncher'
import { AgentIcon } from '../../components/AgentIcon'
import { AccountChips } from '../../components/chat/AccountChoice'
import { Composer } from '../../components/chat/Composer'
import { ChoiceTip } from '../../components/start/QuietChoice'
import { StartStage } from '../../components/start/StartStage'
import type { Slide } from '../../components/start/use-slide'
import { BarPiece, Page, PageBar, Tooltip, type BarKey } from '../../components/ui'
import { useActionsSummary } from '../../lib/actions'
import { agentLabel } from '../../lib/agent-identities'
import { focusComposer } from '../../lib/composer-focus'
import { toggleConcentration, useConcentration, useConcentrationEscape, useConcentrationFocus } from '../../lib/concentration'
import { useFeatures } from '../../lib/features'
import { giveFocus, lastGestureWasKey } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { usePanelLayout } from '../../lib/panel'
import { AgentPills, CardTray, DraftNotes, ResumeSession, StartDoors, TopicChoice, TreeChoice, useTrouble } from './desk-parts'
import { DraftPanel, DraftVoice, FirstMessage } from './parts'
import type { Draft } from './use-draft'

/** The draft on every screen but a phone's: its field in the middle of the page (`StartStage`). */
export function DeskDraft({ draft, slide }: { draft: Draft; slide: Slide }) {
  const t = useTranslate()
  const { projectId, project, projects, simple } = draft
  // Before any project, a way to one stands under the field: nothing else on the page leads there.
  const first = !projectId && projects?.length === 0 && !simple
  const question = simple
    ? project ? t('start.question.simple', { project: project.name }) : t('start.question.simple.discussion')
    : project ? t('start.question.project', { project: project.name }) : t(first ? 'start.question.first' : 'start.question.discussion')
  return (
    <DraftFrame draft={draft} bar={<DraftBar draft={draft} />}>
      <DraftStage
        draft={draft}
        slide={slide}
        question={question}
        choices={simple ? <SimpleLine draft={draft} /> : <AgentPills draft={draft} />}
        // Opened, the options fold back from the row they brought.
        tail={draft.novice && !simple ? <MoreOptions draft={draft} /> : null}
        doors={first ? <Doors novice={draft.novice} /> : null}
      />
    </DraftFrame>
  )
}

/** The page around the field: its bar, the files dropped anywhere on it, voice mode, and the panel beside it. */
export function DraftFrame({ draft, bar, panel = true, children }: { draft: Draft; bar: ReactNode; panel?: boolean; children: ReactNode }) {
  const t = useTranslate()
  const layout = usePanelLayout()
  const concentration = useConcentration()
  return (
    <div ref={layout.containerRef} className={concentration ? 'relative flex h-full overflow-clip sg-concentration' : 'relative flex h-full overflow-clip'}>
      <Page className="@container/thread relative min-w-0 flex-1 pb-safe" {...draft.drop.handlers}>
        {bar}
        {/* Without pointer capture: an interactive layer would interrupt the drag it announces. */}
        {draft.drop.dragging ? (
          <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-canvas/80 text-sm text-accent">
            {t('conversation.drop.attach')}
          </div>
        ) : null}
        {children}
        <DraftVoice draft={draft} />
      </Page>
      {panel ? <DraftPanel draft={draft} docked={layout.docked} canDock={layout.canDock} /> : null}
    </div>
  )
}

/** The bar of a conversation, before it: the same keys at the same place. */
function DraftBar({ draft }: { draft: Draft }) {
  const t = useTranslate()
  const features = useFeatures()
  const { projectId, project, agent } = draft
  const focused = useConcentration()
  const concentration = useConcentrationKey()
  const actions = useActionsSummary(projectId ?? '')
  const keys: BarKey[] = projectId ? [
    { id: 'board', icon: <SquareKanban size={18} />, label: t('draft.board'), to: `/p/${projectId}/board` },
    ...(features('terminals') ? [{
      id: 'actions', icon: <Zap size={18} />, label: t('actions.launcher.label'),
      count: actions.running || undefined, tone: actions.proposed ? 'caution' as const : actions.running > 0 ? 'positive' as const : undefined,
      state: [actions.running > 0 ? t('actions.badge.running') : null, actions.proposed ? t('actions.badge.proposed') : null].filter(Boolean).join(', ') || undefined,
      wrap: (trigger: ReactElement) => <ActionsLauncher projectId={projectId} trigger={trigger} />,
    }] : []),
    concentration,
  ] : [
    { id: 'project', icon: <FolderPlus size={18} />, label: t('start.project.create'), to: '/projects/new' },
    concentration,
  ]
  return (
    <PageBar
      panel={Boolean(projectId) && !focused}
      data-focus={focused ? '' : undefined}
      mark={<AgentIcon agent={agent} size={20} />}
      title={t(projectId ? 'draft.title' : 'discussions.new')}
      // The logo is drawn, not read: its CLI is told after the title.
      badge={<span className="sr-only">{agentLabel(agent)}</span>}
      belongs={project?.name ?? t('discussions.personal')}
      context={focused ? undefined : projectId ? <BarPiece to={`/p/${projectId}`}>{project?.name}</BarPiece> : <BarPiece wide>{t('discussions.personal')}</BarPiece>}
      keys={focused ? [concentration] : keys}
    />
  )
}

function useConcentrationKey(): BarKey {
  const t = useTranslate()
  const focused = useConcentration()
  useConcentrationFocus(focused)
  useConcentrationEscape(focused)
  return {
    id: 'concentration', icon: focused ? <Minimize2 size={18} /> : <Maximize2 size={18} />, pressed: focused,
    label: t(focused ? 'concentration.exit' : 'concentration.enter'), onSelect: toggleConcentration, data: { 'data-concentration-toggle': '' },
  }
}

/**
 * The question, the field and what surrounds it, for the draft and for home. The message field stays
 * the same element from the first letter to its place in the conversation.
 */
export function DraftStage({ draft, slide, question, choices, lead, tail, doors }: {
  draft: Draft
  slide: Slide
  question: string
  choices: ReactNode
  /** First in the quiet row. */
  lead?: ReactNode
  /** Last in it, and alone in the short form. */
  tail?: ReactNode
  doors?: ReactNode
}) {
  const t = useTranslate()
  const { projectId, card, simple, usable, leaving, config, setConfig } = draft
  const trouble = useTrouble(draft)
  const signedOut = draft.entry?.custom?.state === 'sign_in_required'
  const composer = draft.composer
  // One comes here to write. From the keyboard, the key or the line that led here keeps the focus,
  // as it does on every page.
  const ready = !draft.cardPending
  const { stage } = slide
  useEffect(() => {
    if (!ready) return
    const at = document.activeElement
    if (lastGestureWasKey() && at && at !== document.body && !at.matches('main')) return
    focusComposer(stage.current)
  }, [ready, stage])
  // An agent that cannot start switches the field off, and the caret goes with it: the next one gives it back.
  const writes = !composer.disabled
  const wrote = useRef(writes)
  useEffect(() => {
    if (writes && !wrote.current && document.activeElement === document.body) focusComposer(stage.current)
    wrote.current = writes
  }, [writes, stage])
  return (
    <StartStage
      question={question}
      choices={choices}
      slide={slide}
      sent={leaving ? <FirstMessage draft={draft} className="@container/thread start-first" /> : null}
      data-draft-simple={simple ? '' : undefined}
      under={<>
        <div className="start-accounts-room">
          {simple || !usable || signedOut ? null : <AccountChips config={config} onChange={setConfig} enabled={usable} />}
        </div>
        {doors}
        <DraftNotes draft={draft} />
      </>}
    >
      {draft.cardPending ? null : (
        <Composer
          {...composer}
          draftKey={slide.draftKey ?? composer.draftKey}
          variant={leaving ? 'thread' : 'draft'}
          tray={card && projectId && !leaving ? <CardTray card={card} projectId={projectId} onDetach={() => draft.setCard(null)} /> : undefined}
          // Written in the field, where one reads what leaves and can change it. A sentence rather than
          // just the number: a CLI unaware of the card has already interpreted bare “#5” as the fifth
          // item in a list.
          initialText={card ? `${t('draft.card.prompt', { number: card.number })} ` : ''}
          placeholder={leaving ? undefined : simple ? t('draft.subtitle.simple') : card ? t('start.placeholder.card') : t(projectId ? 'composer.placeholder.write' : 'start.placeholder.discussion')}
          // The row of a conversation, at its height: the field stops where the conversation will have it.
          footer={leaving ? <div className="status-row" /> : undefined}
          under={leaving ? undefined : (tools) => simple && !trouble && !tail ? null : (
            <div className="start-row" data-start-row="">
              {lead}
              {trouble ?? <>
                {simple ? <span className="start-said"><WillUse draft={draft} /></span> : projectId ? <><TreeChoice draft={draft} /><TopicChoice draft={draft} /></> : <OwnFolder />}
                <div className="start-row-ends">{simple ? null : <><ResumeSession draft={draft} />{tools}</>}{tail}</div>
              </>}
            </div>
          )}
        />
      )}
    </StartStage>
  )
}

/** Where a discussion works: nothing to choose, and something to know. */
function OwnFolder() {
  const t = useTranslate()
  return (
    <Tooltip label={<ChoiceTip label={t('start.folder.title')} detail={t('start.folder.detail')} />}>
      <span tabIndex={0} role="note" className="start-choice"><Folder size={14} aria-hidden="true" /><span className="truncate">{t('start.folder')}</span></span>
    </Tooltip>
  )
}

/**
 * What someone who is not technical gets in the place of the agents: what will be used, in one line.
 * One button that stays in place and folds the options back: looking at them must not cost the short
 * form, nor what was typed.
 */
function SimpleLine({ draft }: { draft: Draft }) {
  return (
    <p className="start-simple">
      <WillUse draft={draft} />
      <MoreOptions draft={draft} />
    </p>
  )
}

function WillUse({ draft: { agent, projectId } }: { draft: Draft }) {
  const t = useTranslate()
  return <><AgentIcon agent={agent} size={16} /><span>{t(projectId ? 'start.simple.project' : 'draft.simple.agent', { agent: agentLabel(agent) })}</span></>
}

export function MoreOptions({ draft: { simple, toggleOptions } }: { draft: Draft }) {
  const t = useTranslate()
  // The key goes from one side of the field to the other: the keyboard follows it, the pointer goes back to writing.
  const toggle = () => {
    toggleOptions()
    requestAnimationFrame(() => { if (!lastGestureWasKey() || !giveFocus(document.querySelector<HTMLElement>('main [data-draft-more]'), { still: true })) focusComposer() })
  }
  return <button type="button" aria-expanded={!simple} onClick={toggle} data-draft-more="" className="start-choice">{t(simple ? 'draft.more' : 'draft.less')}</button>
}

function Doors({ novice }: { novice: boolean }) {
  const t = useTranslate()
  return <StartDoors doors={[
    { mode: 'existing', icon: <Folder size={20} />, title: t('start.door.open'), detail: t('start.door.open.detail') },
    { mode: 'clone', icon: <GitBranch size={20} />, title: t('projects.create.mode.clone'), detail: t('start.door.clone.detail') },
    // A repository of code: not for someone who said they are not technical.
    novice
      ? { mode: 'new', icon: <FolderPlus size={20} />, title: t('projects.create.mode.new'), detail: t('start.door.new.detail') }
      : { mode: 'sample', icon: <Sparkles size={20} />, title: t('projects.create.mode.sample'), detail: t('start.door.sample.detail') },
  ]} />
}
